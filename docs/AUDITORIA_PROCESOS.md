# Auditoría de procesos: documentos del cliente contra CertiApp

Corte: 30 de octubre de 2026, rama `feat/proceso-conocer-formatos`.

**Fuentes revisadas:** App CONOCER (9 láminas), IEC EC1268 (20 páginas), Plan de Evaluación, Cédula, Carta de interés, Carta de diagnóstico, Ficha de Registro, Evaluación Diagnóstica, Encuestas 1 y 2, IEC EC1610 (Excel).

**Cómo se verificó:** `conocer_serve/src/certification-process/process-flow.spec.ts` recorre el expediente con los servicios reales y una base en memoria (`conocer_serve/test/fake-supabase.ts`). Nada de esto se ha ejecutado contra Supabase, así que todo lo que depende del esquema real queda **sin verificar** hasta correr las migraciones y probar.

## Antes de probar

1. Correr `conocer_serve/supabase_formatos_conocer.sql`.
2. Correr `conocer_serve/supabase_documentos_evaluador_encuestas.sql`.
3. Correr `conocer_serve/supabase_comentarios_cliente.sql`.
   Y `conocer_serve/supabase_ubicaciones.sql` para el respaldo del autollenado por código postal.
4. Instalar dependencias en `conocer_serve` (se agregó `pdf2json`) y reiniciar el backend: los módulos nuevos no existen en una instancia ya iniciada.

## Matriz de correspondencia

Estado: **Implementado** = código con prueba automatizada o build. **Sin abrir** = compila, pero la pantalla no se ha usado con datos. **Parcial** e **Inexistente** como indican.

| Elemento | Origen | Estado | Nota |
|---|---|---|---|
| Registro general: nombre, CURP, teléfono, correo, domicilio, estudios | App CONOCER 1 | Implementado | En la Ficha de Registro |
| Folio interno del candidato | App CONOCER 1 | Sin abrir | Se genera con la primera ficha |
| Sector productivo | App CONOCER 1 | Sin abrir | Campo libre: no hay catálogo en los documentos |
| Documentos: INE, CURP, foto, CV opcional | App CONOCER 1 | Sin abrir | Con observaciones al rechazar |
| Foto: celular o galería, cumple / no cumple, observaciones | App CONOCER 1 | Sin abrir | |
| Validar la foto o quitar el fondo automáticamente | App CONOCER 1 | Inexistente | La revisión es humana |
| Registro de evaluadores y sus indicadores | App CONOCER 2 | Sin abrir | Pestaña Evaluadores en Reportes |
| Documentos del evaluador | App CONOCER 2 | Implementado | Permisos con prueba; pantallas sin abrir |
| Derechos, diagnóstico y carta en orden | Formatos, IEC | Implementado | El orden ya se exige en el servidor |
| Plan con fechas y "Estoy de acuerdo" | Plan | Implementado | |
| Instrumento solo con plan acordado | IEC, instrucción 2 | Implementado | |
| Todos los reactivos evaluados; emergentes | IEC, instrucciones 1 y 12 | Implementado | |
| Juicio por regla del IEC | IEC, sección VI | Implementado | El evaluador ya no puede contradecir la regla |
| Cuantificación y juicio en el PDF del instrumento | IEC, secciones V y VI | Implementado | |
| Cédula, resultados y conformidad | Cédula | Implementado | |
| Ratificación del juicio y reposición | Plan, Cédula | Implementado | La hacen los administradores, sin rol propio |
| Trámite manual y entrega del certificado | Plan, App CONOCER | Implementado | Sin plazos, por decisión del cliente |
| Encuestas 1 y 2 con fecha y firma; corrección de la 2 | Encuestas | Implementado | |
| Formatos en PDF | App CONOCER 4 | Implementado | |
| Formatos en Word | App CONOCER 4 | Inexistente | Ver decisiones |
| Firma en la app o escaneo firmado | App CONOCER 4 | Parcial | Escaneo para derechos, carta y plan; la conformidad y las encuestas siguen solo en la app |
| Constancia de participación | App CONOCER 4 | Implementado | La redacción es propia: validar con la ECE |
| Evidencias documentales y fotos del proceso | App CONOCER 4 | Sin abrir | |
| Indicadores del seguimiento administrativo | App CONOCER 5 | Implementado | Cálculo con prueba; pantalla sin abrir |
| Respaldo de evidencias y procesos | App CONOCER 5 | Parcial | JSON por expediente con enlaces de 30 minutos; no copia los archivos |
| Informe gráfico e informes generales | App CONOCER 5 | Sin abrir | Galería de fotos y CSV |
| Contacto y estándares públicos | App CONOCER 6 | Implementado | Ya existían |
| Solicitud de cotización | App CONOCER 6 | Implementado | Servicio con prueba; formulario probado en navegador sin guardar |
| Ficha sin usuario y contraseña | Revisión inicial | Inexistente | Decisión del cliente: cuando exista el servicio de correo |

## Defectos corregidos

| Prioridad | Defecto | Consecuencia |
|---|---|---|
| P0 | Repetir una acción sobrescribía los datos y después fallaba | Se podía revocar una carta firmada, reemitir un juicio, borrar la conformidad o reabrir un plan acordado |
| P0 | El instrumento se podía cambiar tras cerrar la evaluación o emitir el juicio | La cédula dejaba de coincidir con lo evaluado |
| P0 | Cualquier evaluador accedía a los documentos de todos los candidatos | Exposición de datos personales |
| P1 | Sin control del orden de etapas | Plan sin carta, instrumento sin plan, juicio sin cerrar evidencias |
| P1 | Un administrador podía aprobar el plan en lugar del candidato | Acuerdo sin el candidato |
| P1 | Juicio distinto al resultado de la regla del IEC | Decisión contraria al instrumento |
| P1 | Expedientes cancelados o cerrados seguían aceptando cambios | Información incompatible con su estado |
| P1 | Trámite rechazado sin forma de reiniciarse | Callejón sin salida |
| P1 | Quien pidió curso-taller no podía volver al proceso | Callejón sin salida |
| P1 | Si fallaba la constancia, el trámite quedaba "entregado" sin ella | Estado inconsistente, sin reintento |
| P1 | Un producto rechazado contaba como entregado | Se podía cerrar sin el producto |
| P1 | Proceso creado sin etapas si fallaba ese paso | Expediente inoperable |
| P2 | Plan reprogramado sin historial | Sin trazabilidad |
| P2 | Quien sigue en el proceso no recibía aviso | Etapas detenidas sin que nadie lo note |
| P2 | Tipos de evidencia y producto sin validar | Datos inválidos |
| P2 | Duplicados posibles por acciones simultáneas | La migración agrega índices únicos si no hay duplicados previos |

## Comentarios del cliente implementados

| Comentario | Cómo quedó | Validar |
|---|---|---|
| Derechos y obligaciones | Texto formal redactado a partir del tríptico de CONOCER, casilla obligatoria y versión aceptada guardada (`derechos.ts`) | La ECE debe validar el texto. Incluye los 90 días naturales del tríptico |
| Diagnóstico firmado | El servidor exige las dos firmas en diagnósticos nuevos. En presencial el candidato firma en la app o se registra el escaneo firmado | Los diagnósticos ya cerrados no cambian |
| Guardado por reactivo | Cada calificación se guarda al hacerla; observaciones al dejar de escribir; estado por reactivo, reintento y aviso al salir | |
| Documentos para el evaluador | Sección de solo lectura con documentos y ficha, para el evaluador del expediente; cada apertura queda en auditoría | Las encuestas quedan fuera porque opinan sobre el evaluador |
| Cotización | Acceso en el menú y el hero; personas, institución y estándar del catálogo obligatorios, con "Aún no lo sé" | Se elige un solo estándar |
| Pre-calificación | Tras cerrar la recopilación, el evaluador la emite (copia de lo evaluado); corrige reactivos con motivo e historial; sin ella no hay juicio definitivo. El candidato no la ve | Regla propuesta: ningún documento define dos calificaciones |
| Baterías | Preguntas por reactivo de cuestionario o situación emergente. El administrador las extrae de PDF o Word, las revisa y las guarda. El evaluador captura respuestas y ve aciertos, pero sigue marcando Sí o No. El expediente conserva su copia | Sin umbral de aciertos, porque el IEC no lo fija. Solo se probó con el IEC del EC1268; hace falta otro IEC real, y un Word real |

## Decisiones pendientes del cliente

1. **Juicio todavía no competente:** ¿cómo se vuelve a evaluar a la persona? Hoy el expediente termina y su ficha del mismo estándar no permite una nueva. No se implementó porque ningún documento lo define.
2. **Encuesta 2, pregunta 5:** menciona un "compromiso de tiempo", pero se definió que no hay plazos.
3. **Encuesta 2, corrección:** se implementó autorizada por el administrador; la respuesta original quedó cortada.
4. **Formatos en Word:** ¿hacen falta, o bastan los PDF?
5. **Clave de la ECE:** el Plan dice `EC065-11` y la app usa `ECE065-11`.
6. **Administrador actuando por el candidato:** hoy puede aceptar derechos, firmar y responder en su lugar, y queda registrado quién lo hizo. ¿Se permite o se restringe?
7. **Constancia de participación:** validar la redacción.

## Sin verificar

- Esquema real de Supabase, migraciones y políticas de Storage.
- Pantallas nuevas con datos reales: Reportes, documentos, firma en papel, avisos para todos los roles.
- Recorrido completo con los cuatro roles en el navegador contra Supabase.
