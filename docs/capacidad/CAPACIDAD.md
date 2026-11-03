# Cuánto pesa una certificación en CertiApp

Simulación de un proceso real completo: el candidato abre su cuenta, sube su ficha y sus documentos, y pasa las 10 etapas hasta las encuestas. El cálculo está en `simulacion_capacidad.py`. Cambia sus valores cuando haya datos reales y vuelve a correrlo.

## Qué es medido y qué es estimado

**Medido en esta revisión**
- **Firmas.** Se dibujaron en un lienzo igual al de `signature-pad`: 140 px de alto, trazo de 2.5 y PNG en base64. El peso de cada firma, en KB:

  | Dispositivo | Sencilla | Normal | Elaborada |
  |---|---|---|---|
  | Laptop 1x (640 px) | 31 | 42 | 55 |
  | Laptop 2x | 72 | 95 | 127 |
  | Celular 2x (340 px) | 59 | 69 | 85 |
  | Celular 3x | 95 | 111 | 138 |

- **IEC real del cliente (EC1610)**, leído con el mismo importador de la app: 40 reactivos en 5 instrumentos (2 guías de observación, 1 lista de cotejo y 2 cuestionarios). El candidato entrega **1 producto**.
- **Documentos reales del cliente** (carpeta CONOCCER):
  - Formatos en PDF digital: 53–119 KB.
  - Páginas escaneadas exportadas a JPG: 107–699 KB por página.
  - Excel del IEC: 164 KB.

**Sale del código**
- Qué se guarda y dónde.
- Que cada proceso guarda 8 firmas en la base de datos, más una por cada corrección de encuesta.
- Que los PDF de formatos, la ficha, la constancia, las encuestas y el CSV de reportes **se generan al pedirlos y no se guardan**.

**Estimado.** No hay historial de cargas, así que fotos de celular, escaneos, productos, fotos de la evaluación y resubidas son rangos técnicos. El script los marca como `ESTIMADO`.

## Por certificación (candidato nuevo)

| Escenario | Cuenta (una vez) | Expediente | **Storage** | **Base de datos** | Firmas en la BD |
|---|---|---|---|---|---|
| Ligero (todo digital, en laptop) | 0.9 MB | 1.2 MB | **2.1 MB** | **0.40 MB** | 0.33 MB |
| **Típico** | 8.0 MB | 15.7 MB | **23.7 MB** | **0.97 MB** | 0.82 MB |
| Pesado (fotos grandes, video, escaneos) | 38.2 MB | 90.0 MB | **128 MB** | **1.46 MB** | 1.22 MB |

**El escenario típico supone:**
- Una foto de perfil de celular.
- INE, fotografía y comprobante como fotos, y la CURP digital.
- Un 20 % de documentos rechazados que se vuelven a subir.
- Diagnóstico presencial la mitad de las veces.
- 1 producto, con un 30 % de segunda versión.
- 5 fotos de la evaluación.
- El candidato firma en celular 3x y el evaluador en laptop 2x.

**Lo que más pesa:**
- **En Storage, las fotos de la evaluación** (informe gráfico): 12.5 de los 23.7 MB típicos. Después vienen los documentos de la cuenta.
- **En la base de datos, las firmas**: 85 % del peso del expediente. Ocupan casi 1 MB por proceso, mientras que los 40 reactivos, la cédula y la bitácora juntos pesan unos 150 KB.

**Si el candidato ya tenía cuenta** (segunda certificación), solo suma el expediente: 15.7 MB típicos.

## Cuántas certificaciones caben

Límites según [supabase.com/pricing](https://supabase.com/pricing) y la documentación de Storage (noviembre 2026; conviene confirmarlos antes de contratar):
- **Free:** 1 GB de Storage y 0.5 GB de base de datos.
- **Pro:** 100 GB de Storage y 8 GB de disco, con un costo extra de 0.021 USD/GB de Storage y 0.125 USD/GB de disco.

| Plan | Ligero | **Típico** | Pesado | Qué se llena primero |
|---|---|---|---|---|
| Free | 485 | **43** | 7 | Storage |
| Pro (sin costo extra) | 20 281 | **4 313** | 798 | Storage en típico y pesado; BD en ligero |

### Escala típica en Pro

| Certificaciones | Storage | Base de datos | Costo extra al mes |
|---|---|---|---|
| 100 | 2.3 GB | 0.09 GB | 0 |
| 500 | 11.6 GB | 0.47 GB | 0 |
| 1 000 | 23.2 GB | 0.94 GB | 0 |
| 2 500 | 58 GB | 2.4 GB | 0 |
| 5 000 | 116 GB | 4.7 GB | ≈ 0.33 USD |
| 10 000 | 232 GB | 9.5 GB | ≈ 2.95 USD |

**Para planear por volumen:** cada certificación nueva suma unos **24 MB de Storage y 1 MB de BD**. Por ejemplo, 100 certificaciones al mes son unos 2.3 GB de Storage y 0.1 GB de BD al mes.

## Lectura por escalas

1. **Piloto (hasta ~40 certificaciones).** El plan Free alcanza, pero el Storage se agota pronto: unas 40 certificaciones típicas, o solo 7 pesadas.
2. **Operación (de 40 a ~4 000).** El plan Pro las cubre sin costo extra. En el escenario pesado, el límite baja a unas 800.
3. **Crecimiento (más de ~4 000).** Se pasa de los 100 GB y el excedente es barato (centavos o pocos dólares al mes). La BD llega a los 8 GB hacia las 8 000 certificaciones; a partir de ahí, el disco extra cuesta 6 veces más por GB que el Storage.

**Los recursos del servidor no los limita el volumen acumulado, sino la concurrencia.** Cada carga ocupa en RAM hasta el tamaño máximo de su categoría (ver `docs/POLITICA_ARCHIVOS.md`). Por ejemplo, 10 subidas simultáneas de evidencias al tope son unos 200 MB.

## Qué conviene hacer (decisiones, nada aplicado)

- **Firmas más ligeras.** Hoy se guardan a la densidad real de la pantalla y en la base de datos, que es el almacenamiento más caro. Dos opciones:
  - Limitar el lienzo a 2x. Medido: la firma típica de celular pasa de 111 a 69 KB (−38 %), y en un trazo de 140 px no se pierde legibilidad.
  - Guardar las firmas como archivos en Storage y dejar en la BD solo la ruta.

  La primera baja el expediente típico en la BD de 0.97 a 0.76 MB (−22 %). La segunda lo deja en unos 150 KB (−85 %) y suma ese peso a Storage, que cuesta 6 veces menos por GB.
- **Fotos de la evaluación.** Son evidencia visual de una escena, no documentos para leer letra pequeña. Se podría capturar o redimensionar a unos 2–3 megapíxeles (~0.8 MB cada una), lo que bajaría el escenario típico de 23.7 a unos 15 MB. Va contra la regla actual de conservar el original, así que lo debe decidir el cliente.
- **Versiones.** "Subir otra versión" y los documentos rechazados agregan archivos sin borrar los anteriores. Una política de retención (por ejemplo, borrar las versiones rechazadas al cerrar el expediente) recortaría ese 20–30 %.

## Lo que no se modeló

- **Tráfico de salida (egress).** Cada vez que el evaluador o la administración abren una evidencia, se descarga. Los límites de egress del plan no se verificaron en esta revisión.
- **Respaldos y réplicas,** si se contratan.
- **Las cuentas de evaluador:** unos 10 documentos cada una, ~10 MB estimados. Son pocas frente a los candidatos.
