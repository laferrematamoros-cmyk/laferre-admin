import type { SupabaseClient } from '@supabase/supabase-js';

/** Expo acepta como máximo 100 mensajes por petición. */
const EXPO_BATCH = 100;
const SEND_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate' };

const message = (to: string, title: string, body: string) => ({ to, title, body, sound: 'default', channelId: 'actividades', priority: 'high' });

/** Manda una notificación a teléfonos con la app (Expo). Sin tokens, no hace nada.
 *  Regresa false si Expo no aceptó alguna tanda (quien quiera reintentar lo revisa; los demás lo pueden ignorar). */
export async function pushExpo(tokens: string[], title: string, body: string): Promise<boolean> {
  if (tokens.length === 0) return true;
  const messages = tokens.map(to => message(to, title, body));
  let ok = true;
  for (let i = 0; i < messages.length; i += EXPO_BATCH) {
    const res = await fetch(SEND_URL, { method: 'POST', headers: HEADERS, body: JSON.stringify(messages.slice(i, i + EXPO_BATCH)) });
    if (!res.ok) ok = false;
  }
  return ok;
}

/** Qué pasó con cada teléfono:
 *  delivered = Google lo recibió para ese teléfono; pending = Expo lo aceptó pero Google no contestó a tiempo;
 *  dead = el teléfono ya no existe (app borrada o reinstalada); failed = cualquier otro error. */
export interface PushReport { sent: number; delivered: number; pending: number; dead: string[]; failed: number; }

interface Ticket { status?: string; id?: string; details?: { error?: string } }
interface ReportOpts { fetchImpl?: typeof fetch; wait?: (ms: number) => Promise<void> }

const isDead = (t: Ticket | undefined) => t?.details?.error === 'DeviceNotRegistered';
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * Como pushExpo, pero averigua si de verdad llegó. Expo da un "ticket" al mandar y, segundos después,
 * un "recibo" con lo que contestó Google. Sin esto el panel decía "Avisado" aunque no le llegara a nadie
 * (visto el 2026-12-02: de 6 teléfonos registrados, 4 ya no existían). Tarda unos 2 a 4 segundos.
 */
export async function pushExpoReport(tokens: string[], title: string, body: string, opts: ReportOpts = {}): Promise<PushReport> {
  const f = opts.fetchImpl ?? fetch;
  const wait = opts.wait ?? sleep;
  const r: PushReport = { sent: tokens.length, delivered: 0, pending: 0, dead: [], failed: 0 };
  if (tokens.length === 0) return r;

  const waiting = new Map<string, string>();  // ticket → token
  for (let i = 0; i < tokens.length; i += EXPO_BATCH) {
    const batch = tokens.slice(i, i + EXPO_BATCH);
    let tickets: Ticket[] = [];
    try {
      const res = await f(SEND_URL, { method: 'POST', headers: HEADERS, body: JSON.stringify(batch.map(to => message(to, title, body))) });
      if (res.ok) tickets = ((await res.json()) as { data?: Ticket[] }).data ?? [];
    } catch { /* sin respuesta: la tanda cuenta como fallida */ }
    batch.forEach((token, j) => {
      const t = tickets[j];
      if (t?.status === 'ok' && t.id) waiting.set(t.id, token);
      else if (isDead(t)) r.dead.push(token);
      else r.failed++;
    });
  }

  // Dos vueltas: casi siempre Google contesta en el primer segundo y medio.
  for (const ms of [1500, 2500]) {
    if (waiting.size === 0) break;
    await wait(ms);
    let receipts: Record<string, Ticket> = {};
    try {
      const res = await f(RECEIPTS_URL, { method: 'POST', headers: HEADERS, body: JSON.stringify({ ids: [...waiting.keys()] }) });
      if (res.ok) receipts = ((await res.json()) as { data?: Record<string, Ticket> }).data ?? {};
    } catch { /* se vuelve a preguntar o queda pendiente */ }
    for (const [id, token] of [...waiting]) {
      const rc = receipts[id];
      if (!rc) continue;
      waiting.delete(id);
      if (rc.status === 'ok') r.delivered++;
      else if (isDead(rc)) r.dead.push(token);
      else r.failed++;
    }
  }
  r.pending = waiting.size;
  return r;
}

/** Quita los teléfonos que Google dice que ya no existen, para que no cuenten ni se les vuelva a mandar.
 *  Si ese teléfono vuelve a abrir la app, se registra solo otra vez (register_device). Uno por uno con eq:
 *  los tokens traen corchetes ("ExponentPushToken[...]"). */
export async function pruneDeadTokens(db: SupabaseClient, dead: string[]): Promise<void> {
  await Promise.all(dead.flatMap(token => [
    db.from('device_tokens').delete().eq('token', token),
    db.from('employees').update({ push_token: null }).eq('push_token', token),
  ]));
}
