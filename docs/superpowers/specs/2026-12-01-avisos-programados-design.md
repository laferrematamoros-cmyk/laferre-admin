# Avisos programados ("NO se factura" a fin de mes)

**Fecha:** 2026-12-01 · **Aprobado por el dueño:** sí. Eligió los últimos 2 días del mes, con "Enterado" y con aviso un día antes.

## Qué pidió

Los últimos días de cada mes no se factura, y la app debe avisarlo esos días. No es una tarea que se palomee: es un aviso.

**Por qué no es una actividad:** una actividad tiene hora límite, sale roja "Atrasada" y cuenta en Reportes. Además, las actividades no saben de "día del mes". Por eso esto es una pieza aparte, pequeña y reutilizable para otros avisos que se repiten.

## La regla

- Un aviso sale los **últimos N días de cada mes** (N = 1, 2 o 3).
  - Con N = 2: diciembre 30 y 31, noviembre 29 y 30, febrero 27 y 28 (28 y 29 en año bisiesto).
- **Día anterior** (opcional): el día justo antes del primero. Con N = 2 en diciembre es el 29.
- Todo se cuenta con la hora de Matamoros (`America/Matamoros`).
- En SQL, `p_day` está dentro cuando `(primer día del mes siguiente) − p_day ≤ N`.

## Datos — `supabase/016_avisos_programados.sql` (lo corre el dueño)

**Tablas.** Las tres tienen RLS prendido, sin políticas, y `revoke all` para anon y authenticated. Nadie las lee directo; el panel entra con la llave de servicio.

- **`scheduled_notices`**
  - `id`
  - `title` (1–80 caracteres)
  - `body` (≤ 200, opcional)
  - `company_id` (null = las dos tiendas)
  - `last_days` (1–3, por defecto 2)
  - `notify_day_before` (por defecto sí)
  - `notify_time` (por defecto 08:00, entre 06:00 y 19:00)
  - `is_active`
  - `created_at`
- **`scheduled_notice_acks`**
  - columnas: `notice_id`, `day`, `employee_id`, `seen_at`
  - llave primaria: (notice_id, day, employee_id), así que un Enterado por persona y por día
  - borrado en cascada con el aviso y con el empleado
- **`scheduled_notice_sends`**
  - columnas: `notice_id`, `day`, `kind` ('day_before' | 'day_of'), `sent_at`
  - llave primaria: (notice_id, day, kind)
  - es lo que garantiza que cada notificación salga una sola vez

**Funciones.** Todas con `set search_path = public`. Las que leen o escriben tablas (`notices_on`, `notice_ack_on`, `notices_today` y `notice_ack`) son `security definer`; `notice_is_on` y `shop_today` no lo necesitan.

- **Internas**, sin permiso para anon:
  - `notice_is_on(last_days, day)`
  - `shop_today()`
  - `notices_on(p_employee, p_day)`
  - `notice_ack_on(p_notice, p_employee, p_day)`
  - Llevan el día como parámetro para poder probarlas.
- **`notices_today(p_employee)`**, para el teléfono, llamada con anon:
  - devuelve `{ today, notices: [{ id, title, body, last_days, acked }] }`;
  - sólo trae avisos prendidos de la tienda del empleado (o de las dos) que tocan hoy;
  - con un empleado que no existe o está de baja: `{ today, notices: [] }`.
- **`notice_ack(p_notice, p_employee)`**, para el teléfono, llamada con anon:
  - valida que el empleado esté activo, que el aviso esté prendido, que sea de su tienda y que toque hoy;
  - guarda con `on conflict do nothing`;
  - devuelve `{ ok }` o `{ ok: false, error }`.
- **Aviso inicial:** el SQL lo crea si la tabla está vacía.
  - título "NO se factura"
  - mensaje "Cierre de mes. Se vuelve a facturar el día 1."
  - las dos tiendas, últimos 2 días, con aviso un día antes, a las 08:00

## Notificaciones — en el revisor de cada 5 min (`/api/reminders`)

- `runNoticeTick(db, now)` en `lib/notices-server.ts`.
  - Va en su propio try/catch, como inventario y capacitaciones: si falla (por ejemplo, sin el SQL 016), no tumba lo demás.
- La parte pura vive en `lib/notices.ts` (jest). `duePushes(notices, now)` decide qué toca:
  - hoy toca el aviso → `day_of`;
  - mañana toca y hoy no, y está prendido "un día antes" → `day_before`;
  - sólo si la hora de Matamoros ya pasó `notify_time` y es antes de las 20:00;
  - si el revisor se salta una vuelta, la notificación sale en la siguiente.
- **Apartado:**
  - primero se leen los teléfonos; si no se pueden leer, no se aparta nada y se intenta en la siguiente vuelta;
  - `upsert(..., { onConflict: 'notice_id,day,kind', ignoreDuplicates: true }).select()`;
  - sólo se manda lo que regresó apartado (sin `.select()` no se sabe qué se apartó);
  - si Expo no la acepta (o no contesta), se borra el apartado y la siguiente vuelta lo vuelve a intentar, siempre antes de las 20:00.
  - `pushExpo` manda en tandas de 100 (el máximo de Expo) y dice si alguna no se aceptó.
- **A quién:** a los teléfonos de esa tienda, o de las dos (`noticeTargets` en `lib/push-targets.ts`). Nunca a la otra tienda.
- **Textos** (para un aviso con título "NO se factura"):
  - el día del aviso: **"Hoy: NO se factura"** / *mensaje* (o, sin mensaje, "Hoy y mañana · 30 y 31 de diciembre");
  - un día antes: **"Mañana: NO se factura"** / "30 y 31 de diciembre. *mensaje*".

## Panel — sección "Avisos" (`/avisos`)

- Va en el menú debajo de Urgente, con el mismo acceso que Urgente:
  - `adminAccess`;
  - un usuario fijado a una tienda sólo ve y edita los avisos de su tienda, y no puede crear avisos "de las dos".
- Datos por server actions con la llave de servicio (`app/avisos/actions.ts`):
  - `loadNotices`
  - `saveNotice` (crear o editar)
  - `setNoticeActive`
  - `deleteNotice`
  - Se valida todo en el servidor: largo de textos, 1–3 días, hora entre 06:00 y 19:00, tienda permitida.
- **Formulario:**
  - Título
  - Mensaje (opcional)
  - Tienda: las dos, La Ferre o BFM
  - Días: últimos 1, 2 o 3
  - "Avisar un día antes"
  - Hora de la notificación
- **Tarjeta de cada aviso:**
  - la regla en palabras: "Últimos 2 días de cada mes · avisa un día antes · 8:00";
  - "Próximo: 30 y 31 de diciembre";
  - **los días del aviso:** "HOY · Enterados 5 de 7", con nombres y hora de quien ya lo vio y la lista de quien falta (empleados activos de esa tienda);
  - botones: Editar, Pausar/Reanudar, Eliminar (pide confirmación).
- **Sin el SQL 016:** la página dice "Falta correr el SQL 016" y no truena.

## Teléfono (se manda por internet; sólo con "sí, mándala")

- `lib/notices.ts` (pura, jest):
  - `rangeLine`: "Hoy es el último día" / "Hoy y mañana" / "Hoy, mañana y pasado";
  - `datesLabel`: "30 y 31 de diciembre".
  - Los cálculos parten del `today` que regresa el servidor, no de la fecha del teléfono.
- `lib/noticesApi.ts`:
  - `loadNotices(employeeId)`: si falla regresa null, y se queda lo de antes, pero nunca una franja de un día anterior (el reloj del teléfono sólo dice si lo guardado ya es viejo; no calcula fechas);
  - `ackNotice(noticeId, employeeId)`.
- `components/NoticeBanner.tsx`, arriba de Inicio, debajo del saludo:
  - **sin Enterado:** tarjeta roja grande con el título, `rangeLine · datesLabel`, el mensaje y el botón **"Enterado"** (≥ 44 px de alto);
  - **con Enterado:** renglón gris compacto, "NO se factura · Enterado ✓", que sigue ahí todo el día;
  - al picar Enterado, el botón muestra que está guardando y la franja se pliega en cuanto se guarda; si falla, sigue abierta y dice "No se pudo guardar. Intenta de nuevo.";
  - si no contesta en 15 s se da por no guardado (el botón no se queda girando);
  - una recarga que salió antes de picar no vuelve a poner la franja roja (los Enterado ya guardados en este teléfono ganan, por día);
  - si el servidor dice que no ("Este aviso ya no es para hoy."), se muestra su mensaje y la pantalla se recarga.
- Se carga dentro de `loadData` de Inicio, junto con lo demás, y se vuelve a cargar al regresar a la pestaña.
- **Teléfonos sin la versión nueva:** no ven la franja, pero sí reciben las notificaciones, porque salen del servidor.

## Seguridad

- El teléfono nunca toca las tablas: sólo las dos funciones, y éstas devuelven datos que no son delicados.
- Apartar notificaciones lo hace el servidor con la llave de servicio.
- **Riesgo aceptado** (igual que en Urgente): sin contraseña por persona, alguien con la llave pública podría marcar "Enterado" a nombre de otro. Sólo afecta quién aparece como enterado.

## Pruebas

- **Panel (jest):**
  - la regla: diciembre, noviembre, febrero 2027 y febrero 2028, con N = 1, 2 y 3;
  - el día anterior;
  - `duePushes`: antes de la hora, después, en pausa, después de las 20:00, sin "un día antes";
  - las fechas en palabras y los textos de las notificaciones.
- **SQL (PGlite, `016_avisos_programados_prueba.sql`):**
  - `notice_is_on`;
  - `notices_on` por tienda: la suya sí, la otra no, null para las dos;
  - con un empleado de baja no trae nada;
  - Enterado repetido no duplica;
  - Enterado se rechaza con otra tienda o en un día que no toca;
  - anon no puede leer las tablas.
- **Teléfono:**
  - jest de `rangeLine` y `datesLabel`;
  - export web + Playwright con la base simulada y las escrituras bloqueadas: la franja sale, Enterado la pliega y el error la regresa.
- **Revisor (jest, `notices-server.test.ts`):** sólo manda lo apartado, nada si falla el apartado o la lectura de teléfonos, suelta el apartado si Expo no la acepta, y la tienda correcta.
- **Panel en local con el token:**
  - sin el SQL se ve el mensaje "Falta correr el SQL 016";
  - después del SQL, sólo lectura: no se guarda nada desde las pruebas, porque la base es la de producción.

## Orden de entrega

1. El dueño corre el SQL 016, y se verifica con consultas de sólo lectura.
2. Panel y revisor: se suben con "súbelo".
3. Teléfono: se manda con "sí, mándala".
