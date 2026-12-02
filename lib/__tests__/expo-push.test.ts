import { pushExpoReport, pruneDeadTokens } from '../expo-push';

// Expo contesta en dos tiempos: al mandar da un "ticket" por teléfono; luego, con el ticket, el "recibo"
// dice qué contestó Google. DeviceNotRegistered = el teléfono ya no existe (app borrada o reinstalada).

type Call = { url: string; body: unknown };
function fakeExpo(tickets: unknown[], receiptRounds: Record<string, unknown>[]) {
  const calls: Call[] = [];
  let round = 0;
  const impl = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url, body });
    if (url.endsWith('/push/send')) return new Response(JSON.stringify({ data: tickets }), { status: 200 });
    const data = receiptRounds[Math.min(round++, receiptRounds.length - 1)] ?? {};
    return new Response(JSON.stringify({ data }), { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const noWait = async () => {};

describe('pushExpoReport', () => {
  it('cuenta los que Google sí recibió y separa los teléfonos muertos', async () => {
    const { impl } = fakeExpo(
      [{ status: 'ok', id: 't1' }, { status: 'ok', id: 't2' }, { status: 'ok', id: 't3' }],
      [{ t1: { status: 'ok' }, t2: { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } }, t3: { status: 'ok' } }],
    );
    const r = await pushExpoReport(['a', 'b', 'c'], 'T', 'B', { fetchImpl: impl, wait: noWait });
    expect(r).toEqual({ sent: 3, delivered: 2, pending: 0, dead: ['b'], failed: 0 });
  });

  it('un teléfono que Expo ya sabe muerto viene en el ticket, sin recibo', async () => {
    const { impl, calls } = fakeExpo(
      [{ status: 'error', message: 'no', details: { error: 'DeviceNotRegistered' } }, { status: 'error', message: 'otra', details: { error: 'MessageRateExceeded' } }],
      [{}],
    );
    const r = await pushExpoReport(['a', 'b'], 'T', 'B', { fetchImpl: impl, wait: noWait });
    expect(r).toEqual({ sent: 2, delivered: 0, pending: 0, dead: ['a'], failed: 1 });
    expect(calls.filter(c => c.url.endsWith('getReceipts'))).toHaveLength(0);
  });

  it('si Google tarda, pregunta otra vez; lo que siga sin respuesta queda como enviado sin confirmar', async () => {
    const { impl, calls } = fakeExpo(
      [{ status: 'ok', id: 't1' }, { status: 'ok', id: 't2' }],
      [{ t1: { status: 'ok' } }, {}],
    );
    const r = await pushExpoReport(['a', 'b'], 'T', 'B', { fetchImpl: impl, wait: noWait });
    expect(r).toEqual({ sent: 2, delivered: 1, pending: 1, dead: [], failed: 0 });
    const receipts = calls.filter(c => c.url.endsWith('getReceipts'));
    expect(receipts).toHaveLength(2);
    expect(receipts[1].body).toEqual({ ids: ['t2'] });
  });

  it('manda el mensaje con el canal de la app', async () => {
    const { impl, calls } = fakeExpo([{ status: 'ok', id: 't1' }], [{ t1: { status: 'ok' } }]);
    await pushExpoReport(['a'], 'Título', 'Cuerpo', { fetchImpl: impl, wait: noWait });
    expect(calls[0].body).toEqual([{ to: 'a', title: 'Título', body: 'Cuerpo', sound: 'default', channelId: 'actividades', priority: 'high' }]);
  });

  it('si Expo no contesta bien, ninguno cuenta como entregado', async () => {
    const impl = (async () => new Response('caído', { status: 503 })) as unknown as typeof fetch;
    const r = await pushExpoReport(['a', 'b'], 'T', 'B', { fetchImpl: impl, wait: noWait });
    expect(r).toEqual({ sent: 2, delivered: 0, pending: 0, dead: [], failed: 2 });
  });

  it('sin teléfonos no llama a Expo', async () => {
    const { impl, calls } = fakeExpo([], [{}]);
    expect(await pushExpoReport([], 'T', 'B', { fetchImpl: impl, wait: noWait })).toEqual({ sent: 0, delivered: 0, pending: 0, dead: [], failed: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe('pruneDeadTokens', () => {
  function fakeDb() {
    const ops: string[] = [];
    const db = {
      from: (t: string) => ({
        delete: () => ({ eq: async (c: string, v: string) => { ops.push(`borra ${t} ${c}=${v}`); return { error: null }; } }),
        update: (row: object) => ({ eq: async (c: string, v: string) => { ops.push(`${t} ${JSON.stringify(row)} donde ${c}=${v}`); return { error: null }; } }),
      }),
    };
    return { db, ops };
  }

  it('borra el teléfono muerto y se lo quita a quien lo tenía como suyo', async () => {
    const { db, ops } = fakeDb();
    await pruneDeadTokens(db as never, ['ExponentPushToken[x]']);
    expect(ops.sort()).toEqual([
      'borra device_tokens token=ExponentPushToken[x]',
      'employees {"push_token":null} donde push_token=ExponentPushToken[x]',
    ]);
  });

  it('sin muertos no toca la base', async () => {
    const { db, ops } = fakeDb();
    await pruneDeadTokens(db as never, []);
    expect(ops).toEqual([]);
  });
});
