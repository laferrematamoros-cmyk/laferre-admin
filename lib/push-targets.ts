// A qué teléfonos le llega el recordatorio de una actividad (automático o con el botón "Recordar").
// Antes /api/reminders mandaba cada aviso a TODOS los teléfonos registrados, de las
// dos empresas: un aviso de La Ferre sonaba también en los de BFM.

/** employee_id: a quién está registrado el teléfono (supabase/008, modo "un teléfono por persona"). */
export interface DeviceRow { token: string | null; company_id: string | null; employee_id?: string | null; }
export interface EmployeeTokenRow { id: string; company_id: string | null; push_token: string | null; }
export interface PushActivity { company_id: string | null; assigned_employee_ids: string[] | null; }

/**
 * Los teléfonos propios de estas personas, sólo de su empresa:
 * - el registrado a su nombre en device_tokens (la app lo vuelve a poner cada vez que abre);
 * - su push_token de employees, MENOS si device_tokens dice que ese teléfono hoy es de otra
 *   persona: push_token se escribe al escoger el nombre y se queda viejo (EDDIE apuntaba al de LAURA).
 */
function ownTokens(companyId: string, ids: string[], devices: DeviceRow[], employees: EmployeeTokenRow[]): string[] {
  const owner = new Map(devices.filter(d => d.token).map(d => [d.token as string, d.employee_id ?? null]));
  const own = [
    ...devices.filter(d => d.company_id === companyId && d.employee_id && ids.includes(d.employee_id) && d.token).map(d => d.token as string),
    ...employees
      .filter(e => e.company_id === companyId && ids.includes(e.id) && e.push_token)
      .filter(e => { const o = owner.get(e.push_token as string); return !o || o === e.id; })
      .map(e => e.push_token as string),
  ];
  return [...new Set(own)];
}

function companyTokens(companyId: string, devices: DeviceRow[]): string[] {
  return [...new Set(devices.filter(d => d.company_id === companyId && d.token).map(d => d.token as string))];
}

/**
 * Regla del botón "Recordar" (/api/push) y del recordatorio automático (/api/reminders):
 * - a nombre de alguien con teléfono propio → sólo a esa(s) persona(s) ('personas');
 * - general, o nadie de los asignados tiene teléfono → a los teléfonos de SU empresa ('todos').
 * Nunca a otra empresa. Sin repetidos.
 */
export function assignedTargets(companyId: string | null, assigned: string[], devices: DeviceRow[], employees: EmployeeTokenRow[]): { tokens: string[]; target: 'personas' | 'todos' } {
  if (!companyId) return { tokens: [], target: 'todos' };
  const personal = assigned.length ? ownTokens(companyId, assigned, devices, employees) : [];
  if (personal.length) return { tokens: personal, target: 'personas' };
  return { tokens: companyTokens(companyId, devices), target: 'todos' };
}

export function reminderTargets(act: PushActivity, devices: DeviceRow[], employees: EmployeeTokenRow[]): string[] {
  return assignedTargets(act.company_id, act.assigned_employee_ids ?? [], devices, employees).tokens;
}

/**
 * Los teléfonos de UNA persona (la de turno de una lista con firma, supabase/010): los suyos
 * (ver ownTokens). Si no tiene ninguno, a los de su empresa, igual que un recordatorio general.
 */
export function personTargets(companyId: string | null, employeeId: string, devices: DeviceRow[], employees: EmployeeTokenRow[]): string[] {
  return assignedTargets(companyId, [employeeId], devices, employees).tokens;
}

/**
 * Avisos programados (supabase/016): a los teléfonos de la tienda del aviso, o de las dos
 * si el aviso es de las dos (null). Un teléfono sin tienda nunca recibe. Sin repetidos.
 */
export function noticeTargets(companyId: string | null, devices: DeviceRow[]): string[] {
  const tokens = devices
    .filter(d => d.token && d.company_id && (companyId === null || d.company_id === companyId))
    .map(d => d.token as string);
  return [...new Set(tokens)];
}
