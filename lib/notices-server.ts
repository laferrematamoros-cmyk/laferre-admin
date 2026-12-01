// Avisos programados (supabase/016): las notificaciones de "un día antes" y "el día", desde el revisor de cada 5 min.
// La regla es pura (lib/notices.ts). Aquí sólo: leer, APARTAR en la base y mandar lo apartado.
import type { SupabaseClient } from '@supabase/supabase-js';
import { duePushes, pushText, type ScheduledNotice } from './notices';
import { noticeTargets, type DeviceRow } from './push-targets';
import { pushExpo } from './expo-push';

export async function runNoticeTick(db: SupabaseClient, now = new Date()): Promise<string[]> {
  const { data, error } = await db.from('scheduled_notices').select('*').eq('is_active', true);
  // Sin el SQL 016 la tabla no existe: se dice en la bitácora y lo demás sigue.
  if (error) return [`avisos: ${error.message}`];
  const due = duePushes((data ?? []) as ScheduledNotice[], now);
  if (!due.length) return [];

  // Apartar: sólo regresa lo que se insertó en ESTA vuelta (ON CONFLICT DO NOTHING ... RETURNING).
  // Sin .select() no se sabría qué se apartó, y se mandaría cada 5 minutos.
  const claimed = await db.from('scheduled_notice_sends')
    .upsert(due.map(d => ({ notice_id: d.notice.id, day: d.day, kind: d.kind })), { onConflict: 'notice_id,day,kind', ignoreDuplicates: true })
    .select('notice_id, kind');
  if (claimed.error) return [`avisos: ${claimed.error.message}`];
  const mine = new Set((claimed.data ?? []).map((r: { notice_id: string; kind: string }) => `${r.notice_id}|${r.kind}`));
  const toSend = due.filter(d => mine.has(`${d.notice.id}|${d.kind}`));
  if (!toSend.length) return [];

  const { data: devices } = await db.from('device_tokens').select('*');
  const sent = await Promise.allSettled(toSend.map(async d => {
    const tokens = noticeTargets(d.notice.company_id, (devices ?? []) as DeviceRow[]);
    const { title, body } = pushText(d.notice, d.kind, d.day);
    await pushExpo(tokens, title, body);
    return `aviso → ${title} (${d.kind === 'day_before' ? 'un día antes' : 'el día'}, ${tokens.length} tel.)`;
  }));
  return sent.map((s, i) => s.status === 'fulfilled' ? s.value
    : `aviso → ${toSend[i].notice.title}: error ${s.reason instanceof Error ? s.reason.message : String(s.reason)}`);
}
