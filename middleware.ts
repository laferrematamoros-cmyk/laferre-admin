import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth-session';

const SESSION_COOKIE = 'lf_admin_session';

// Rutas que el rol 'practicante' puede ver. Todo lo demás lo manda al dashboard.
// Calendario: sólo ver la semana y abrir la misma ficha que en el Dashboard (sin "Nueva actividad").
const INTERN_ALLOWED = ['/dashboard', '/calendario', '/reportes', '/mis-actividades', '/mis-capacitaciones'];

export async function middleware(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const secret = process.env.AUTH_SECRET;
  // Fail-closed: sin secreto configurado, ninguna sesión es válida (igual que lib/auth.ts).
  const payload = token && secret ? await verifySession(token, secret) : null;

  if (!payload) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  // El practicante sólo entra a INTERN_ALLOWED; cualquier otra ruta → dashboard.
  if (payload.role === 'practicante') {
    const path = req.nextUrl.pathname;
    const allowed = INTERN_ALLOWED.some(p => path === p || path.startsWith(p + '/'));
    if (!allowed) {
      const url = req.nextUrl.clone();
      url.pathname = '/dashboard';
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

// Protege todo MENOS: /login, /api, la página de capacitación que abre el teléfono
// (/ver-capacitacion/…, la protege su sesión de 12 h; va con la diagonal para no
// destapar /capacitaciones), archivos estáticos de Next, el manifiesto del PWA y
// cualquier imagen (.png/.svg/.ico). Los íconos deben ser públicos para que el
// navegador pueda leer el manifiesto y ofrecer "Instalar".
// Lo revisa lib/__tests__/middleware-matcher.test.ts.
export const config = {
  matcher: ['/((?!login|api|ver-capacitacion/|_next/static|_next/image|manifest.webmanifest|.*\\.(?:png|svg|ico|jpg|jpeg|webp)$).*)'],
};
