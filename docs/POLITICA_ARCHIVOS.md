# Política de carga de archivos

Los límites viven en un solo lugar en cada lado:

- **Backend (es el que manda):** `conocer_serve/src/common/archivos/politica-archivos.ts`. Los controladores solo eligen la categoría con `@UseInterceptors(ArchivoInterceptor('documento'))`.
- **Frontend:** `src/app/core/utils/politica-archivos.ts`. Replica los mismos valores para dar el `accept` de cada campo, el texto de ayuda y el aviso antes de subir.

Si cambias un límite, cámbialo en los dos archivos.

## 1. Inventario

| Punto de carga | Quién | Endpoint | Destino | Antes | Ahora |
|---|---|---|---|---|---|
| Mis documentos (INE, CURP, comprobantes) | Candidato | `POST /documents/self` | bucket privado `documents`, URL firmada de 10 min | 10 MB, PDF/JPG/PNG/WEBP, MIME del navegador | `documento` |
| Documentos de un candidato (admin) | Admin | `POST /documents` | ídem | ídem | `documento` |
| Documentos del evaluador | Evaluador | `POST /evaluator-documents` | bucket privado, URL firmada | 10 MB | `documento` |
| Foto del diagnóstico presencial, productos, otras evidencias y firma en papel | Candidato, evaluador, admin | `POST /certification-process/:id/evidences` | bucket privado `evidences`, URL firmada | 20 MB, + MP4 | `evidencia` |
| Foto de perfil (archivo o cámara) | Todos | `POST /users/:id/avatar` | bucket `avatars`, **URL pública** | 5 MB, JPG/PNG/WEBP | `fotoPerfil` |
| IEC en PDF o Word (baterías de preguntas) | Admin | `POST /estandares/:id/baterias/analizar` | No se guarda; solo se lee | 20 MB, sin filtro en multer | `documentoIec` |
| Excel del IEC (instrumento) | Admin | Se lee en el navegador; viaja como JSON a `POST /estandares/:id/iec/import` | — | Sin límite | `excelIec` (solo frontend) |
| Firmas dibujadas (ficha, diagnóstico, carta, plan, juicio y encuestas) | Todos | JSON (PNG en base64) | Columnas JSON de la BD | Límite JSON por defecto de Express: 100 KB | `LIMITE_JSON` = 2 MB |

**Archivos generados por el sistema.** Los PDF de formatos, la ficha, la constancia y las encuestas se generan al pedirlos y no se guardan. Lo mismo pasa con el CSV de reportes. Ninguno pasa por esta política.

## 2. Demanda

No hay métricas históricas de pesos ni de volumen, así que los valores de abajo son **estimaciones técnicas**, no mediciones:
- Un PDF digital pesa entre decenas y cientos de KB.
- Un escaneo a 300 ppp pesa de 0.5 a 3 MB por página.
- Una foto de celular pesa de 2 a 6 MB.
- Un minuto de video en 720p pesa unos 20 MB.

**Memoria.** multer guarda cada archivo en memoria antes de enviarlo a Storage. El pico de RAM por carga es el tamaño máximo de su categoría:
- Con 10 subidas simultáneas de evidencias al límite, el pico sería de unos 200 MB más la sobrecarga de Node.
- Todas las cargas son de un archivo por petición; ahora `files: 1` lo hace cumplir.

## 3. Categorías y límites

Ninguna categoría comprime ni redimensiona: el original es el documento que se evalúa y se conserva tal cual.

| Categoría | Formatos | Máximo | Justificación |
|---|---|---|---|
| `documento` | PDF, JPG, PNG, WEBP | 10 MB | Un escaneo de 3 a 5 páginas, o una foto sin recomprimir. Se conservó el límite anterior por compatibilidad. |
| `evidencia` | PDF, JPG, PNG, WEBP, MP4 | 20 MB | Fotos de la evaluación y video corto. Es el mayor consumo de RAM del sistema. |
| `fotoPerfil` | JPG, PNG, WEBP | 5 MB | Una foto de celular. El rostro se valida en el navegador y la foto aparece en los formatos. |
| `documentoIec` | PDF, Word (.docx) | 20 MB | IEC completos con imágenes. Solo se lee el texto y no se guarda. |
| `excelIec` | Excel (.xlsx, .xlsm) | 10 MB | Lo lee el navegador. El tope protege su memoria; un instrumento real pesa mucho menos. |
| JSON | — | 2 MB | Una firma a 3x puede pasar de 100 KB y el diagnóstico lleva dos. La importación del IEC también va en JSON. |

## 4. Qué valida el backend (`ArchivoInterceptor`)

1. **Tamaño:** multer corta la recepción al pasar el máximo de la categoría (413).
2. **Cantidad:** un archivo por petición.
3. **Formato por lista blanca:** se rechaza por MIME antes de recibir el contenido.
4. **Extensión coherente con el MIME:** un `.exe` declarado como PDF se rechaza.
5. **Contenido real:** se revisa la firma de bytes de cada formato:
   - PDF: `%PDF-`
   - JPG: `FF D8 FF`
   - PNG: su firma de 8 bytes
   - WEBP: `RIFF…WEBP`
   - MP4: `ftyp`
   - DOCX: `PK`

   Un ejecutable renombrado no pasa.
6. **Archivo vacío:** se rechaza.
7. **Integridad:** se calcula el SHA-256 y se guarda en la bitácora de auditoría (`new_data.sha256`), junto con el nombre, el tipo y el tamaño. Se registra en documentos, documentos del evaluador, evidencias y foto de perfil.
8. **Mensajes en español:** todos los rechazos, incluidos los de multer, que llegaban en inglés ("File too large", "Too many files"), y el 413 de JSON, que se traduce en el frontend.

Lo que ya existía y se conserva:
- Nombres de almacenamiento seguros (`id/timestamp-nombre`, caracteres saneados).
- `upsert: false`, para no sobrescribir.
- URL firmadas de 10 minutos para documentos y evidencias.
- Limpieza del archivo si falla el registro en la BD.
- Autorización por rol y por expediente en cada servicio.

## 5. Frontend

Las nueve cargas usan la política:
- Mis documentos
- Foto de perfil
- Documentos del evaluador
- Foto del diagnóstico
- Productos
- Otras evidencias
- Firma en papel
- Excel del IEC
- IEC para baterías

Cada una:
- Recibe su `accept` de la política, así el selector solo muestra formatos válidos.
- Muestra junto al campo los formatos y el peso máximo, por ejemplo "PDF, JPG, PNG o WEBP · máximo 10 MB".
- Valida al elegir el archivo (vacío, formato y peso). Si no cumple, explica el motivo y limpia el campo sin subir nada.

## 6. Pruebas realizadas

Se probó con el API de prueba local, que ejecuta el código real del backend sobre una base en memoria:

| Caso | Resultado |
|---|---|
| PDF válido | 201 |
| Ejecutable renombrado a `.pdf` | 400 "El archivo no es un PDF válido o está dañado…" |
| PDF con extensión `.exe` | 400 "La extensión .exe no corresponde a un archivo PDF…" |
| `.txt` | 400 "Formato no permitido. Sube tu documento en PDF, JPG, PNG o WEBP." |
| Archivo vacío | 400 "El archivo está vacío…" |
| 11 MB en documentos | 413 "…máximo de 10 MB permitido para el documento." |
| Dos archivos en una petición | 400 "Sube un solo archivo a la vez…" |
| Sin archivo | 400 "Selecciona el archivo que vas a subir." |
| Evidencias MP4, WEBP y JPG de 15 MB | 201 |
| JPG declarado como MP4 | 400 |
| JPG de 21 MB | 413 |
| Foto de perfil en PDF | 400 |
| Foto de perfil de 6 MB | 413 |
| Ejecutable como `.docx` en baterías | 400 |
| `.docx` dañado | 400 (lo detecta el lector) |
| JSON de 600 KB | Lo acepta (antes: 413 con 100 KB) |
| JSON de 3 MB | 413 |
| SHA-256 en la bitácora | Coincide con el calculado en el navegador |
| Frontend: 11 MB y `.docx` en Mis documentos | Avisa antes de subir y no habilita el botón; un PDF válido se sube |

**No probado:**
- Concurrencia real.
- Cortes de conexión a mitad de una carga.
- Fallos de Storage en Supabase.
- El comportamiento del proxy o del hosting de producción.

## 7. Pendientes que requieren decisión o infraestructura

- ~~**Fotos de perfil públicas.**~~ Resuelto en código (ver la sección 8). Falta correr `conocer_serve/supabase_avatares_privados.sql`.
- **Proxy y hosting.** Si hay Nginx u otro proxy delante, su `client_max_body_size` debe ser de al menos 20 MB, más el formulario, o rechazará evidencias que el backend sí acepta. No se conoce esa configuración.
- **RAM.** Si las evidencias grandes se vuelven frecuentes, se pueden recibir en disco o en streaming hacia Storage, en lugar de en memoria.
- **Antivirus.** Requiere un servicio externo, por ejemplo ClamAV; la firma de bytes no reemplaza un análisis.
- **Progreso de carga.** Las cargas muestran "Subiendo…" pero no un porcentaje.
- **Retención.** No hay una política de borrado de documentos ni de evidencias antiguos; se conservan todos.
- **Huella en la tabla.** El SHA-256 está en la bitácora. Si se quiere en `documents` y `evidences`, hace falta una migración para agregar la columna.

## 8. Fotos de perfil privadas

- `users.avatar_url` guarda la **ruta** dentro del bucket (`<id>/avatar.jpg`), no una URL pública.
- Cada vez que el backend entrega un usuario, la cambia por una **URL firmada de 1 hora**. Esto ocurre en login, registro, perfil, lista de usuarios, detalle, edición, foto, revisión, activar y rol (`common/archivos/avatares.ts`).
- Las URL de una lista se firman con una sola llamada a Storage (`createSignedUrls`).
- **Compatibilidad:** las filas que todavía guardan la URL pública completa se siguen viendo; el backend extrae de ellas la ruta y la firma. No hace falta migrar los datos.
- El frontend no cambió: sigue usando `avatar_url` como `src`. Las firmas caducadas se renuevan solas porque el panel vuelve a pedir el perfil al abrirse.
- Si una foto no se puede firmar, ese usuario aparece sin foto; nunca se expone la ruta.

**Pasos en Supabase** (`conocer_serve/supabase_avatares_privados.sql`), después de desplegar el backend:
1. Revisar que no haya políticas de lectura abierta sobre `avatars`.
2. Marcar el bucket como privado.
3. Opcional: dejar en la columna solo las rutas.

**Probado** con el API de prueba local:
- Una URL pública histórica se entrega firmada, tanto en el login como en la lista del admin.
- Una foto nueva se guarda como ruta y se devuelve firmada.
- Al rechazarla, la foto se quita.

`test/fake-supabase.ts` incluye ahora `createSignedUrls`, para que las pruebas del backend lo soporten.
