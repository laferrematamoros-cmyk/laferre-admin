# Avisos programados — plan de construcción

> Diseño: `docs/superpowers/specs/2026-12-01-avisos-programados-design.md`. Rama `avisos-programados` (panel) y `avisos` (app).
> Se ejecuta en esta misma sesión, en orden y con TDD. Nada se sube sin "súbelo"; nada se manda por OTA sin "sí, mándala".

**Meta:** los últimos N días del mes, un aviso fijo en el teléfono con "Enterado", notificaciones (un día antes y el día) y una sección "Avisos" en el panel.

**Piezas:** SQL 016 (tablas cerradas + RPCs para el teléfono), regla pura compartida, tick en `/api/reminders`, página `/avisos`, franja en Inicio.

---

### Tarea 1 — Regla pura del panel (`lib/notices.ts`, prueba `lib/__tests__/notices.test.ts`)

Funciones:
- `noticeOn(lastDays, 'YYYY-MM-DD')`;
- `addDays`;
- `noticeDayNumbers`;
- `datesLabel`, que da "30 y 31 de diciembre" o "29, 30 y 31 de diciembre";
- `rangeLine`;
- `duePushes(notices, now)`;
- `pushText(notice, kind, day)`;
- `cleanNotice(input, own)`, que valida;
- `ackSummary(employees, acks)`.

Casos de la regla:
- dic 2026 con N = 2: 30 y 31 sí, 29 no;
- nov: 29 y 30;
- feb 2027: 27 y 28;
- feb 2028: 28 y 29;
- N = 1 y N = 3.

Casos de `duePushes`:
- 7:59 da nada, 8:00 da `day_of`;
- el 29 a las 8:00 da `day_before`;
- sin "un día antes", el 29 da nada;
- en pausa, nada;
- a las 20:00, nada;
- la hora se cuenta en Matamoros (instante UTC).

Casos de `cleanNotice`:
- título vacío o largo;
- 0 o 4 días;
- 05:00 o 19:30;
- tienda null cuando el usuario está fijo a una;
- uuid inválido.

Casos de `ackSummary`:
- separa vistos (con hora) de los que faltan;
- ignora a los empleados de baja.

Correr `npx jest lib/__tests__/notices.test.ts`. Primero debe fallar y después pasar. Commit.

### Tarea 2 — SQL 016 + prueba

- `supabase/016_avisos_programados.sql`:
  - tablas `scheduled_notices`, `scheduled_notice_acks` y `scheduled_notice_sends`, con RLS y sin políticas, y `revoke` para anon y authenticated;
  - funciones `notice_is_on`, `shop_today`, `notices_on`, `notice_ack_on` (internas) y `notices_today`, `notice_ack` (anon);
  - el aviso inicial, si la tabla está vacía;
  - `notify pgrst`;
  - un select de verificación.
- `supabase/016_avisos_programados_prueba.sql`: un `do $$` que truena a propósito con los resultados, para no guardar nada.
- Paridad: `notice_is_on` contra `noticeOn` del TS, día por día, de oct 2026 a mar 2028.
- Correr con el arnés PGlite del scratchpad (`run.mjs` + `prelude.sql`). Commit.

### Tarea 3 — Revisor (`lib/notices-server.ts`, `app/api/reminders/route.ts`)

- `runNoticeTick(db, now)`:
  - lee los avisos prendidos y calcula `duePushes`;
  - aparta con `upsert(..., { onConflict: 'notice_id,day,kind', ignoreDuplicates: true }).select('notice_id, kind')`;
  - manda sólo lo que se apartó, a los teléfonos de su tienda o de las dos (`reminderTargets` con la lista vacía);
  - deja una línea de bitácora por envío.
- En la ruta: va en try/catch después de capacitaciones, y `notices` entra en todas las respuestas JSON.
- Prueba: `npx tsc --noEmit` y jest completo. Commit.

### Tarea 4 — Panel `/avisos`

- `app/avisos/actions.ts` (`'use server'`, `adminAccess`, `allows`/`ownsRow`):
  - `loadNotices()` regresa `{ ok, missingSql?, today, notices, acks, employees, companies }`;
  - `saveNotice(input)` crea o edita;
  - `setNoticeActive(id, on)`;
  - `deleteNotice(id)`.
- `app/avisos/page.tsx` (cliente, `AdminShell`, estilos de `panel.module.css` + `components/avisos/avisos.module.css`):
  - lista de tarjetas: regla en palabras, "Próximo: …" o "HOY · Enterados X de Y" con nombres;
  - formulario para crear o editar, pausar y eliminar (con confirmación);
  - mensaje "Falta correr el SQL 016".
- Menú en `components/AdminShell.tsx`: "Avisos" debajo de Urgente (sólo en la lista de admin).
- Prueba:
  - `npx tsc --noEmit` y `next build`;
  - en local con el token: la página carga y enseña "Falta correr el SQL 016", porque la base todavía no tiene la 016;
  - no se guarda nada.
- Commit.

### Tarea 5 — Teléfono (`laferre-actividades`, rama `avisos`)

- `lib/notices.ts` (pura): `datesLabel`, `rangeLine`, tipos. Prueba `lib/__tests__/notices.test.ts`.
- `lib/noticesApi.ts`:
  - `loadNotices(employeeId)`: con error regresa null;
  - `ackNotice(noticeId, employeeId)`.
- `components/NoticeBanner.tsx`:
  - tarjeta roja con "Enterado";
  - plegada en gris con "Enterado ✓";
  - error en línea si no se pudo guardar.
- `app/(employee)/index.tsx`: cargar en `loadData` (Promise.all) y pintar debajo del saludo.
- Prueba:
  - jest;
  - `npx tsc --noEmit`;
  - export web + Playwright con la RPC simulada y las escrituras bloqueadas;
  - capturas de la franja abierta, la plegada y el error.
- Commit.

### Tarea 6 — Cierre

- Memoria `laferre-avisos-programados.md` + línea en MEMORY.md.
- Decirle al dueño: correr el SQL 016 (y la prueba), luego "súbelo", luego "sí, mándala".
