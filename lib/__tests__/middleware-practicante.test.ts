import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { signSession } from '../auth-session';
import { middleware } from '../../middleware';

// jest no conoce el atajo '@/' (jest.config sin moduleNameMapper): se lo damos sólo a este archivo.
jest.mock('@/lib/auth-session', () => jest.requireActual('../auth-session'), { virtual: true });

// Qué deja pasar el candado de rutas a la practicante, y que su menú sólo lleve a donde sí puede entrar
// (un renglón del menú que el candado rechaza la regresaría al Dashboard sin decir nada).

const SECRET = 'solo-prueba-middleware';

async function visit(path: string, role: string) {
  process.env.AUTH_SECRET = SECRET;
  const token = await signSession({ role, name: 'Prueba', company: 'laferre' }, SECRET, 600);
  const res = await middleware(new NextRequest(`http://localhost${path}`, { headers: { cookie: `lf_admin_session=${token}` } }));
  const location = res.headers.get('location');
  return location ? new URL(location).pathname : 'pasa';
}

describe('middleware: la practicante', () => {
  it('entra al Calendario', async () => {
    expect(await visit('/calendario', 'practicante')).toBe('pasa');
  });

  it('sigue entrando a lo de antes', async () => {
    for (const p of ['/dashboard', '/reportes', '/mis-actividades', '/mis-capacitaciones']) {
      expect([p, await visit(p, 'practicante')]).toEqual([p, 'pasa']);
    }
  });

  it('no entra a crear ni a cambiar actividades, ni a lo del admin', async () => {
    for (const p of ['/actividades', '/actividades/nueva', '/equipo', '/urgente', '/avisos', '/ajustes', '/capacitaciones', '/firmas', '/inventario', '/conoce']) {
      expect([p, await visit(p, 'practicante')]).toEqual([p, '/dashboard']);
    }
  });

  it('no se cuela por una ruta que sólo empieza igual', async () => {
    expect(await visit('/calendariox', 'practicante')).toBe('/dashboard');
  });

  it('el admin entra a todo', async () => {
    expect(await visit('/actividades/nueva', 'admin')).toBe('pasa');
  });

  it('cada renglón de su menú lleva a una página que el candado le deja ver', async () => {
    const shell = readFileSync(join(process.cwd(), 'components/AdminShell.tsx'), 'utf8');
    const block = shell.match(/const INTERN_NAV_ITEMS = \[([\s\S]*?)\];/)?.[1] ?? '';
    const hrefs = [...block.matchAll(/href:\s*'([^']+)'/g)].map(m => m[1]);
    expect(hrefs).toContain('/calendario');
    for (const p of hrefs) expect([p, await visit(p, 'practicante')]).toEqual([p, 'pasa']);
  });
});
