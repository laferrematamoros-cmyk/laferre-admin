import { reminderTargets, assignedTargets, personTargets, noticeTargets, type DeviceRow, type EmployeeTokenRow } from '../push-targets';

const LF = 'a6798a18-9565-4f2b-929a-0c6771e7ef54';
const BFM = '22604654-8a66-4a30-9a20-ab48d7a9c794';

const devices: DeviceRow[] = [
  { token: 'lf-caja', company_id: LF },
  { token: 'lf-laura', company_id: LF },
  { token: 'bfm-1', company_id: BFM },
  { token: 'bfm-2', company_id: BFM },
  { token: null, company_id: LF },
  { token: 'sin-empresa', company_id: null },
];
const emps: EmployeeTokenRow[] = [
  { id: 'laura', company_id: LF, push_token: 'lf-laura' },
  { id: 'eddie', company_id: LF, push_token: null },
  { id: 'misael', company_id: BFM, push_token: 'bfm-1' },
];

describe('reminderTargets', () => {
  it('una general de La Ferre sólo llega a los teléfonos de La Ferre', () => {
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: [] }, devices, emps).sort()).toEqual(['lf-caja', 'lf-laura']);
  });

  it('una general de BFM sólo llega a los de BFM', () => {
    expect(reminderTargets({ company_id: BFM, assigned_employee_ids: null }, devices, emps).sort()).toEqual(['bfm-1', 'bfm-2']);
  });

  it('a nombre de alguien con teléfono: sólo a esa persona', () => {
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['laura'] }, devices, emps)).toEqual(['lf-laura']);
  });

  it('si los asignados no tienen teléfono, a los de su empresa', () => {
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['eddie'] }, devices, emps).sort()).toEqual(['lf-caja', 'lf-laura']);
  });

  it('nunca toma el teléfono de alguien de otra empresa aunque esté asignado', () => {
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['misael'] }, devices, emps).sort()).toEqual(['lf-caja', 'lf-laura']);
  });

  it('sin empresa o sin teléfonos no manda nada', () => {
    expect(reminderTargets({ company_id: null, assigned_employee_ids: [] }, devices, emps)).toEqual([]);
    expect(reminderTargets({ company_id: 'otra', assigned_employee_ids: [] }, devices, emps)).toEqual([]);
  });

  it('sin repetidos', () => {
    const dup: DeviceRow[] = [{ token: 'x', company_id: LF }, { token: 'x', company_id: LF }];
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: [] }, dup, [])).toEqual(['x']);
  });

  // El teléfono a nombre de alguien hoy es el de device_tokens.employee_id (la app lo pone cada vez que
  // abre); employees.push_token se escribe al escoger el nombre y se puede quedar con el teléfono de otro.
  it('usa el teléfono registrado a su nombre aunque no tenga push_token', () => {
    const d: DeviceRow[] = [...devices, { token: 'lf-eddie-tel', company_id: LF, employee_id: 'eddie' }];
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['eddie'] }, d, emps)).toEqual(['lf-eddie-tel']);
  });

  it('no usa un push_token viejo que hoy es el teléfono de otra persona (EDDIE apuntaba al de LAURA)', () => {
    const d: DeviceRow[] = [{ token: 'lf-laura', company_id: LF, employee_id: 'laura' }, { token: 'lf-caja', company_id: LF }];
    const e: EmployeeTokenRow[] = [{ id: 'eddie', company_id: LF, push_token: 'lf-laura' }, { id: 'laura', company_id: LF, push_token: 'lf-laura' }];
    // EDDIE no tiene teléfono propio → a los de su empresa, como siempre.
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['eddie'] }, d, e).sort()).toEqual(['lf-caja', 'lf-laura']);
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['laura'] }, d, e)).toEqual(['lf-laura']);
  });

  it('un push_token que no está en device_tokens sí se usa (teléfono que se registró a la antigua)', () => {
    expect(reminderTargets({ company_id: LF, assigned_employee_ids: ['laura'] }, [{ token: 'lf-caja', company_id: LF }], emps)).toEqual(['lf-laura']);
  });
});

describe('assignedTargets (botón Recordar: dice si fue a las personas o a todos)', () => {
  it('a nombre de alguien con teléfono: personas', () => {
    expect(assignedTargets(LF, ['laura'], devices, emps)).toEqual({ tokens: ['lf-laura'], target: 'personas' });
  });
  it('general o sin teléfono propio: todos los de la empresa', () => {
    expect(assignedTargets(LF, [], devices, emps).target).toBe('todos');
    expect(assignedTargets(LF, ['eddie'], devices, emps)).toEqual({ tokens: ['lf-caja', 'lf-laura'], target: 'todos' });
  });
});

describe('personTargets (la persona de turno de una lista)', () => {
  const devs: DeviceRow[] = [
    ...devices,
    { token: 'lf-eddie-tel', company_id: LF, employee_id: 'eddie' },
    { token: 'bfm-eddie', company_id: BFM, employee_id: 'eddie' }, // otra empresa: nunca
  ];
  it('el teléfono registrado a su nombre (device_tokens) aunque no tenga push_token', () => {
    expect(personTargets(LF, 'eddie', devs, emps)).toEqual(['lf-eddie-tel']);
  });
  it('también el push_token de employees, sin repetir', () => {
    const d2: DeviceRow[] = [...devs, { token: 'lf-laura', company_id: LF, employee_id: 'laura' }];
    expect(personTargets(LF, 'laura', d2, emps)).toEqual(['lf-laura']);
  });
  it('sin teléfono propio: a los teléfonos de su empresa (como un recordatorio general)', () => {
    expect(personTargets(LF, 'yaja', devs, emps).sort()).toEqual(['lf-caja', 'lf-eddie-tel', 'lf-laura']);
  });
  it('sin empresa, nada', () => {
    expect(personTargets(null, 'eddie', devs, emps)).toEqual([]);
  });
});

describe('noticeTargets (avisos programados, supabase/016)', () => {
  it('aviso de una tienda: sólo sus teléfonos', () => {
    expect(noticeTargets(LF, devices).sort()).toEqual(['lf-caja', 'lf-laura']);
    expect(noticeTargets(BFM, devices).sort()).toEqual(['bfm-1', 'bfm-2']);
  });
  it('aviso de las dos tiendas: los teléfonos de las dos, sin repetidos ni los que no tienen tienda', () => {
    expect(noticeTargets(null, [...devices, { token: 'lf-caja', company_id: LF }]).sort()).toEqual(['bfm-1', 'bfm-2', 'lf-caja', 'lf-laura']);
  });
});
