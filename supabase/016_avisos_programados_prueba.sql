-- Pruebas de 016_avisos_programados.sql. Correr DESPUÉS de la migración.
-- NO guarda nada: crea empleados y avisos de prueba y al final truena A PROPÓSITO con los resultados
-- (el editor de Supabase no enseña los NOTICE). Debe salir: ERROR: RESULTADOS (no se guardó nada): … puro OK.
do $$
declare
  lf  uuid;
  bfm uuid;
  e1  uuid := gen_random_uuid();   -- La Ferre
  e2  uuid := gen_random_uuid();   -- BFM
  e3  uuid := gen_random_uuid();   -- La Ferre, de baja
  nl  uuid;                        -- aviso sólo La Ferre, 2 días
  nb  uuid;                        -- aviso de las dos tiendas, 1 día
  np  uuid;                        -- aviso en pausa
  r   jsonb;
  ids text;
  n   int;
  res text := '';
begin
  select id into lf  from companies where slug = 'laferre';
  select id into bfm from companies where slug = 'bfm';
  insert into employees (id, name, company_id, is_active) values
    (e1, 'PRUEBA AVISO LF', lf, true), (e2, 'PRUEBA AVISO BFM', bfm, true), (e3, 'PRUEBA AVISO BAJA', lf, false);
  insert into scheduled_notices (title, company_id, last_days) values ('PRUEBA LF', lf, 2) returning id into nl;
  insert into scheduled_notices (title, company_id, last_days) values ('PRUEBA DOS', null, 1) returning id into nb;
  insert into scheduled_notices (title, company_id, last_days, is_active) values ('PRUEBA PAUSA', lf, 3, false) returning id into np;

  -- 1. La regla de los días
  res := res || E'\n' || case when not notice_is_on(2, '2026-12-29') and notice_is_on(2, '2026-12-30') and notice_is_on(2, '2026-12-31')
                               and notice_is_on(2, '2026-11-29') and not notice_is_on(2, '2026-11-28')
                               and notice_is_on(2, '2027-02-27') and not notice_is_on(2, '2027-02-26')
                               and notice_is_on(2, '2028-02-28') and not notice_is_on(2, '2028-02-27')
                               and notice_is_on(1, '2026-12-31') and not notice_is_on(1, '2026-12-30')
                               and not notice_is_on(3, '2027-01-01')
                              then 'OK    ' else 'FALLA ' end || '1 regla: últimos N días (dic, nov, feb, bisiesto)';

  -- Sólo los avisos de PRUEBA (en la base puede haber otros, como "NO se factura").
  r := notices_on(e1, '2026-12-31');
  select string_agg(x->>'title', ',' order by x->>'title') into ids
    from jsonb_array_elements(r->'notices') x where x->>'title' like 'PRUEBA%';
  res := res || E'\n' || case when ids = 'PRUEBA DOS,PRUEBA LF' and r->>'today' = '2026-12-31' then 'OK    ' else 'FALLA ' end
             || '2 La Ferre el 31: el suyo y el de las dos (no el pausado): ' || coalesce(ids, '∅');

  r := notices_on(e1, '2026-12-30');
  select string_agg(x->>'title', ',') into ids from jsonb_array_elements(r->'notices') x where x->>'title' like 'PRUEBA%';
  res := res || E'\n' || case when ids = 'PRUEBA LF' then 'OK    ' else 'FALLA ' end || '3 el 30: sólo el de 2 días: ' || coalesce(ids, '∅');

  r := notices_on(e2, '2026-12-31');
  select string_agg(x->>'title', ',') into ids from jsonb_array_elements(r->'notices') x where x->>'title' like 'PRUEBA%';
  res := res || E'\n' || case when ids = 'PRUEBA DOS' then 'OK    ' else 'FALLA ' end || '4 BFM no ve el de La Ferre: ' || coalesce(ids, '∅');

  r := notices_on(e3, '2026-12-31');
  res := res || E'\n' || case when jsonb_array_length(r->'notices') = 0 then 'OK    ' else 'FALLA ' end || '5 de baja: nada';

  r := notices_on(e1, '2026-12-15');
  select count(*) into n from jsonb_array_elements(r->'notices') x where x->>'title' like 'PRUEBA%';
  res := res || E'\n' || case when n = 0 then 'OK    ' else 'FALLA ' end || '6 un día cualquiera: nada';

  -- 7-8. Enterado
  r := notice_ack_on(nl, e1, '2026-12-30');
  r := notice_ack_on(nl, e1, '2026-12-30');
  select count(*) into n from scheduled_notice_acks where notice_id = nl and employee_id = e1;
  res := res || E'\n' || case when (r->>'ok')::boolean and n = 1 then 'OK    ' else 'FALLA ' end || '7 Enterado dos veces = uno';
  r := notices_on(e1, '2026-12-30');
  select (x->>'acked')::boolean::text into ids from jsonb_array_elements(r->'notices') x where (x->>'id')::uuid = nl;
  res := res || E'\n' || case when ids = 'true' then 'OK    ' else 'FALLA ' end || '8 sale como visto ese día';
  r := notices_on(e1, '2026-12-31');
  select (x->>'acked')::boolean::text into ids from jsonb_array_elements(r->'notices') x where (x->>'id')::uuid = nl;
  res := res || E'\n' || case when ids = 'false' then 'OK    ' else 'FALLA ' end || '9 al día siguiente se vuelve a pedir';

  -- 10-13. Enterado que no se vale
  r := notice_ack_on(nl, e2, '2026-12-30');
  res := res || E'\n' || case when r->>'error' = 'Este aviso ya no está activo.' then 'OK    ' else 'FALLA ' end || '10 otra tienda: ' || r::text;
  r := notice_ack_on(nl, e1, '2026-12-15');
  res := res || E'\n' || case when r->>'error' = 'Este aviso ya no es para hoy.' then 'OK    ' else 'FALLA ' end || '11 día que no toca: ' || r::text;
  r := notice_ack_on(np, e1, '2026-12-31');
  res := res || E'\n' || case when r->>'error' = 'Este aviso ya no está activo.' then 'OK    ' else 'FALLA ' end || '12 en pausa: ' || r::text;
  r := notice_ack_on(nl, e3, '2026-12-30');
  res := res || E'\n' || case when r->>'error' like 'No encontramos tu nombre%' then 'OK    ' else 'FALLA ' end || '13 de baja: ' || r::text;

  -- 14. Una notificación se aparta una sola vez
  insert into scheduled_notice_sends (notice_id, day, kind) values (nl, '2026-12-30', 'day_of') on conflict do nothing;
  insert into scheduled_notice_sends (notice_id, day, kind) values (nl, '2026-12-30', 'day_of') on conflict do nothing;
  select count(*) into n from scheduled_notice_sends where notice_id = nl;
  res := res || E'\n' || case when n = 1 then 'OK    ' else 'FALLA ' end || '14 notificación apartada una vez';

  -- 15-16. Lo cerrado
  res := res || E'\n' || case when not has_table_privilege('anon', 'public.scheduled_notices', 'select')
                               and not has_table_privilege('anon', 'public.scheduled_notice_acks', 'insert')
                               and not has_table_privilege('authenticated', 'public.scheduled_notice_sends', 'select')
                              then 'OK    ' else 'FALLA ' end || '15 tablas cerradas a la llave pública';
  res := res || E'\n' || case when has_function_privilege('anon', 'public.notices_today(uuid)', 'execute')
                               and has_function_privilege('anon', 'public.notice_ack(uuid, uuid)', 'execute')
                               and not has_function_privilege('anon', 'public.notices_on(uuid, date)', 'execute')
                               and not has_function_privilege('anon', 'public.notice_ack_on(uuid, uuid, date)', 'execute')
                               and not has_function_privilege('anon', 'public.notice_is_on(int, date)', 'execute')
                               and not has_function_privilege('anon', 'public.shop_today()', 'execute')
                               and not has_function_privilege('authenticated', 'public.notices_on(uuid, date)', 'execute')
                              then 'OK    ' else 'FALLA ' end || '16 el teléfono sólo usa notices_today y notice_ack';

  -- 17. La versión de "hoy" responde (sin importar si hoy toca)
  r := notices_today(e1);
  res := res || E'\n' || case when r->>'today' = shop_today()::text and jsonb_typeof(r->'notices') = 'array' then 'OK    ' else 'FALLA ' end || '17 notices_today responde';

  raise exception 'RESULTADOS (no se guardó nada):%', res;
end $$;
