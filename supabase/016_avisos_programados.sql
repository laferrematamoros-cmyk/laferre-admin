-- 016: avisos programados. Un aviso que sale los ÚLTIMOS N días de cada mes (p. ej. "NO se factura"),
-- con franja en el Inicio del teléfono, botón "Enterado" y notificación un día antes y el mismo día.
-- Diseño: docs/superpowers/specs/2026-12-01-avisos-programados-design.md
-- · Las tres tablas están CERRADAS: ni la llave pública ni un usuario con sesión las leen. El panel entra con la llave
--   de servicio; el teléfono sólo puede usar notices_today (qué avisos tiene hoy) y notice_ack ("Enterado").
-- · Los días se cuentan con la hora de Matamoros.
-- · Sólo agrega cosas: no toca ninguna tabla existente. Se puede correr dos veces sin problema.

create table if not exists public.scheduled_notices (
  id                uuid primary key default gen_random_uuid(),
  title             text not null check (length(btrim(title)) between 1 and 80),
  body              text check (body is null or length(body) <= 200),
  company_id        uuid references public.companies(id) on delete cascade,   -- null = las dos tiendas
  last_days         smallint not null default 2 check (last_days between 1 and 3),
  notify_day_before boolean not null default true,
  notify_time       time not null default '08:00' check (notify_time between '06:00' and '19:00'),
  is_active         boolean not null default true,
  created_at        timestamptz not null default now()
);

-- Un "Enterado" por persona, por aviso y por día.
create table if not exists public.scheduled_notice_acks (
  notice_id   uuid not null references public.scheduled_notices(id) on delete cascade,
  day         date not null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  seen_at     timestamptz not null default now(),
  primary key (notice_id, day, employee_id)
);

-- Notificaciones ya mandadas: el revisor de cada 5 min aparta aquí antes de mandar, así cada una sale UNA vez.
create table if not exists public.scheduled_notice_sends (
  notice_id uuid not null references public.scheduled_notices(id) on delete cascade,
  day       date not null,
  kind      text not null check (kind in ('day_before', 'day_of')),
  sent_at   timestamptz not null default now(),
  primary key (notice_id, day, kind)
);

alter table public.scheduled_notices      enable row level security;
alter table public.scheduled_notice_acks  enable row level security;
alter table public.scheduled_notice_sends enable row level security;
-- Sin políticas: sólo la llave de servicio y las funciones de abajo.
revoke all on public.scheduled_notices      from anon, authenticated;
revoke all on public.scheduled_notice_acks  from anon, authenticated;
revoke all on public.scheduled_notice_sends from anon, authenticated;

-- ¿Toca el aviso ese día? Los últimos p_last_days días de su mes. La misma regla que noticeOn() del panel y de la app.
create or replace function public.notice_is_on(p_last_days int, p_day date)
returns boolean language sql immutable set search_path = public as $$
  select ((date_trunc('month', p_day::timestamp) + interval '1 month')::date - p_day) <= p_last_days
$$;

-- Hoy, en Matamoros.
create or replace function public.shop_today()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'America/Matamoros')::date
$$;

-- Interna: los avisos que tiene una persona ESE día (el día va aparte para poder probarla).
create or replace function public.notices_on(p_employee uuid, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('today', p_day::text, 'notices', coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', n.id, 'title', n.title, 'body', n.body, 'last_days', n.last_days,
             'acked', exists (select 1 from scheduled_notice_acks k
                               where k.notice_id = n.id and k.day = p_day and k.employee_id = e.id))
             order by n.created_at, n.id)
      from employees e
      join scheduled_notices n on n.company_id is null or n.company_id = e.company_id
     where e.id = p_employee and e.is_active and n.is_active and notice_is_on(n.last_days, p_day)
  ), '[]'::jsonb))
$$;

-- Interna: "Enterado" de una persona ESE día. Sólo si el aviso está prendido, es de su tienda y toca ese día.
create or replace function public.notice_ack_on(p_notice uuid, p_employee uuid, p_day date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e employees;
  n scheduled_notices;
begin
  select * into e from employees where id = p_employee;
  if not found or not e.is_active then
    return jsonb_build_object('ok', false, 'error', 'No encontramos tu nombre. Vuelve a escogerlo.');
  end if;
  select * into n from scheduled_notices where id = p_notice;
  if not found or not n.is_active or (n.company_id is not null and n.company_id is distinct from e.company_id) then
    return jsonb_build_object('ok', false, 'error', 'Este aviso ya no está activo.');
  end if;
  if not notice_is_on(n.last_days, p_day) then
    return jsonb_build_object('ok', false, 'error', 'Este aviso ya no es para hoy.');
  end if;
  insert into scheduled_notice_acks (notice_id, day, employee_id) values (p_notice, p_day, p_employee)
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- Para el teléfono (llave pública): sus avisos de hoy y su "Enterado".
create or replace function public.notices_today(p_employee uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select notices_on(p_employee, shop_today())
$$;

create or replace function public.notice_ack(p_notice uuid, p_employee uuid)
returns jsonb language sql security definer set search_path = public as $$
  select notice_ack_on(p_notice, p_employee, shop_today())
$$;

revoke all on function public.notice_is_on(int, date) from public, anon, authenticated;
revoke all on function public.shop_today() from public, anon, authenticated;
revoke all on function public.notices_on(uuid, date) from public, anon, authenticated;
revoke all on function public.notice_ack_on(uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.notices_today(uuid) from public;
revoke all on function public.notice_ack(uuid, uuid) from public;
grant execute on function public.notice_is_on(int, date) to service_role;
grant execute on function public.shop_today() to service_role;
grant execute on function public.notices_on(uuid, date) to service_role;
grant execute on function public.notice_ack_on(uuid, uuid, date) to service_role;
grant execute on function public.notices_today(uuid) to anon, authenticated, service_role;
grant execute on function public.notice_ack(uuid, uuid) to anon, authenticated, service_role;

-- El primer aviso (el que pidió el dueño): sólo si todavía no hay ninguno.
insert into public.scheduled_notices (title, body, company_id, last_days, notify_day_before, notify_time)
select 'NO se factura', 'Cierre de mes. Se vuelve a facturar el día 1.', null, 2, true, '08:00'
 where not exists (select 1 from public.scheduled_notices);

notify pgrst, 'reload schema';

-- Debe salir UNA fila: avisos = 1 · tablas_cerradas = true · hoy_toca = (true sólo el 30 o 31 de dic.)
select (select count(*) from public.scheduled_notices) as avisos,
       not has_table_privilege('anon', 'public.scheduled_notices', 'select')
         and not has_table_privilege('anon', 'public.scheduled_notice_acks', 'select')
         and not has_table_privilege('anon', 'public.scheduled_notice_sends', 'select') as tablas_cerradas,
       public.shop_today() as hoy,
       (select public.notice_is_on(n.last_days, public.shop_today()) from public.scheduled_notices n order by created_at limit 1) as hoy_toca;
