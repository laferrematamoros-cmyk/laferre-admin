import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getSession } from '@/lib/auth';
import { assignedTargets, type DeviceRow, type EmployeeTokenRow } from '@/lib/push-targets';
import { pushExpoReport, pruneDeadTokens } from '@/lib/expo-push';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'no autorizado' }, { status: 401 });
  }

  const { title, body, companyId: requested, employeeIds } = await req.json();

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Un usuario fijado a una empresa (practicante) sólo puede avisar a la suya.
  let companyId: string | undefined = typeof requested === 'string' && UUID.test(requested) ? requested : undefined;
  if (session.company) {
    const { data: own } = await supabase.from('companies').select('id').eq('slug', session.company).maybeSingle();
    if (!own || (companyId && companyId !== own.id)) {
      return NextResponse.json({ ok: false, error: 'empresa no permitida' }, { status: 403 });
    }
    companyId = own.id;
  }
  if (!companyId) return NextResponse.json({ ok: false, error: 'falta la empresa' }, { status: 400 });

  // Si vienen empleados, el aviso va sólo a SUS teléfonos (lib/push-targets: el registrado a su nombre).
  // Si ninguno tiene teléfono, o no vienen empleados (actividad general, Urgente), va a toda la empresa.
  const ids = Array.isArray(employeeIds)
    ? employeeIds.filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 50)
    : [];
  const [devs, emps] = await Promise.all([
    supabase.from('device_tokens').select('token, company_id, employee_id').eq('company_id', companyId),
    supabase.from('employees').select('id, company_id, push_token').eq('company_id', companyId).not('push_token', 'is', null),
  ]);
  const dbError = devs.error ?? emps.error;
  if (dbError) return NextResponse.json({ ok: false, error: dbError.message }, { status: 500 });
  const { tokens, target } = assignedTargets(companyId, ids, (devs.data ?? []) as DeviceRow[], (emps.data ?? []) as EmployeeTokenRow[]);

  if (tokens.length === 0) return NextResponse.json({ ok: false, error: 'no tokens', target, sent: 0, delivered: 0 });

  // Antes se regresaba ok:true con sólo mandarlo a Expo y el panel decía "Avisado" aunque ningún teléfono
  // existiera. Ahora se espera lo que contestó Google, y los teléfonos muertos se quitan de la lista.
  const report = await pushExpoReport(tokens, String(title ?? ''), String(body ?? ''));
  if (report.dead.length) await pruneDeadTokens(supabase, report.dead).catch(() => {});
  const reached = report.delivered + report.pending;
  return NextResponse.json({
    ok: reached > 0,
    ...(reached > 0 ? {} : { error: 'ninguno' }),
    target,
    sent: report.sent,
    delivered: report.delivered,
    pending: report.pending,
    dead: report.dead.length,
    failed: report.failed,
  });
}
