jest.mock('../expo-push', () => ({ pushExpo: jest.fn(async () => true) }));

import { runNoticeTick } from '../notices-server';
import { pushExpo } from '../expo-push';

type Call = { table: string; op: string; args: unknown[] };

/** Cliente falso (mismo que capacitaciones-server.test): cada tabla contesta siempre lo mismo y se anota cada llamada. */
function fakeDb(tables: Record<string, { data?: unknown; error?: { message: string } | null }>) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const res = () => ({ data: tables[table]?.data ?? [], error: tables[table]?.error ?? null });
      const chain: any = new Proxy({}, {
        get(_t, op: string) {
          if (op === 'then') return (ok: (v: unknown) => unknown) => Promise.resolve(res()).then(ok);
          return (...args: unknown[]) => { calls.push({ table, op, args }); return chain; };
        },
      });
      return chain;
    },
  };
  return { db: db as any, calls };
}

const LF = 'lf', BFM = 'bfm';
const notice = (p: Record<string, unknown> = {}) => ({
  id: 'n1', title: 'NO se factura', body: 'Cierre de mes.', company_id: null, last_days: 2,
  notify_day_before: true, notify_time: '08:00:00', is_active: true, ...p,
});
const devices = [
  { token: 'tok-lf', company_id: LF }, { token: 'tok-bfm', company_id: BFM }, { token: 'tok-sin-tienda', company_id: null },
];
const DIC30_0805 = new Date('2026-12-30T14:05:00Z'); // 08:05 en Matamoros
const DIC29_0805 = new Date('2026-12-29T14:05:00Z');
const DIC30_0700 = new Date('2026-12-30T13:00:00Z'); // 07:00, antes de la hora

const push = pushExpo as jest.Mock;
beforeEach(() => { push.mockReset(); push.mockResolvedValue(true); });

describe('runNoticeTick', () => {
  it('el día del aviso: aparta y manda "Hoy" a los teléfonos de las dos tiendas', async () => {
    const { db, calls } = fakeDb({
      scheduled_notices: { data: [notice()] },
      device_tokens: { data: devices },
      scheduled_notice_sends: { data: [{ notice_id: 'n1', kind: 'day_of' }] },
    });
    const log = await runNoticeTick(db, DIC30_0805);
    const up = calls.find(c => c.op === 'upsert')!;
    expect(up.args[0]).toEqual([{ notice_id: 'n1', day: '2026-12-30', kind: 'day_of' }]);
    expect(up.args[1]).toEqual({ onConflict: 'notice_id,day,kind', ignoreDuplicates: true });
    expect(push).toHaveBeenCalledWith(['tok-lf', 'tok-bfm'], 'Hoy: NO se factura', 'Cierre de mes.');
    expect(log).toEqual(['aviso → Hoy: NO se factura (el día, 2 tel.)']);
  });

  it('un día antes, y un aviso de una tienda sólo va a esa tienda', async () => {
    const { db } = fakeDb({
      scheduled_notices: { data: [notice({ company_id: LF })] },
      device_tokens: { data: devices },
      scheduled_notice_sends: { data: [{ notice_id: 'n1', kind: 'day_before' }] },
    });
    await runNoticeTick(db, DIC29_0805);
    expect(push).toHaveBeenCalledWith(['tok-lf'], 'Mañana: NO se factura', '30 y 31 de diciembre. Cierre de mes.');
  });

  it('si otra vuelta ya la apartó, no se manda (una sola vez)', async () => {
    const { db } = fakeDb({
      scheduled_notices: { data: [notice()] },
      device_tokens: { data: devices },
      scheduled_notice_sends: { data: [] },
    });
    expect(await runNoticeTick(db, DIC30_0805)).toEqual([]);
    expect(push).not.toHaveBeenCalled();
  });

  it('antes de la hora no hace nada (ni aparta)', async () => {
    const { db, calls } = fakeDb({ scheduled_notices: { data: [notice()] }, device_tokens: { data: devices } });
    expect(await runNoticeTick(db, DIC30_0700)).toEqual([]);
    expect(calls.some(c => c.table === 'scheduled_notice_sends')).toBe(false);
  });

  it('sin poder leer los teléfonos no aparta nada (se intenta en la siguiente vuelta)', async () => {
    const { db, calls } = fakeDb({
      scheduled_notices: { data: [notice()] },
      device_tokens: { error: { message: 'timeout' } },
    });
    expect(await runNoticeTick(db, DIC30_0805)).toEqual(['avisos: teléfonos: timeout']);
    expect(calls.some(c => c.table === 'scheduled_notice_sends')).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it('si el apartado falla, no se manda', async () => {
    const { db } = fakeDb({
      scheduled_notices: { data: [notice()] },
      device_tokens: { data: devices },
      scheduled_notice_sends: { error: { message: 'boom' } },
    });
    expect(await runNoticeTick(db, DIC30_0805)).toEqual(['avisos: boom']);
    expect(push).not.toHaveBeenCalled();
  });

  it('si Expo no la acepta, suelta el apartado para reintentar', async () => {
    push.mockResolvedValue(false);
    const { db, calls } = fakeDb({
      scheduled_notices: { data: [notice()] },
      device_tokens: { data: devices },
      scheduled_notice_sends: { data: [{ notice_id: 'n1', kind: 'day_of' }] },
    });
    const log = await runNoticeTick(db, DIC30_0805);
    expect(calls.find(c => c.table === 'scheduled_notice_sends' && c.op === 'delete')).toBeTruthy();
    expect(calls.filter(c => c.table === 'scheduled_notice_sends' && c.op === 'eq').map(c => c.args))
      .toEqual([['notice_id', 'n1'], ['day', '2026-12-30'], ['kind', 'day_of']]);
    expect(log).toEqual(['aviso → NO se factura: error Expo no la aceptó (se reintenta en 5 min)']);
  });

  it('sin la tabla (falta el SQL 016) sólo lo anota', async () => {
    const { db } = fakeDb({ scheduled_notices: { error: { message: "Could not find the table 'public.scheduled_notices'" } } });
    expect(await runNoticeTick(db, DIC30_0805)).toEqual(["avisos: Could not find the table 'public.scheduled_notices'"]);
  });
});
