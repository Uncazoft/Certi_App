# Design system de CertiApp

Fase 1: los fundamentos. Ya tienen la paleta actual de la app, la escala tipográfica, el espaciado, el foco visible y el movimiento reducido. Ningún color en pantalla cambió: cada HEX se sustituyó por una variable con el mismo valor.

## 1. Auditoría (estado de partida)

**Identidad.** Plataforma de certificación de competencias laborales (CONOCER, ECE065-11) para candidatos, evaluadores y administradores. Debe transmitir formalidad institucional, confianza y claridad en procesos largos con muchos formularios.

**Paleta actual.**
- **Marca:** marino `#0d2137`, `#071525` y `#132d47`, con turquesa `#0d9488` y `#2dd4bf`.
- **Neutros:** gris pizarra, de `#f8fafc` a `#0f172a`.
- **Estados:** rojo, verde y ámbar.

**Medición del frontend** (32 hojas de estilo, 7 934 líneas):

| Aspecto | Encontrado | Problema |
|---|---|---|
| Colores | 122 HEX distintos, 1 995 usos dispersos | Un cambio de color exigía tocar decenas de archivos |
| Tamaños de letra | 75 valores distintos (0.85rem, 0.8rem, 0.78rem, 0.82rem…) | Escala sin jerarquía; tamaños casi iguales que compiten |
| Radios | 12 valores (6 a 20 px, más 999 px y 50 %) | Esquinas distintas para el mismo tipo de elemento |
| Sombras | 80 definiciones distintas | Elevación inconsistente |
| Botones | 54 clases de botón (`btn-*`, `pw-btn`, `ga-btn`, `udm-btn`…) | El mismo propósito con estilos distintos por pantalla |
| Foco | 27 reglas `outline: none`, ningún `:focus-visible` global | Navegar con teclado no siempre muestra dónde estás |
| Movimiento | Ninguna regla `prefers-reduced-motion` | Animaciones aunque el sistema pida reducirlas |

## 2. Qué se hizo en esta fase

1. **Tokens en `src/styles.css`.** Hay dos niveles:
   - **Primitivos:** `--teal-600`, `--slate-200`, `--navy-900`… con los valores actuales.
   - **Semánticos:** `--color-primary`, `--color-text-muted`, `--color-danger-bg`…
2. **Sustitución:** 1 449 declaraciones pasaron de HEX a `var(--…)` con el mismo valor. Quedan 328 HEX sin token: blanco, colores de categoría, degradados del asistente antiguo y matices sueltos.
3. **Foco visible** en enlaces, botones y campos con teclado. Va con `:where()`, de especificidad cero, así que no pisa los estilos de cada pantalla.
4. **Movimiento reducido:** las animaciones y transiciones se desactivan si el sistema operativo lo pide.

## 3. Reglas de uso

**Color**
- La acción principal de cada vista usa `--color-primary`, y solo una por vista. Las secundarias van con borde o en gris.
- El marino (`--color-brand`) es para estructura: barras, panel lateral y encabezados de alto nivel. No es para botones de formulario.
- El turquesa claro (`--color-accent`) solo va sobre fondos marinos; sobre blanco no tiene contraste.
- Los estados usan el texto oscuro sobre su fondo tenue (`--color-danger` sobre `--color-danger-bg`). Nunca indicar algo solo con color: acompañar con texto o icono.
- Código nuevo: usar los tokens semánticos, nunca HEX.

**Tipografía:** `--fs-display`, `--fs-h1` a `--fs-h4`, `--fs-body-lg`, `--fs-body`, `--fs-body-sm`, `--fs-label` y `--fs-caption` (prefijo `--fs-` para no chocar con los colores `--text-*` que ya existían). Un tamaño nuevo solo se agrega a la escala si ninguno existente sirve.

**Espaciado y forma**
- Espaciado de `--space-1` (4 px) a `--space-10` (40 px).
- Radios: `--radius-sm` para controles, `--radius-card` para tarjetas y `--radius-pill` para chips.
- Sombras: `--shadow-sm`, `--shadow-md` y `--shadow-lg`.

**Accesibilidad**
- Objetivo WCAG 2.2 AA: texto de 4.5:1, componentes de 3:1 y áreas táctiles de 44 px (`--touch-target`).
- No quitar el foco (`outline: none`) sin dar uno alternativo.

## 4. Siguientes fases (requieren validación visual por pantalla)

Estas fases sí cambian cómo se ve la app, así que van una por una y con revisión:

1. ~~**Botones**~~ hecho en la fase 2 (ver abajo).
2. ~~**Campos de formulario**~~ hecho en la fase 3 (ver abajo).
3. ~~**Escala tipográfica**~~ hecho en la fase 4 (ver abajo).
4. ~~**Radios y sombras**~~ hecho en la fase 5 (ver abajo).
5. ~~**Estados vacíos, de carga y errores**~~ hecho en la fase 6 (ver abajo).
6. ~~**Tablas y listados**~~ hecho en la fase 7 (ver abajo).
7. **Pantallas grandes:** el panel ya se dividió en la fase 8 (ver abajo). Falta el expediente (`process-workspace`) y la pestaña Mi perfil.

## 5. Fase 2: botones

**Una sola familia, `.ui-btn`,** en `src/styles.css`:
- **Variantes:** `--primary`, `--secondary`, `--ghost`, `--danger`, `--danger-soft` y `--warning`.
- **Tamaños:** `md`, que es el de por defecto (40 px), y `--sm` (32 px). En pantallas táctiles suben a 44 y 36 px.
- **Estados:** hover, active, `:focus-visible`, disabled y `.is-loading`, que muestra un indicador de carga.

**Uso**
```html
<button class="ui-btn ui-btn--primary">Guardar</button>
<button class="ui-btn ui-btn--secondary ui-btn--sm">Cancelar</button>
```
- Una sola acción `--primary` por vista; las demás van en `--secondary` o `--ghost`.
- `--danger` es para eliminar sin vuelta atrás. `--danger-soft` es para acciones de riesgo menor dentro de un listado.

**Migración.** Se migraron 168 botones del panel, el expediente, los diálogos y la administración. La clase antigua (`pw-btn`, `btn-small`, `sa-btn`…) se conserva solo para la maquetación, sin estilos visuales. Cambios que se notan:
- **Botón principal más oscuro:** pasa de `#0d9488` a `#0f766e`. El texto blanco sobre el anterior daba 3.7:1, y el degradado de `pw-btn primary` bajaba a 2:1. El nuevo da 5.5:1.
- **Botones fuera de la paleta:** el morado (`#667eea`), el azul de descarga (`#2563eb`) y el cian de asistencia se cambiaron al botón principal de la marca.
- **Botón secundario:** blanco con borde, en lugar de gris relleno.

**Sin migrar todavía**
- **Página pública y registro:** botones sobre fondo marino, con otro contraste.
- **Inicio de sesión.**
- **Asistente de inscripción antiguo.**
- **Botones de icono:** ojo de contraseña, cerrar, menú.

## 6. Fase 3: campos de formulario

**Reglas globales en `src/styles.css`**
- **Borde:** `--color-border-input` (`#8592a6`) da 3.2:1 sobre blanco. Antes los bordes eran `#e2e8f0` o `#cbd5e1`, de 1.2:1 a 1.5:1, por debajo de los 3:1 que pide WCAG 1.4.11 para identificar un campo.
- **Foco:** borde turquesa y anillo `--focus-ring`, igual en toda la app. Los campos sin foco propio usan una regla de respaldo de especificidad cero.
- **Error:** el campo se pinta en rojo cuando Angular lo marca inválido al salir de él (`ng-invalid.ng-touched`) o con `aria-invalid="true"`. El mensaje de texto sigue siendo obligatorio.
- **Deshabilitado:** fondo gris claro y texto atenuado.
- **Texto de ejemplo** (placeholder): `--slate-500`, de 4.8:1. El anterior daba 2.6:1.
- **Esquinas:** de 7 a 12 px pasan a `--radius-sm` (8 px).

**Alcance**
- Campos de 12 hojas de estilo del panel, el expediente, las fichas, Estándares, Grupos, Reportes y el editor del inicio.
- En los selectores de estado de Solicitudes de Ficha, el borde toma el color del texto del estado.
- Quedan fuera el inicio público, el inicio de sesión y el registro, porque van sobre fondo marino.
- Medí los campos visibles en 6 pestañas del administrador: ninguno queda por debajo de 3:1.

## 7. Fase 4: escala tipográfica

Cada `font-size` fijo se llevó al token más cercano de la escala, en 700 declaraciones. Los tamaños distintos pasaron de 66 a 24. Los que quedan son tamaños grandes de la página pública y tamaños fluidos con `clamp()`, que se respetaron.

| Token | Tamaño | Absorbe |
|---|---|---|
| `--fs-caption` | 0.75rem · 12 px | 0.6 a 0.77rem. Nada baja de 12 px |
| `--fs-label` | 0.8rem · 12.8 px | 0.78 a 0.82rem |
| `--fs-body-sm` | 0.85rem · 13.6 px | 0.83 a 0.875rem |
| `--fs-body` | 0.9rem · 14.4 px | 0.88 a 0.95rem |
| `--fs-body-lg` | 1rem · 16 px | 0.98 a 1.06rem |
| `--fs-h3` | 1.125rem · 18 px | 1.07 a 1.2rem |
| `--fs-h2` | 1.375rem · 22 px | 1.25 a 1.5rem |
| `--fs-h1` | 1.75rem · 28 px | 1.6 a 1.9rem |

Los tokens usan el prefijo `--fs-` porque `--text-body` ya existía como color. Así se nombraron en la fase 1 y se corrigió aquí. Ningún estilo usaba `var(--text-body)`, así que el choque no llegó a afectar ninguna pantalla.

**Comprobado** en el inicio y en cinco pestañas y el expediente del administrador:
- El texto más pequeño mide 12 px.
- No hay desbordes horizontales ni textos cortados.
- Cada pantalla usa entre 6 y 8 tamaños.

## 8. Fase 5: esquinas y sombras

**Esquinas.** 336 declaraciones van a la escala:

| Token | Valor | Absorbe |
|---|---|---|
| `--radius-xs` | 6 px | 6 y 7 px |
| `--radius-sm` | 8 px | 8 y 9 px |
| `--radius-md` | 10 px | 10 y 11 px |
| `--radius-card` | 12 px | 12 a 14 px |
| `--radius-panel` | 16 px | 16 px |
| `--radius-lg` | 20 px | 18 y 20 px |
| `--radius-pill` | 999 px | 100 a 9999 px |

Se respetan los círculos (`50 %`), los radios de 2 a 4 px y los que difieren por esquina.

**Sombras.** 57 sombras de elevación van a tres niveles, según su desenfoque:
- `--shadow-sm` (hasta 4 px): controles y filas.
- `--shadow-md` (hasta 24 px): tarjetas.
- `--shadow-lg` (más de 24 px): modales y menús.

Las sombras distintas pasaron de 70 a 30. Las que quedan son a propósito: anillos de foco, sombras interiores y brillos de color.

**Corrección de paso.** En pantallas angostas, el panel dejaba un hueco sobre el contenido cuando había poco que mostrar: la cuadrícula repartía el alto sobrante entre la barra superior y el contenido. Ya pasaba en `main`. Ahora la barra ocupa solo su alto.

## 9. Fase 6: estados de carga, vacío y error

**Componente `<app-estado>`** (`src/app/shared/estado/`). Tiene tres tipos:
- `cargando`: un esqueleto animado. Los lectores de pantalla lo anuncian con `role="status"`.
- `error`: el título, el motivo y un botón **Reintentar**. Se anuncia con `role="alert"`.
- `vacio`: un título, un mensaje y el contenido que se le pase, como un botón de acción.

Los estilos son globales (`.ui-state`, `.ui-skeleton`, `.sr-only`) y usan los tokens de las fases anteriores. El esqueleto respeta el movimiento reducido.

**Un error ya no parece una lista vacía.** Antes, si fallaba la carga, estos servicios devolvían `[]` y la pantalla decía "no hay datos". Ahora lanzan el error y la pantalla lo muestra:
- `CertificationProcessService.listMine()` y `listAll()`
- `StagesService.listDictamenPendientes()`

Pantallas que ya lo usan: Grupos (admin), Mis Grupos (candidato), Mis candidatos (evaluador) y Ratificación de juicios.

**Sin conexión.** Si el servidor no responde (estado HTTP 0), `apiErrorMessage` devuelve "No hay conexión con el servidor. Revisa tu conexión e intenta de nuevo." en lugar de "Failed to fetch".

**Verificado** con un API de prueba local: con datos, los listados se ven igual que antes; con el API apagado sale la tarjeta de error; al volver el API, Reintentar carga la lista.

**Pendiente:** las demás pantallas siguen con su "Cargando…" en texto. Se pasan a `<app-estado>` cuando se toquen.

## 10. Fase 7: tablas

**Una sola familia, `.ui-table`** (en `src/styles.css`). Antes había cinco estilos de tabla distintos (`data-table`, `est-table`, `est-reactivos-table`, `fa-table` y `rp-table`), cada uno con su propio relleno y color de cabecera. Ahora hay uno solo, que se usa en las 9 tablas:
- Usuarios, Certificados y Auditoría
- Estándares y Reactivos
- Solicitudes de ficha
- Los tres listados de Reportes

```html
<div class="ui-table-wrap">
  <table class="ui-table ui-table--stack">
    <thead><tr><th scope="col">Nombre</th><th scope="col" class="ui-num">Activos</th></tr></thead>
    <tbody><tr><td data-label="Nombre">…</td><td data-label="Activos" class="ui-num">…</td></tr></tbody>
  </table>
</div>
```

| Clase | Uso |
|---|---|
| `ui-table--stack` | En pantallas de 640 px o menos, cada fila es una tarjeta. La etiqueta de cada celda sale de su `data-label`. |
| `ui-table--compact` | Menos relleno, para tablas dentro de un detalle. |
| `ui-table--clickable` | La fila entera abre algo. Dentro va un `ui-row-link` para que se pueda abrir con el teclado. |
| `ui-num` | Cifras alineadas a la derecha y con dígitos del mismo ancho. |
| `ui-table-empty` | La fila de "no hay datos". |
| `ui-mono`, `ui-nowrap` | Folios en tipografía monoespaciada; fechas que no deben partirse en dos líneas. |

**Móvil.** En escritorio, una tabla ancha se desplaza dentro de su caja, nunca la página entera. En móvil pasa a tarjetas. Se probó a 375 px: ninguna pantalla se desplaza a lo ancho.

**Accesibilidad**
- Las cabeceras llevan `scope="col"`. La columna de acciones sin título tiene un nombre oculto para los lectores de pantalla.
- Los botones que solo tienen un icono llevan `aria-label`.
- En Estándares, el nombre es un botón, así que la fila también se abre con Enter.
- Subió el contraste de los textos que estaban en slate-400 (2.6:1): cabeceras y correos de la tabla de fichas, el detalle de auditoría y las filas vacías. Ahora usan slate-500 o slate-600 (4.8:1 o más). El código de estándar pasó de teal-600 a teal-700.

**Límite conocido.** En la vista de tarjetas, algunos navegadores (Safari) dejan de anunciar la tabla como tabla. Cada celda conserva su etiqueta visible, que es lo que lee el usuario.

## 11. Fase 8: el panel en piezas

**Dos pestañas pasan a ser componentes propios.** Cada una carga sus datos al abrirse y usa los estados de la fase 6:
- `dashboard/certificados-admin/`: Certificados emitidos, con la revocación.
- `dashboard/auditoria/`: Bitácora de auditoría.

El panel ya no descarga los certificados y la bitácora al iniciar sesión. Las listas se piden al abrir su pestaña y salen siempre actualizadas. `CertificatesService.list()` y `AuditLogsService.list()` avisan cuando fallan, en vez de devolver una lista vacía. Si una revocación falla, ahora se dice; antes no se mostraba nada.

**Insignia `.ui-badge`** (en `src/styles.css`). Sustituye a `.status-chip` y tiene cuatro variantes:
- `--success`
- `--warning`
- `--danger`
- `--neutral`

Todas pasan de 7:1 de contraste; antes había chips de 3:1. Ya la usan:
- Los estados de usuarios, certificados y certificaciones.
- El rol en la tabla de usuarios. Antes se veía sin estilo, porque sus clases `badge-*` nunca tuvieron CSS.
- La acción en Auditoría.

Los chips de documentos subieron a teal-700 y slate-600, y la etiqueta "Tú/Protegido" a slate-500.

**`dashboard.css` (1 400 líneas) se dividió en cinco archivos**, que se cargan en este orden desde `styleUrls`:

| Archivo | Contenido |
|---|---|
| `dashboard.css` | Estructura: barra superior, menú lateral, tarjetas de inicio y encabezados. |
| `estilos/dashboard.01-perfil.css` | Mi perfil: portada, foto, tarjetas y paneles. |
| `estilos/dashboard.02-vistas.css` | Cursos, documentos, certificados del candidato, usuarios y sus modales. |
| `estilos/dashboard.03-responsive.css` | Reglas para tableta y móvil. |
| `estilos/dashboard.04-avisos-y-modales.css` | Aviso de ficha, vista previa del PDF, cambio de contraseña y ficha completada. |

Se comprobó que los cinco archivos, unidos, son idénticos byte a byte al archivo original. **El orden importa:** las reglas responsive deben ir después de las que corrigen.

**Verificado** con un API de prueba local, entrando como administrador, super admin y candidato: Usuarios, Certificados, Auditoría y Mi perfil, en escritorio y en móvil.

**Pendiente**
- Separar la pestaña Mi perfil en su propio componente. Comparte cámara, foto y documentos con el panel, así que conviene hacerlo aparte.
- Dividir el expediente (`process-workspace`, 1 167 líneas de plantilla) en un componente por etapa.
- Pasar a `.ui-badge` los demás chips locales: `pw-chip`, `est-chip`, `db-chip`, `att-chip`, `fa-chip` y `role-chip`.

## 12. Fase 9: el expediente por etapas

**El patrón.** Cada etapa puede vivir en su propio componente dentro de `shared/process-workspace/etapas/`. La etapa no recibe entradas: inyecta `WorkspaceContext` (`workspace-context.ts`), que el expediente provee con `useExisting`. Por ese contexto la etapa lee el proceso, los permisos, `busy`, `feedback` y los datos que ya cargó el expediente, y llama a `run()` para ejecutar una acción, mostrar el aviso y recargar.

**El expediente sigue cargando los datos.** La carga por etapa (`loadPanel`) se queda donde estaba porque varias etapas comparten datos: el dictamen, el trámite y la encuesta. A la etapa se mueven su plantilla, sus campos y sus acciones.

**Etapas ya separadas**
- `etapa-ratificacion`: ratificar, no ratificar y reponer el proceso con otro evaluador.
- `etapa-tramite`: preferencias de entrega, aprobar o rechazar, avanzar los pasos y registrar el folio. Sus campos toman lo guardado cada vez que el expediente recarga el trámite.

El expediente bajó unas 220 líneas entre plantilla y lógica.

**`pw-comun.css`.** Tiene los estilos que comparten el expediente y sus etapas:
- `pw-field`, `pw-grid2`, `pw-muted`, `pw-ok`, `pw-actions`, `pw-subtitle` y `pw-readiness-warning`.
- El expediente lo carga antes que su propia hoja, así que sus reglas pueden afinarlas.
- De paso, `pw-muted` subió de slate-400 (2.6:1) a slate-500.
- `pw-grid2` ya pasa a una columna en móvil.

**Verificado** con un API de prueba local y dos expedientes de prueba, uno en Ratificación y otro en Trámite. Se probó:
- La validación de las notas al no ratificar.
- Iniciar el trámite.
- Guardar las preferencias de entrega.
- Avanzar hasta "Certificado expedido" con su folio.

En el API de prueba no se pudieron probar "Aprobar" ni "Rechazar" sobre un trámite recién creado, porque la base en memoria genera ids que no son UUID. La llamada que envía la pantalla es la correcta.

**Siguiente:** separar del mismo modo las demás etapas. Conviene ir de la más aislada a la más acoplada:
1. ~~Derechos~~ y ~~Carta~~ hecho en la fase 10.
2. ~~Resultados y encuesta~~ hecho en la fase 11.
3. Plan
4. Diagnóstico
5. Juicio
6. Evidencias

## 13. Fase 10: Derechos, Carta y firma en papel

**Dos etapas más en `etapas/`**, con el patrón de la fase 9:
- `etapa-derechos`: lectura y aceptación de derechos y obligaciones. La casilla de aceptación ahora vive en la etapa.
- `etapa-carta`: Carta de solicitud de interés, con la firma del candidato.

El contexto suma lo que estas etapas leen: `canActEvaluador`, `rights`, `diagnostic`, `diagFecha` y `commitment`.

**`<app-firma-papel documento="…">`.** El formulario para registrar un formato firmado en papel era un `ng-template` del expediente. Ahora es un componente y lo usan cuatro etapas: Derechos, Diagnóstico, Carta y Plan. Su campo de archivo tiene nombre accesible ("Escaneo del documento firmado"); antes no tenía ninguno.

**Estilos**
- La hoja tipo carta (`pw-letter`) y la fila de carga (`pw-upload`) pasan a `pw-comun.css`.
- Lo propio de cada etapa va en su hoja.
- El enlace al documento oficial de derechos subió de teal-600 (3.7:1) a teal-700, que cumple AA.

El expediente bajó otras 110 líneas.

**Verificado** con el API de prueba local:
- Como administrador:
  - En un expediente nuevo, Derechos dice "Pendiente" y muestra la firma en papel.
  - Sin archivo, la firma en papel pide el escaneo.
  - Con archivo, el escaneo se sube y se envía el registro. El API de prueba lo rechaza porque sus ids no son UUID.
- Como candidato:
  - El botón se habilita solo con la casilla marcada.
  - La aceptación queda registrada con su fecha.
  - Una carta ya firmada muestra "Firmada" y su PDF.

## 14. Fase 11: Resultados y encuestas

**Dos etapas más en `etapas/`**
- `etapa-resultados`: el evaluador presenta la cédula. El candidato ve su juicio, manifiesta si está conforme y responde la encuesta de satisfacción.
- `etapa-encuesta`: la encuesta del proceso de certificación. Incluye su corrección, que autoriza la administración, y el cierre del expediente sin encuesta. Recibe la etapa como entrada (`[stage]`) porque depende de su estado.

**`<app-encuesta-form>`.** Las preguntas, la escala de 4 opciones, la fecha y la firma eran un `ng-template` del expediente. Ahora son un componente que usan las dos etapas. Con esto el expediente ya no tiene ningún `ng-template`.

Las respuestas siguen en el expediente, porque es el que las prepara al cargar la etapa y las rellena cuando hay una corrección. La validación (`surveyReady()`) también se queda ahí, para que ambas etapas exijan lo mismo.

**Accesibilidad.** Los botones Sí/No de conformidad ahora:
- Anuncian si están marcados (`aria-pressed`).
- Están agrupados bajo la pregunta que responden.

**Estilos**
- Pasan a `pw-comun.css`, porque también los usan Plan y Juicio: `pw-meta-label`, `pw-list`, `pw-yn`, `pw-cedula` y `pw-agree`.
- Los estilos de la encuesta van con su componente.

**Contraste**
- Las etiquetas de datos (`pw-meta-label`) pasan de slate-400 (2.6:1) a slate-500.
- Los botones Sí/No marcados pasan de green-500/red-500 con texto blanco (2.5:1 y 3.8:1) a green-700/red-700, que cumplen AA.

**Tamaño.** El expediente queda en 891 líneas de plantilla y 1 287 de lógica; empezó con 1 167 y 1 462.

**Probado en la fase 12** con el API de prueba local:
- Presentar resultados.
- La conformidad Sí/No del candidato y su encuesta de satisfacción.
- La encuesta del proceso: responderla, permitir su corrección y corregirla. Las respuestas anteriores aparecen precargadas.

Solo quedó sin probar "Cerrar expediente sin encuesta".

## 15. Fase 12: Emisión de juicio

**`etapa-juicio`** reúne la etapa 6 completa:
- La vista previa de la cédula y los pendientes para emitir COMPETENTE.
- La pre-calificación y la corrección de reactivos con motivo.
- El juicio definitivo firmado.

Sus campos viven en la etapa: juicio, mejores prácticas, recomendaciones, incidencias, firma y corrección. La etapa los ajusta cuando el expediente recarga, igual que antes:
- El juicio toma el que sugiere el instrumento.
- Una pre-calificación nueva cierra la corrección abierta.

El contexto suma `isAssignedEvaluador`, `judgment`, `cedulaPreview`, `readiness` y `precal`. Los estilos propios (`pw-precal`, `pw-corr-*`, `pw-suggest` y `pw-cedula-mini`) van en la hoja de la etapa.

**Tamaño.** El expediente queda en 755 líneas de plantilla y 1 240 de lógica.

**Verificado** con el API de prueba local, como evaluador:
- La pre-calificación se emite.
- Se abren los reactivos para corregir, y sin motivo pide uno.
- Sin firma, pide firmar.
- La solicitud del juicio definitivo sale con la firma y el juicio elegido.
- En un expediente con juicio ya emitido se ven el resultado y sus PDF.

El backend rechazó la corrección y el juicio definitivo, porque el expediente de prueba no tiene instrumento completo. Son reglas del backend, no fallos de la pantalla.

**Por qué no se separaron Plan, Diagnóstico ni Evidencias.** Comparten estado entre sí y con el expediente:
- Los productos requeridos.
- Las guías del estándar.
- Las actividades del instrumento.
- La protección contra salir con reactivos sin guardar (`confirmarSalida`).

Separarlas exige mover antes ese estado a un servicio del expediente. Conviene hacerlo como un paso propio y probarlo con datos reales.

**Detalle encontrado (anterior a estas fases).** El segundo paso de `ConfirmDialogService` dice "Sí, eliminar" cuando quien lo llama no pasa `confirmText`. Por eso, al permitir la corrección de una encuesta o al ratificar, aparece "Sí, eliminar" aunque no se borre nada.
