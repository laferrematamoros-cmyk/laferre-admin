// Lo que dice el botón "Recordar" según lo que contestó /api/push.

export type RemindPhase = 'sending' | 'sent' | 'error';
export interface PushAnswer { ok?: boolean; error?: string; delivered?: number; pending?: number }

const cel = (n: number) => `${n} celular${n === 1 ? '' : 'es'}`;

/** A cuántos celulares les llegó DE VERDAD (antes decía "Avisado" con sólo mandarlo a Expo,
 *  aunque ningún teléfono existiera; visto el 2026-12-02). */
export function remindResult(httpOk: boolean, j: PushAnswer): { phase: Exclude<RemindPhase, 'sending'>; text: string } {
  if (httpOk && j.ok) {
    const delivered = j.delivered ?? 0, pending = j.pending ?? 0;
    // pending: Expo lo aceptó pero Google no contestó en esos segundos; casi siempre sí llega.
    return { phase: 'sent', text: pending ? `Enviado a ${cel(delivered + pending)}` : `Llegó a ${cel(delivered)}` };
  }
  if (j.error === 'no tokens') return { phase: 'error', text: 'Ningún celular tiene la app' };
  if (j.error === 'ninguno') return { phase: 'error', text: 'No llegó a ningún celular' };
  return { phase: 'error', text: 'No se pudo avisar' };
}
