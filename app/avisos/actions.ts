'use server';

import { supabaseAdmin as admin } from '@/lib/supabase';
import { adminAccess, ownsRow, fail, OK, type Result as ActionResult } from '@/lib/admin-access';
import { allows, isUuid } from '@/lib/access-rules';
import { cleanNotice, type ScheduledNotice, type NoticeEmployee } from '@/lib/notices';
import { shopClock } from '@/lib/my-day';

// Avisos programados (supabase/016). Mismo acceso que Urgente: sólo administradores; un usuario
// fijo a una tienda sólo ve y toca los avisos de su tienda (nunca los "de las dos").
// Las tablas están cerradas a la llave pública: todo pasa por aquí con la llave de servicio.

// Con `export type Result = …`, no `export type { Result }` (ver use-server-exports.test.ts).
export type Result = ActionResult;
export interface NoticeAckRow { notice_id: string; employee_id: string; seen_at: string }
export type NoticesLoad =
  | { ok: true; missingSql: boolean; today: string; own: string | null; notices: ScheduledNotice[]; acks: NoticeAckRow[]; employees: NoticeEmployee[] }
  | { ok: false; error: string };

const noLoad = (error: string): NoticesLoad => ({ ok: false, error });

/** ¿El error es porque todavía no se corrió el SQL 016 (la tabla no existe)? */
function isMissingTable(e: { code?: string; message?: string }): boolean {
  // Sólo los códigos de "no existe la tabla": un "permission denied" o una columna mal escrita no es falta del SQL.
  return e.code === '42P01' || e.code === 'PGRST205';
}

/** Los avisos que se ven con esa tienda escogida, el "Enterado" de hoy y la gente que debería verlos. */
export async function loadNotices(companyId: string): Promise<NoticesLoad> {
  const a = await adminAccess();
  if (!a.ok) return a;
  if (!isUuid(companyId) || !allows(a.own, companyId)) return noLoad('Empresa no permitida');
  const db = admin();
  const today = shopClock(new Date()).dateStr;

  let q = db.from('scheduled_notices').select('*').order('created_at');
  q = a.own ? q.eq('company_id', a.own) : q.or(`company_id.is.null,company_id.eq.${companyId}`);
  const n = await q;
  if (n.error) {
    return isMissingTable(n.error) ? { ok: true, missingSql: true, today, own: a.own, notices: [], acks: [], employees: [] } : noLoad(n.error.message);
  }
  const notices = (n.data ?? []) as ScheduledNotice[];

  let emps = db.from('employees').select('id, name, company_id').eq('is_active', true).order('name');
  if (a.own) emps = emps.eq('company_id', a.own);
  const [k, e] = await Promise.all([
    notices.length
      ? db.from('scheduled_notice_acks').select('notice_id, employee_id, seen_at').eq('day', today).in('notice_id', notices.map(x => x.id))
      : Promise.resolve({ data: [] as NoticeAckRow[], error: null }),
    emps,
  ]);
  if (k.error) return noLoad(k.error.message);
  if (e.error) return noLoad(e.error.message);
  return { ok: true, missingSql: false, today, own: a.own, notices, acks: (k.data ?? []) as NoticeAckRow[], employees: (e.data ?? []) as NoticeEmployee[] };
}

/** Crea (sin id) o edita un aviso. Todo se valida aquí, no en la pantalla. */
export async function saveNotice(input: unknown, id?: string | null): Promise<Result> {
  const a = await adminAccess();
  if (!a.ok) return a;
  const c = cleanNotice(input, a.own);
  if (!c.ok) return fail(c.error);
  const db = admin();
  if (id) {
    const o = await ownsRow('scheduled_notices', id, a.own);
    if (!o.ok) return o;
    const { error } = await db.from('scheduled_notices').update(c.value).eq('id', id);
    return error ? fail(error.message) : OK;
  }
  const { error } = await db.from('scheduled_notices').insert({ ...c.value, is_active: true });
  return error ? fail(error.message) : OK;
}

export async function setNoticeActive(id: string, on: boolean): Promise<Result> {
  const a = await adminAccess();
  if (!a.ok) return a;
  if (typeof on !== 'boolean') return fail('Dato no válido');
  const o = await ownsRow('scheduled_notices', id, a.own);
  if (!o.ok) return o;
  const { error } = await admin().from('scheduled_notices').update({ is_active: on }).eq('id', id);
  return error ? fail(error.message) : OK;
}

/** Borra el aviso; sus "Enterado" y notificaciones apartadas se van con él (on delete cascade). */
export async function deleteNotice(id: string): Promise<Result> {
  const a = await adminAccess();
  if (!a.ok) return a;
  const o = await ownsRow('scheduled_notices', id, a.own);
  if (!o.ok) return o;
  const { error } = await admin().from('scheduled_notices').delete().eq('id', id);
  return error ? fail(error.message) : OK;
}
