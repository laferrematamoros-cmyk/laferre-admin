/** Expo acepta como máximo 100 mensajes por petición. */
const EXPO_BATCH = 100;

/** Manda una notificación a teléfonos con la app (Expo). Sin tokens, no hace nada.
 *  Regresa false si Expo no aceptó alguna tanda (quien quiera reintentar lo revisa; los demás lo pueden ignorar). */
export async function pushExpo(tokens: string[], title: string, body: string): Promise<boolean> {
  if (tokens.length === 0) return true;
  const messages = tokens.map(to => ({ to, title, body, sound: 'default', channelId: 'actividades', priority: 'high' }));
  let ok = true;
  for (let i = 0; i < messages.length; i += EXPO_BATCH) {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate' },
      body: JSON.stringify(messages.slice(i, i + EXPO_BATCH)),
    });
    if (!res.ok) ok = false;
  }
  return ok;
}
