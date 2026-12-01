// Avisos programados (supabase/016): un aviso que sale los ÚLTIMOS N días de cada mes
// ("NO se factura"), con notificación un día antes y el mismo día. No es una actividad:
// no tiene hora límite, no se palomea y no cuenta en Reportes. Diseño:
// docs/superpowers/specs/2026-12-01-avisos-programados-design.md
// Puro: lo usan el revisor (/api/reminders → notices-server.ts), la página /avisos y las pruebas.
// La misma regla vive en SQL (notice_is_on) y en la app (lib/notices.ts): si cambia aquí, cambia allá.
import { allows, isUuid } from './access-rules';
import { shopClock } from './my-day';

export interface ScheduledNotice {
  id: string;
  title: string;
  body: string | null;
  company_id: string | null;   // null = las dos tiendas
  last_days: number;           // 1..3
  notify_day_before: boolean;
  notify_time: string;         // "HH:MM" o "HH:MM:SS" (así lo regresa Postgres)
  is_active: boolean;
  created_at?: string;
}
export type NoticeKind = 'day_before' | 'day_of';
export interface DuePush { notice: ScheduledNotice; kind: NoticeKind; day: string }

/** Después de esta hora (Matamoros) ya no se manda nada, igual que los recordatorios. */
export const NOTICE_END_MIN = 20 * 60;
export const NOTICE_TIME_MIN = '06:00';
export const NOTICE_TIME_MAX = '19:00';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function parts(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d };
}
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** ¿Toca el aviso ese día ("YYYY-MM-DD")? Los últimos `lastDays` días de su mes. */
export function noticeOn(lastDays: number, day: string): boolean {
  const { y, m, d } = parts(day);
  return daysInMonth(y, m) - d < lastDays;
}

export function addDays(day: string, n: number): string {
  const { y, m, d } = parts(day);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Los números de día del aviso en el mes de `day`: [30, 31]. */
export function noticeDayNumbers(lastDays: number, day: string): number[] {
  const { y, m } = parts(day);
  const last = daysInMonth(y, m);
  return Array.from({ length: lastDays }, (_, i) => last - lastDays + 1 + i);
}

/** "30 y 31 de diciembre" · "29, 30 y 31 de diciembre" · "31 de diciembre". */
export function datesLabel(lastDays: number, day: string): string {
  const nums = noticeDayNumbers(lastDays, day).map(String);
  const list = nums.length === 1 ? nums[0] : `${nums.slice(0, -1).join(', ')} y ${nums[nums.length - 1]}`;
  return `${list} de ${MONTHS[parts(day).m - 1]}`;
}

/** Cuántos días quedan contando hoy (para la franja del teléfono y la notificación). */
export function rangeLine(day: string): string {
  const { y, m, d } = parts(day);
  const left = daysInMonth(y, m) - d + 1;
  return left <= 1 ? 'Hoy es el último día' : left === 2 ? 'Hoy y mañana' : 'Hoy, mañana y pasado';
}

/** "Últimos 2 días de cada mes · avisa un día antes · 8:00". */
export function ruleLabel(n: Pick<ScheduledNotice, 'last_days' | 'notify_day_before' | 'notify_time'>): string {
  const days = n.last_days === 1 ? 'Último día de cada mes' : `Últimos ${n.last_days} días de cada mes`;
  const [h, m] = n.notify_time.split(':');
  return [days, n.notify_day_before ? 'avisa un día antes' : null, `${Number(h)}:${m}`].filter(Boolean).join(' · ');
}

/**
 * Qué notificaciones tocan AHORA (el revisor corre cada 5 min). Cada una se aparta en la base
 * antes de mandarla (scheduled_notice_sends), así sale una sola vez por día aunque esto se repita.
 * Si el revisor se salta una vuelta, sale en la siguiente: basta con que ya haya pasado la hora.
 */
export function duePushes(notices: ScheduledNotice[], now: Date): DuePush[] {
  const { dateStr, minutes } = shopClock(now);
  if (minutes >= NOTICE_END_MIN) return [];
  return notices.flatMap((n): DuePush[] => {
    if (!n.is_active || minutes < toMin(n.notify_time)) return [];
    if (noticeOn(n.last_days, dateStr)) return [{ notice: n, kind: 'day_of', day: dateStr }];
    if (n.notify_day_before && noticeOn(n.last_days, addDays(dateStr, 1))) return [{ notice: n, kind: 'day_before', day: dateStr }];
    return [];
  });
}

/** El texto de la notificación. `day` = el día en que se manda. */
export function pushText(n: Pick<ScheduledNotice, 'title' | 'body' | 'last_days'>, kind: NoticeKind, day: string): { title: string; body: string } {
  const body = n.body?.trim() || '';
  if (kind === 'day_before') {
    return { title: `Mañana: ${n.title}`, body: `${datesLabel(n.last_days, day)}.${body ? ` ${body}` : ''}` };
  }
  return { title: `Hoy: ${n.title}`, body: body || `${rangeLine(day)} · ${datesLabel(n.last_days, day)}` };
}

export interface NoticeInput {
  title: string; body: string | null; company_id: string | null;
  last_days: number; notify_day_before: boolean; notify_time: string;
}

/** Valida lo que manda la pantalla. `own`: la tienda a la que está fijo el usuario (null = las dos). */
export function cleanNotice(input: unknown, own: string | null): { ok: true; value: NoticeInput } | { ok: false; error: string } {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const title = typeof src.title === 'string' ? src.title.trim().replace(/\s+/g, ' ') : '';
  if (!title) return { ok: false, error: 'Escribe el título del aviso.' };
  if (title.length > 80) return { ok: false, error: 'El título es muy largo (80 letras como máximo).' };
  const body = typeof src.body === 'string' && src.body.trim() ? src.body.trim() : null;
  if (body && body.length > 200) return { ok: false, error: 'El mensaje es muy largo (200 letras como máximo).' };
  const days = src.last_days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 3) return { ok: false, error: 'Escoge 1, 2 o 3 días.' };
  const time = typeof src.notify_time === 'string' ? src.notify_time : '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || time < NOTICE_TIME_MIN || time > NOTICE_TIME_MAX) {
    return { ok: false, error: 'La hora debe ser entre 06:00 y 19:00.' };
  }
  const company = src.company_id ?? null;
  if (company !== null && !isUuid(company)) return { ok: false, error: 'Tienda no permitida.' };
  if (!allows(own, company)) return { ok: false, error: 'Tienda no permitida.' };
  if (typeof src.notify_day_before !== 'boolean') return { ok: false, error: 'Falta decir si avisa un día antes.' };
  return { ok: true, value: { title, body, company_id: company as string | null, last_days: days, notify_day_before: src.notify_day_before, notify_time: time } };
}

export interface NoticeEmployee { id: string; name: string; company_id: string | null }
export interface NoticeAck { employee_id: string; seen_at: string }

/** Quién ya picó "Enterado" hoy (por hora) y quién falta (por nombre); sólo gente de la tienda del aviso. */
export function ackSummary(n: Pick<ScheduledNotice, 'company_id'>, employees: NoticeEmployee[], acks: NoticeAck[]) {
  const mine = employees.filter(e => n.company_id === null || e.company_id === n.company_id);
  const at = new Map(acks.map(a => [a.employee_id, a.seen_at]));
  const seen = mine.filter(e => at.has(e.id)).map(e => ({ id: e.id, name: e.name, at: at.get(e.id)! }))
    .sort((a, b) => a.at.localeCompare(b.at));
  const missing = mine.filter(e => !at.has(e.id)).map(e => ({ id: e.id, name: e.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { seen, missing };
}
