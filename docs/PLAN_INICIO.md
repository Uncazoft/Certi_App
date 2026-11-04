# Plan de implementación: la pestaña Inicio

## 1. Por qué el Inicio actual no sirve

| Rol | Qué muestra hoy | Problema |
|---|---|---|
| Candidato | Correo, teléfono y "estado de cuenta: Activo" | Son datos de **Mi perfil**. No dicen nada del proceso, que es lo único que le importa. |
| Evaluador | Lo mismo que el candidato, más el aviso de documentos rechazados | No dice qué expediente le toca atender. Para saberlo tiene que abrir **Mis Procesos** y revisar uno por uno. |
| Admin / Super admin | Un banner, 8 tarjetas de métricas y 4 pendientes | Las métricas repiten **Reportes**. Los pendientes solo cuentan, no dicen cuál ni desde cuándo. |

En el código también sobran cosas:
- Hay dos saludos para el admin: `dash-welcome` está oculto con una clase y debajo aparece `adm-hero`.
- Hay un bloque `stats-row` "legacy" que se dibuja pero queda oculto para el admin.

## 2. La idea: el Inicio es "qué me toca hoy"

Una sola regla para los cuatro roles: **el Inicio responde "¿qué tengo que hacer ahora?" y te lleva a hacerlo con un clic.** Las métricas van en Reportes y los datos personales en Mi perfil.

Para lograrlo, el sistema debe poder decir, por cada expediente, **a quién le toca el siguiente paso y cuál es**. Hoy esa lógica está repartida en la interfaz de cada etapa. El plan la junta en un solo lugar del backend, al que llamaremos **motor de turno**, y los cuatro Inicios lo usan.

> Respeta la decisión del cliente de **no imponer plazos**. El Inicio puede mostrar desde cuándo espera algo ("hace 6 días") como dato informativo, nunca como vencimiento ni alarma. Ver la decisión pendiente D1.

## 3. Qué ve cada rol

### Candidato

```
┌──────────────────────────────────────────────────────────┐
│  Hola, Ana                                               │
│  EC1268 · Atención al usuario                            │
│                                                          │
│  ▶ TU SIGUIENTE PASO                                     │
│    Firma tu carta compromiso                             │
│    Tu evaluador ya la preparó. Toma 2 minutos.           │
│                                   [ Firmar ahora → ]     │
├──────────────────────────────────────────────────────────┤
│  Tu avance   ●━━━━●━━━━◐────○                            │
│              Inicio Evaluación Resultados Certificado    │
├────────────────────────────┬─────────────────────────────┤
│  Tu evaluación             │  Tu evaluador               │
│  12 nov · 10:00 · Aula 3   │  Juan Pérez                 │
│  Lleva: identificación…    │  juan@…                     │
└────────────────────────────┴─────────────────────────────┘
```

1. **Tu siguiente paso**: una sola tarjeta grande con una sola acción. El botón abre el expediente directo en esa etapa (ya funciona con `?exp=&etapa=`). Puede estar en cuatro estados:
   - **Te toca**: aceptar derechos, firmar la carta, subir evidencias, responder resultados o contestar la encuesta.
   - **Esperando**: "Tu evaluador está revisando tus evidencias". Sin botón, con un tono tranquilo.
   - **Sin proceso**: guía de tres pasos (*Llena tu ficha → la validamos → te asignamos grupo*), marcando en cuál va según el estado de su ficha. Hoy esto no existe y el candidato nuevo llega a una pantalla vacía.
   - **Terminado**: "¡Eres competente!", con su certificado, el enlace de verificación y el estado del trámite.
2. **Tu avance**: las 4 fases del reproductor del expediente en una barra compacta. Es la misma agrupación `FASES` que ya usa el expediente, para que el candidato reconozca lo mismo en los dos lugares.
3. **Tu evaluación**: fecha, horario y lugar acordados en el plan (`PlanAcuerdo`), y qué llevar. Solo aparece cuando el plan está aceptado.
4. **Tu evaluador**: nombre y correo de contacto (decisión pendiente D2).
5. **Si tiene varios procesos**: una tarjeta "siguiente paso" por proceso, con los que esperan acción del candidato primero.

### Evaluador

```
┌──────────────────────────────────────────────────────────┐
│  Te toca (5)                                             │
│  ● Ana López   · EC1268 · Validar 3 evidencias   [Abrir] │
│  ● Luis Mora   · EC1268 · Emitir juicio          [Abrir] │
│  ● Rosa Díaz   · EC0217 · Cerrar diagnóstico     [Abrir] │
│  … ver todos                                             │
├────────────────────────────┬─────────────────────────────┤
│  Esta semana               │  Esperando al candidato (7) │
│  Mié 12 · 10:00 Ana López  │  Firmar carta ······· 3     │
│  Vie 14 · 09:00 Luis Mora  │  Subir evidencias ··· 4     │
├────────────────────────────┴─────────────────────────────┤
│  ⚠ Tu expediente de evaluador tiene 1 documento rechazado│
└──────────────────────────────────────────────────────────┘
```

1. **Te toca**: la lista de acciones del evaluador, una línea por expediente, con el botón **Abrir**, que lleva directo a la etapa. Un candidato puede tener varias pendientes; la línea muestra la primera en el orden del proceso.
2. **Esta semana**: las evaluaciones programadas en los planes aceptados de los próximos 7 días. Es lo más útil para organizarse y hoy no está en ninguna parte.
3. **Esperando al candidato**: los mismos expedientes, agrupados por lo que falta, solo como conteo. Sirve para saber a quién recordarle algo, sin llenar la pantalla.
4. **Etapas sin habilitar**: si un expediente está detenido porque el evaluador no ha habilitado la siguiente etapa al candidato, aparece en *Te toca* como "Habilitar *Carta compromiso* a Ana". Es el caso que más se pierde ahora que el acceso por etapa es independiente.
5. **Aviso de sus documentos**: se mantiene el que ya existe, al final y más discreto.

### Admin

```
┌──────────────────────────────────────────────────────────┐
│  Bandeja                                                 │
│  Fichas por validar ··········· 4  la más antigua: 6 días│
│  Juicios por ratificar ········ 2                        │
│  Trámites de certificado ······ 3  (2 sin enviar a ECE)  │
│  Documentos de evaluadores ···· 1                        │
│  Cotizaciones nuevas ·········· 5                        │
├──────────────────────────────────────────────────────────┤
│  Procesos por fase                                       │
│  Inicio ████████ 12  Evaluación █████ 8  Resultados ██ 3 │
│  Certificación █ 2                                       │
├────────────────────────────┬─────────────────────────────┤
│  Sin movimiento (informativo)│  Actividad reciente       │
│  Ana López · Carta · 15 días │  Juan emitió juicio · 2 h │
└────────────────────────────┴─────────────────────────────┘
```

1. **Bandeja**: lo que solo el admin puede destrabar. Cada fila lleva su conteo y un clic al lugar exacto. Al expandir una fila se ven los primeros 3 casos con nombre:
   - Fichas por validar.
   - Juicios por ratificar.
   - Trámites de certificado, por paso.
   - Documentos de evaluadores.
   - Cotizaciones.
2. **Procesos por fase**: una barra por fase (las mismas 4). Cada barra lleva a **Grupos** con el filtro de esa fase. Sustituye a las tarjetas "Procesos en curso" y "concluidos".
3. **Sin movimiento**: expedientes cuya última etapa completada es antigua. Se ordena por antigüedad y es solo informativo (D1).
4. **Actividad reciente**: las últimas 10 notificaciones de administración. Ya existen y el admin puede leerlas.
5. **Lo que sale del Inicio**:
   - Usuarios totales, satisfacción promedio y las demás métricas van a **Reportes**, donde casi todas ya están.
   - El botón "Actualizar métricas" desaparece, porque el Inicio carga datos frescos al entrar.

### Super admin

Es igual que el admin, más una tarjeta **Salud del sistema**:
- Últimas acciones de la auditoría (solo él puede leerlas).
- Cuántos administradores hay.
- Un acceso a la Landing Page.

## 4. Diseño técnico

### Backend: motor de turno y un endpoint

- **`conocer_serve/src/inicio/turno.ts`**: una función pura, sin base de datos, para que se pueda probar fácil.
  ```ts
  siguientePaso(proceso, etapas, datos) → {
    actor: 'CANDIDATO' | 'EVALUADOR' | 'ADMIN' | 'NADIE',
    etapa: StageCode, accion: string,   // "Firmar carta compromiso"
    detalle?: string,                    // "3 evidencias por validar"
    desde?: string                       // completed_at de la etapa anterior
  }
  ```
  - Las reglas por etapa salen del flujo actual.
  - Una etapa que el candidato debería hacer pero no tiene habilitada se convierte en `EVALUADOR: habilitar etapa`.
  - Reusa `faltantesExpediente` de `reports.rules.ts` donde aplique.
- **`GET /api/inicio`**: un solo endpoint que responde según el rol del token, con una sola llamada al entrar. Responde:
  - Al **candidato**: sus procesos con `siguientePaso`, el estado de su ficha, el plan aceptado (fecha y lugar), su evaluador y sus certificados.
  - Al **evaluador**: `teToca[]`, `esperandoCandidato{accion: n}`, `agenda[]` (planes de los próximos 7 días) y sus documentos.
  - Al **admin**: `bandeja{fichas, juicios, tramites, docsEvaluadores, cotizaciones}`, cada una con conteo, la fecha más antigua y los 3 primeros casos; además `porFase{}`, `sinMovimiento[]` y `actividad[]`.
  - Al **super admin**: lo mismo que al admin, más `auditoria[]`.
- **Rendimiento**: los datos se consultan por lote para todos los procesos del usuario (etapas, evidencias pendientes, planes, juicios), igual que ya lo hace `reports.service.summary`. Nunca se consulta proceso por proceso.

### Frontend

- `src/app/dashboard/inicio/`:
  - `inicio.component`: carga `GET /inicio` y elige la vista.
  - `inicio-candidato`, `inicio-evaluador`, `inicio-admin`: el super admin usa `inicio-admin` con la tarjeta extra.
  - `core/services/inicio.service.ts`: los tipos de la respuesta.
- Los botones de acción usan el formato de URL que ya existe, `?tab=…&exp=…&etapa=…`, así que abrir "Firmar ahora" es solo navegar.
- Estados de carga, vacío y error con `shared/estado` y los tokens del design system. No se agregan colores nuevos.
- En `dashboard.html` se borra el bloque `@if (activeTab() === 'inicio')`, unas 215 líneas, y se reemplaza por `<app-inicio>`. Lo que ya no se use en `dashboard.ts` se elimina:
  - `adminSummary` y `adminQuotes` si Reportes ya los carga por su cuenta.
  - `stats-row` y `adm-legacy-stats-hidden`.

## 5. Fases de implementación

Cada fase se puede subir sola sin romper el Inicio actual.

| # | Fase | Entrega | Listo cuando |
|---|---|---|---|
| 1 | **Motor de turno** | `turno.ts` con las reglas de todas las etapas activas | Para cada etapa, en cada estado, devuelve el actor y la acción correctos. Las pruebas del backend son tuyas: dejo los casos listados. |
| 2 | **Endpoint `/inicio`** | Respuesta por rol con consultas por lote | Responde rápido aunque el usuario tenga muchos procesos. Ningún rol ve datos de otro (el candidato solo los suyos, el evaluador solo sus asignados). |
| 3 | **Inicio del candidato** | Siguiente paso, avance, evaluación, evaluador y la guía sin proceso | Un candidato nuevo sabe qué hacer sin ayuda. El botón lo deja en la etapa exacta. |
| 4 | **Inicio del evaluador** | Te toca, agenda, esperando al candidato y sus documentos | Ningún expediente que requiera al evaluador queda fuera de *Te toca*, incluidas las etapas sin habilitar. |
| 5 | **Inicio del admin y super admin** | Bandeja, procesos por fase, sin movimiento, actividad y salud del sistema | Cada número lleva al lugar exacto. Las métricas que salieron están en Reportes. |
| 6 | **Limpieza** | Borrar el bloque viejo, las clases legacy y las señales sin uso | `dashboard.html` y `dashboard.ts` pierden el código del Inicio viejo y nada más cambia. |

Orden recomendado: 1 → 2 → 3 → 4 → 5 → 6. El candidato va primero porque hoy es quien peor está: ve datos de perfil en vez de su proceso.

## 6. Decisiones pendientes

- **D1. Antigüedad visible.** Mostrar "hace 6 días" y la sección *Sin movimiento*, solo informativa y sin vencimientos. ¿Sí, o se quita por completo para no parecer un plazo?
- **D2. Contacto del evaluador.** ¿El candidato ve el correo de su evaluador en el Inicio, o solo el nombre?
- **D3. Métricas del admin.** ¿Se mueven a Reportes las que no están ahí (cotizaciones, evaluadores activos), o se descartan?
- **D4. Recordatorios.** En "Esperando al candidato", ¿un botón para enviarle un recordatorio por notificación? Es nuevo y sería una fase 7 opcional.

## 7. Fase 1 hecha: motor de turno

Está en `conocer_serve/src/inicio/turno.ts`. Es una función pura, así que no necesita base de datos.

- `calcularTurno(etapas, datos)` devuelve:
  - `estado`: `en_curso`, `terminado` o `cancelado`.
  - `etapaActual`: la primera etapa sin completar.
  - `pasos[]`: lo que se puede hacer ahora, cada paso con `actor`, `accion` y `detalle`.
  - `desde`: desde cuándo está en esa etapa, solo informativo.
- `pasosDe(rol, turno)` filtra los pasos de un rol. El super admin cuenta como admin.
- Devuelve **varios pasos** y no uno solo porque en algunas etapas actúan dos personas a la vez. Por ejemplo, en evidencias el candidato entrega productos mientras el evaluador valida.
- Si al candidato le toca algo en una etapa que no tiene habilitada, el paso pasa al evaluador: «Habilitar *etapa* al candidato».
- Las reglas copian las validaciones de `StagesService`, `DictamenService` y `CertificatesService`. Si alguna cambia, `turno.ts` debe cambiar también.

### Casos para las pruebas (las escribes tú)

| # | Situación | Pasos esperados |
|---|---|---|
| 1 | Proceso `CANCELADO` o `CIERRE` | Ninguno; estado `cancelado` o `terminado` |
| 2 | Derechos sin aceptar | CANDIDATO: aceptar derechos |
| 3 | Diagnóstico sin modalidad | EVALUADOR: elegir modalidad |
| 4 | Diagnóstico en línea sin respuestas enviadas | CANDIDATO: responder el examen |
| 5 | Diagnóstico presencial sin foto / con foto y sin firma | CANDIDATO: subir foto y firmar / firmar |
| 6 | Diagnóstico listo para concluir | EVALUADOR: concluir el diagnóstico |
| 7 | Carta con decisión `curso_taller` | EVALUADOR: actualizar la decisión, **no** CANDIDATO |
| 8 | Carta pendiente y etapa **sin habilitar** al candidato | EVALUADOR: habilitar la etapa |
| 9 | Plan nulo o `borrador` / `propuesto` | EVALUADOR: preparar o enviar el plan / CANDIDATO: aceptar el plan |
| 10 | Evidencias: productos faltantes, evidencias por validar y reactivos sin contestar | CANDIDATO: entregar + EVALUADOR: validar + EVALUADOR: evaluar instrumento |
| 11 | Evidencias sin instrumento configurado | ADMIN: capturar el instrumento |
| 12 | Evidencias sin nada pendiente | EVALUADOR: cerrar la recopilación |
| 13 | Juicio sin pre-calificación / con pre-calificación | EVALUADOR: pre-calificación / emitir juicio |
| 14 | Resultados sin presentar / presentados sin respuesta | EVALUADOR: presentar / CANDIDATO: responder |
| 15 | Ratificación sin dictamen / `no_ratificado` | ADMIN: ratificar / ADMIN: reponer el proceso |
| 16 | Trámite sin solicitud o `rechazada` | ADMIN: iniciar el trámite |
| 17 | Trámite `aprobada` + `enviado_ece` sin preferencias | CANDIDATO: elegir entrega + ADMIN: registrar la solicitud a CONOCER |
| 18 | `aun_no_competente` con dictamen ratificado | Ninguno; estado `terminado` (no hay certificado) |
| 19 | Encuesta del proceso pendiente | CANDIDATO: contestar la encuesta |
| 20 | `pasosDe('SUPER_ADMIN', …)` | Mismos pasos que ADMIN |

## 8. Fase 2 hecha: `GET /api/inicio`

Está en `conocer_serve/src/inicio/`: `inicio.service.ts`, `inicio.controller.ts` e `inicio.module.ts`, registrado en `app.module.ts`. Responde según el rol del token:

| Rol | Respuesta |
|---|---|
| Candidato | `expedientes[]`, `fichas[]` (sus fichas con estado y motivo de rechazo), `certificados[]` (folio y token de verificación) |
| Evaluador | `expedientes[]` (solo los abiertos y asignados a él), `agenda[]` (evaluaciones acordadas de hoy a 7 días), `documentos{pendientes, rechazados}` |
| Admin | `bandeja[]` (fichas, ratificaciones, trámites, estándares sin instrumento, documentos de evaluadores y cotizaciones; cada fila con `total`, `masAntigua`, los primeros 3 `casos` y `destino`, la pestaña a la que lleva), `porFase[]`, `sinMovimiento[]` (5), `actividad[]` (10 notificaciones de administración) |
| Super admin | Lo mismo que el admin, más `auditoria[]` (10) |

Cada expediente trae:
- `turno`: estado, etapa actual, todos los pasos y `desde`.
- `misPasos`: solo los pasos de quien consulta.
- `fase`, `avance{hechas,total}` y `evaluacion`: fecha, lugar, horario y modalidad, solo si el plan ya se acordó.

**Decisiones tomadas por defecto (cámbialas si no te convencen):**
- **D2.** El candidato ve **solo el nombre** de su evaluador, no su correo.
- **D1.** `masAntigua` y `sinMovimiento` se devuelven como dato informativo. La fase 5 decide si se muestran.

**Rendimiento:** todas las tablas se leen en lote, con `.in()` en grupos de 150 ids. Son 15 consultas en paralelo sin importar cuántos expedientes haya. El admin solo ve los expedientes abiertos.

**Lo que conviene probar del endpoint:**
- Un candidato solo recibe sus expedientes y un evaluador solo los asignados.
- Un rol desconocido recibe `{ rol }` y nada más.
- `auditoria` solo aparece para SUPER_ADMIN.
- La agenda excluye los planes sin acordar y los de fechas pasadas.

## 9. Fase 3 hecha: Inicio del candidato

Los archivos nuevos están en `src/app/dashboard/inicio/` y `src/app/core/services/inicio.service.ts`:
- `inicio.component.ts`: carga `GET /inicio` y maneja los estados de carga y error con `app-estado`.
- `inicio-candidato.component.*`: la vista del candidato.
- `inicio.service.ts`: los tipos de la respuesta, para todos los roles.

Qué muestra:
- **Por cada proceso en curso**: la tarjeta *Tu siguiente paso* con un solo botón, "Ir ahora", que abre el expediente en la etapa exacta. Si no le toca nada, la tarjeta *En espera* explica qué está haciendo el evaluador o la administración, con frases dirigidas al candidato.
- **Debajo de la tarjeta**: el avance en las 4 fases, la fecha y el lugar de la evaluación acordada, el nombre del evaluador y el folio.
- **Procesos terminados**: "¡Eres competente!" con el folio y el enlace a la verificación pública, o "Todavía no competente".
- **Sin proceso**: una guía de 3 pasos (ficha → validación → grupo) según el estado de su ficha más reciente. Si la ficha está observada, muestra el motivo y el botón "Corregir mi ficha".
- **Otras solicitudes**: las fichas de estándares que todavía no tienen expediente.

Conexión con el panel:
- `dashboard.irDesdeInicio()` fija `?tab=&exp=&etapa=` antes de cambiar de pestaña, así que recargar deja al candidato donde estaba.
- El admin y el evaluador siguen con el Inicio anterior hasta las fases 4 y 5.

## 10. Fase 4 hecha: Inicio del evaluador

Archivos: `src/app/dashboard/inicio/inicio-evaluador.component.*` e `inicio-formato.ts`. Este último tiene las fechas en es-MX y lo comparten el candidato y el evaluador.

- **Aviso de documentos**: si tiene documentos rechazados o tipos requeridos sin validar. Lleva a *Mi perfil → Documentos*.
- **Te toca**: una fila por expediente con su primera acción y el detalle (por ejemplo, "3 reactivos por contestar"). El botón **Abrir** lleva a la etapa exacta en *Mis Procesos*. Se ordena con los que llevan más tiempo en su etapa primero. Se ven 6 y el resto con "Ver los N".
- **Esta semana**: las evaluaciones acordadas de los próximos 7 días, con día, horario y lugar. Al hacer clic abre el expediente.
- **Esperando a otros**: grupos plegables con conteo por lo que falta, separados en *Al candidato* y *A la administración*. Las acciones del candidato se reescriben en tercera persona ("Firmar su carta…"). El total cuenta expedientes distintos.

Cambios de paso:
- **Backend**: `documentos.pendientes` ahora usa `tiposPendientes`, la misma regla del resto del sistema: tipos requeridos sin un documento validado.
- **dashboard.html**: se quitaron del Inicio viejo el aviso de documentos del evaluador y las tarjetas de correo, teléfono y estado de cuenta. Ahí solo quedan el admin y el super admin.

## 11. Fase 5 hecha: Inicio del admin y del super admin

Archivos: `src/app/dashboard/inicio/inicio-admin.component.*`. Ahora los cuatro roles usan `<app-inicio>`. Se quitaron unas 190 líneas del Inicio viejo de `dashboard.html`: el banner, las 8 tarjetas de métricas y los pendientes.

- **Bandeja**: una fila por asunto (fichas, juicios por ratificar, trámites, estándares sin instrumento, documentos de evaluadores y cotizaciones). Cada fila muestra su total y "el más antiguo, hace N días". Las que tienen casos van arriba y las que están en cero dicen "Al día".
  - Al desplegar una fila se ven los primeros 3 casos. Cada uno lleva al lugar exacto:
    - una **ficha** abre *Solicitudes de Ficha* con esa ficha resaltada;
    - un **juicio** abre el expediente en *Ratificación de juicios*;
    - un **documento de evaluador** abre el detalle de ese usuario.
  - El botón **Ir** abre la pestaña completa.
- **Procesos en curso**: una barra por fase, en tonos teal y navy. Lleva a *Grupos*.
- **Más tiempo en su etapa**: los 5 expedientes que llevan más tiempo en su etapa actual, con la nota "Solo informativo: no hay plazos en el proceso" (D1). Lleva al expediente.
- **Actividad reciente**: las últimas 10 notificaciones de administración; las no leídas llevan un punto.
- **Sistema** (solo super admin): las últimas 10 acciones de la auditoría y accesos a *Auditoría* y *Landing page*.

**D1** quedó así: la antigüedad se muestra como dato gris, sin colores de alerta. Si el cliente prefiere no verla, se quitan `masAntigua` y la tarjeta *Más tiempo en su etapa*.

**D3**, las métricas que salieron del Inicio, sigue pendiente. Ya estaban en Reportes, salvo "Evaluadores activos" y "Cotizaciones nuevas" (esta última ahora está en la bandeja).

**Fase 6 (limpieza)**: `dashboard.ts` todavía carga `loadAdminOverview()`, `adminSummary` y `adminQuotes`, y tiene señales del Inicio viejo que ya nadie muestra. También quedan los estilos `adm-*`, `stats-row` y `dash-welcome`.

## 12. Fase 6 hecha: limpieza

- **`dashboard.ts`**: se quitaron:
  - `loadAdminOverview()` con `adminSummary`, `adminQuotes`, `adminQuotesNuevas`, `adminEvalDocsPendientes` y `evaluadoresActivos`. Pedía `/reports/summary` y `/quote-requests` en cada entrada al panel solo para el Inicio viejo.
  - El aviso de documentos del evaluador (`loadEvaluatorDocsAlert` y sus dos señales) y su llamada desde *Mi perfil → Documentos*.
  - `admins`, que no se usaba.
  - Los imports de `ReportsService` y `EvaluatorDocumentsService`.
- **Lista de usuarios**: `loadUsers()` al iniciar ahora corre solo para el admin y el super admin. Antes la pedían también el candidato y el evaluador, que no la usan y a quienes el servidor se la niega.
- **Estilos**: se quitaron unas 280 líneas de `dashboard.css` y `dashboard.03-responsive.css`: `dash-welcome`, `role-text`, `stats-row` y `stat-*`, `adm-legacy-stats-hidden`, `adm-home-*`, `adm-kpi-*`, `adm-todo-*`, `has-alert` y `adm-shortcut*`. Antes se revisó que ninguna plantilla las usara. Se conservan `adm-hero`, `adm-eyebrow`, `adm-btn-*` y `doc-warning`, que sí usan otras pantallas.

Resultado: el Inicio de los cuatro roles vive en `src/app/dashboard/inicio/` y se carga con una sola llamada, `GET /api/inicio`.

**Pendiente de decidir:**
- **D3**: ¿agregar "Evaluadores activos" a Reportes?
- **D4**: ¿botón para enviar un recordatorio al candidato, como una fase 7 opcional?
- **D1**: confirmar con el cliente que la antigüedad informativa está bien.
