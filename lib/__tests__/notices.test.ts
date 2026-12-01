import {
  noticeOn, addDays, noticeDayNumbers, datesLabel, rangeLine, duePushes, pushText, cleanNotice, ackSummary, ruleLabel,
  type ScheduledNotice,
} from '../notices';

const LF = 'a6798a18-9565-4f2b-929a-0c6771e7ef54';
const BFM = '22604654-8a66-4a30-9a20-ab48d7a9c794';

const notice = (p: Partial<ScheduledNotice> = {}): ScheduledNotice => ({
  id: '11111111-1111-4111-8111-111111111111', title: 'NO se factura', body: 'Cierre de mes. Se vuelve a facturar el día 1.',
  company_id: null, last_days: 2, notify_day_before: true, notify_time: '08:00:00', is_active: true, ...p,
});
/** Un instante a esa hora de Matamoros (UTC−6 en diciembre). */
const mx = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00-06:00`);

describe('la regla: los últimos N días del mes', () => {
  it('diciembre con 2 días: 30 y 31 sí, 29 no', () => {
    expect(['2026-12-29', '2026-12-30', '2026-12-31'].map(d => noticeOn(2, d))).toEqual([false, true, true]);
  });
  it('noviembre acaba el 30: 29 y 30', () => {
    expect(['2026-11-28', '2026-11-29', '2026-11-30'].map(d => noticeOn(2, d))).toEqual([false, true, true]);
  });
  it('febrero: 27 y 28, y en año bisiesto 28 y 29', () => {
    expect(['2027-02-26', '2027-02-27', '2027-02-28'].map(d => noticeOn(2, d))).toEqual([false, true, true]);
    expect(['2028-02-27', '2028-02-28', '2028-02-29'].map(d => noticeOn(2, d))).toEqual([false, true, true]);
  });
  it('con 1 y con 3 días', () => {
    expect(['2026-12-30', '2026-12-31'].map(d => noticeOn(1, d))).toEqual([false, true]);
    expect(['2026-12-28', '2026-12-29', '2026-12-30'].map(d => noticeOn(3, d))).toEqual([false, true, true]);
  });
  it('el primero del mes nunca', () => {
    expect(noticeOn(3, '2027-01-01')).toBe(false);
  });
  it('sumar días cruza el mes y el año', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('las fechas en palabras', () => {
  it('los días del aviso en el mes', () => {
    expect(noticeDayNumbers(2, '2026-12-05')).toEqual([30, 31]);
    expect(noticeDayNumbers(3, '2027-02-10')).toEqual([26, 27, 28]);
  });
  it('"30 y 31 de diciembre", "29, 30 y 31 …", "31 …"', () => {
    expect(datesLabel(2, '2026-12-29')).toBe('30 y 31 de diciembre');
    expect(datesLabel(3, '2026-12-29')).toBe('29, 30 y 31 de diciembre');
    expect(datesLabel(1, '2026-11-02')).toBe('30 de noviembre');
  });
  it('cuántos días faltan, desde hoy', () => {
    expect(rangeLine('2026-12-31')).toBe('Hoy es el último día');
    expect(rangeLine('2026-12-30')).toBe('Hoy y mañana');
    expect(rangeLine('2026-12-29')).toBe('Hoy, mañana y pasado');
  });
  it('la regla para la tarjeta del panel', () => {
    expect(ruleLabel(notice())).toBe('Últimos 2 días de cada mes · avisa un día antes · 8:00');
    expect(ruleLabel(notice({ last_days: 1, notify_day_before: false, notify_time: '07:30' }))).toBe('Último día de cada mes · 7:30');
  });
});

describe('qué notificación toca (revisor de cada 5 min)', () => {
  it('antes de la hora, nada; a la hora, la del día', () => {
    expect(duePushes([notice()], mx('2026-12-30', '07:59'))).toEqual([]);
    const d = duePushes([notice()], mx('2026-12-30', '08:00'));
    expect(d.map(x => [x.kind, x.day])).toEqual([['day_of', '2026-12-30']]);
  });
  it('si el revisor se saltó la vuelta, sale en la siguiente', () => {
    expect(duePushes([notice()], mx('2026-12-31', '11:40')).map(x => x.kind)).toEqual(['day_of']);
  });
  it('un día antes, a la hora', () => {
    expect(duePushes([notice()], mx('2026-12-29', '08:05')).map(x => [x.kind, x.day])).toEqual([['day_before', '2026-12-29']]);
  });
  it('sin "un día antes", el día anterior no hay nada', () => {
    expect(duePushes([notice({ notify_day_before: false })], mx('2026-12-29', '09:00'))).toEqual([]);
  });
  it('en pausa, nada; a las 20:00 o después, nada', () => {
    expect(duePushes([notice({ is_active: false })], mx('2026-12-30', '09:00'))).toEqual([]);
    expect(duePushes([notice()], mx('2026-12-30', '20:00'))).toEqual([]);
  });
  it('cuenta con la hora de Matamoros: la 1:30 am UTC del 30 todavía es el 29 (19:30) allá', () => {
    expect(duePushes([notice({ notify_time: '19:00' })], new Date('2026-12-30T01:30:00Z')).map(x => [x.kind, x.day])).toEqual([['day_before', '2026-12-29']]);
  });
  it('un día cualquiera, nada', () => {
    expect(duePushes([notice()], mx('2026-12-15', '10:00'))).toEqual([]);
  });
});

describe('el texto de la notificación', () => {
  it('el día del aviso: "Hoy: …" con el mensaje', () => {
    expect(pushText(notice(), 'day_of', '2026-12-30')).toEqual({ title: 'Hoy: NO se factura', body: 'Cierre de mes. Se vuelve a facturar el día 1.' });
  });
  it('el día del aviso sin mensaje: cuántos días quedan', () => {
    expect(pushText(notice({ body: null }), 'day_of', '2026-12-30')).toEqual({ title: 'Hoy: NO se factura', body: 'Hoy y mañana · 30 y 31 de diciembre' });
  });
  it('un día antes: "Mañana: …" con las fechas', () => {
    expect(pushText(notice(), 'day_before', '2026-12-29')).toEqual({
      title: 'Mañana: NO se factura', body: '30 y 31 de diciembre. Cierre de mes. Se vuelve a facturar el día 1.',
    });
    expect(pushText(notice({ body: '  ' }), 'day_before', '2026-12-29').body).toBe('30 y 31 de diciembre.');
  });
});

describe('validar lo que manda la pantalla', () => {
  const ok = { title: '  NO se factura ', body: ' Cierre ', company_id: null, last_days: 2, notify_day_before: true, notify_time: '08:00' };
  it('limpia y acepta', () => {
    expect(cleanNotice(ok, null)).toEqual({ ok: true, value: { title: 'NO se factura', body: 'Cierre', company_id: null, last_days: 2, notify_day_before: true, notify_time: '08:00' } });
    expect(cleanNotice({ ...ok, body: '   ', company_id: LF }, LF)).toEqual({ ok: true, value: { ...(cleanNotice(ok, null) as any).value, body: null, company_id: LF } });
  });
  it('título: obligatorio y de 80 o menos', () => {
    expect(cleanNotice({ ...ok, title: '  ' }, null)).toEqual({ ok: false, error: 'Escribe el título del aviso.' });
    expect(cleanNotice({ ...ok, title: 'x'.repeat(81) }, null)).toEqual({ ok: false, error: 'El título es muy largo (80 letras como máximo).' });
  });
  it('mensaje de 200 o menos', () => {
    expect(cleanNotice({ ...ok, body: 'x'.repeat(201) }, null)).toEqual({ ok: false, error: 'El mensaje es muy largo (200 letras como máximo).' });
  });
  it('días: 1, 2 o 3', () => {
    for (const n of [0, 4, 2.5, '2']) expect(cleanNotice({ ...ok, last_days: n }, null)).toEqual({ ok: false, error: 'Escoge 1, 2 o 3 días.' });
  });
  it('hora entre 06:00 y 19:00', () => {
    for (const t of ['05:59', '19:01', '8:00', 'xx']) expect(cleanNotice({ ...ok, notify_time: t }, null)).toEqual({ ok: false, error: 'La hora debe ser entre 06:00 y 19:00.' });
    expect(cleanNotice({ ...ok, notify_time: '19:00' }, null).ok).toBe(true);
  });
  it('tienda: un usuario fijo a una sólo la suya (y nunca "las dos")', () => {
    expect(cleanNotice({ ...ok, company_id: null }, LF)).toEqual({ ok: false, error: 'Tienda no permitida.' });
    expect(cleanNotice({ ...ok, company_id: BFM }, LF)).toEqual({ ok: false, error: 'Tienda no permitida.' });
    expect(cleanNotice({ ...ok, company_id: 'no-es-id' }, null)).toEqual({ ok: false, error: 'Tienda no permitida.' });
  });
  it('"un día antes" tiene que ser sí o no', () => {
    expect(cleanNotice({ ...ok, notify_day_before: 'si' }, null)).toEqual({ ok: false, error: 'Falta decir si avisa un día antes.' });
  });
});

describe('quién ya picó "Enterado"', () => {
  it('separa a quien lo vio (con su hora, en orden) de quien falta; sólo de la tienda del aviso', () => {
    const emps = [
      { id: 'a', name: 'LAURA', company_id: LF }, { id: 'b', name: 'EDDIE', company_id: LF },
      { id: 'c', name: 'YESI', company_id: BFM }, { id: 'd', name: 'BETO', company_id: LF },
    ];
    const acks = [{ employee_id: 'd', seen_at: '2026-12-30T15:10:00Z' }, { employee_id: 'a', seen_at: '2026-12-30T14:05:00Z' }];
    expect(ackSummary(notice({ company_id: LF }), emps, acks)).toEqual({
      seen: [{ id: 'a', name: 'LAURA', at: '2026-12-30T14:05:00Z' }, { id: 'd', name: 'BETO', at: '2026-12-30T15:10:00Z' }],
      missing: [{ id: 'b', name: 'EDDIE' }],
    });
    expect(ackSummary(notice({ company_id: null }), emps, acks).missing.map(m => m.name)).toEqual(['EDDIE', 'YESI']);
  });
});
