import { remindResult } from '../remind-result';

describe('remindResult (texto del botón Recordar)', () => {
  it('dice a cuántos celulares les llegó', () => {
    expect(remindResult(true, { ok: true, delivered: 2, pending: 0 })).toEqual({ phase: 'sent', text: 'Llegó a 2 celulares' });
    expect(remindResult(true, { ok: true, delivered: 1, pending: 0 })).toEqual({ phase: 'sent', text: 'Llegó a 1 celular' });
  });
  it('si Google no alcanzó a contestar, dice "Enviado" en vez de "Llegó"', () => {
    expect(remindResult(true, { ok: true, delivered: 1, pending: 1 })).toEqual({ phase: 'sent', text: 'Enviado a 2 celulares' });
  });
  it('sin celulares registrados', () => {
    expect(remindResult(true, { ok: false, error: 'no tokens' })).toEqual({ phase: 'error', text: 'Ningún celular tiene la app' });
  });
  it('se mandó pero ningún celular existía', () => {
    expect(remindResult(true, { ok: false, error: 'ninguno', delivered: 0 })).toEqual({ phase: 'error', text: 'No llegó a ningún celular' });
  });
  it('error del servidor', () => {
    expect(remindResult(false, { error: 'empresa no permitida' })).toEqual({ phase: 'error', text: 'No se pudo avisar' });
    expect(remindResult(false, {})).toEqual({ phase: 'error', text: 'No se pudo avisar' });
  });
});
