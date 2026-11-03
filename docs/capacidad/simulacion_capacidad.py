"""Simulación de cuánto pesa una certificación en CertiApp y cómo escala.

Correr:  python docs/capacidad/simulacion_capacidad.py
Cambia los valores de abajo cuando haya datos reales (los marcados ESTIMADO).

Fuentes de cada valor:
  MEDIDO   = medido en esta revisión: firmas dibujadas con el mismo lienzo y trazo
             del componente signature-pad (140 px de alto, trazo 2.5, PNG en base64),
             IEC real del cliente (EC1610: 40 reactivos, 5 instrumentos, 1 producto)
             y documentos reales del cliente en la carpeta CONOCCER.
  CODIGO   = sale del código: qué se guarda, cuántas firmas, qué no se guarda.
  ESTIMADO = rango técnico sin datos históricos (fotos de celular, escaneos).
Todos los tamaños en MB (1 MB = 1024 KB).
"""

KB = 1 / 1024

# ── Cuenta del candidato (una vez; se reutiliza en otras certificaciones) ─────
# Archivo -> (ligero, típico, pesado). Bucket privado `documents` y `avatars`.
CUENTA = {
    # ESTIMADO: captura de cámara web JPEG 0.92 (~0.15) vs. foto de celular sin recortar.
    'Foto de perfil': (0.15, 1.5, 4.5),
    # ESTIMADO con base MEDIDA: página escaneada exportada a JPG pesó 107–699 KB (cliente);
    # una foto de celular de la credencial, 1.5–3 MB; un PDF de 2 páginas escaneadas, hasta 6.
    'INE': (0.3, 1.5, 6.0),
    # MEDIDO: los PDF digitales del cliente pesan 53–119 KB; la CURP de gob.mx es digital.
    'CURP': (0.06, 0.1, 3.0),
    'Fotografía (documento)': (0.3, 2.0, 5.0),        # ESTIMADO
    'Comprobante de domicilio': (0.1, 1.0, 3.0),      # ESTIMADO (recibo digital vs. foto)
    'Estudios y CV (opcionales)': (0.0, 0.6, 4.0),    # ESTIMADO: la mitad lo sube
}
# ESTIMADO: documentos rechazados que se vuelven a subir (no se borra el anterior).
RESUBIDA_DOCS = (1.0, 1.2, 1.5)

# ── Expediente (por cada certificación) ──────────────────────────────────────
# Bucket privado `evidences`.
PROCESO = {
    # CODIGO: solo en modalidad presencial; ESTIMADO: foto del examen contestado.
    'Foto del diagnóstico presencial': (0.0, 1.25, 4.0),
    # MEDIDO: EC1610 pide 1 producto. ESTIMADO: un PDF o documento; pesado = video al tope (20).
    'Productos': (0.2, 1.5, 20.0),
    # ESTIMADO: informe gráfico; ligero 2 fotos de 0.5, típico 5 de 2.5, pesado 10 de 4.
    'Fotos de la evaluación': (1.0, 12.5, 40.0),
    # CODIGO: opcional (solo si se firma en papel); pesado = 4 formatos escaneados de 1.5.
    'Formatos firmados en papel': (0.0, 0.0, 6.0),
}
# ESTIMADO: "Subir otra versión" agrega un archivo, no reemplaza.
VERSIONES_PRODUCTO = (1.0, 1.3, 2.0)

# ── Base de datos por certificación ──────────────────────────────────────────
# CODIGO: 8 firmas en JSON (ficha, diagnóstico x2, carta, plan, juicio, encuesta 1 y 2)
# y una más por cada corrección de encuesta (se guarda el historial).
# MEDIDO (KB por firma): laptop 1x 31–55, laptop 2x 72–127, celular 2x 59–85, celular 3x 95–138.
FIRMAS_KB = (
    8 * 41.7,                      # ligero: todos en laptop 1x, firma normal
    5 * 111.2 + 3 * 94.9,          # típico: candidato en celular 3x, evaluador en laptop 2x
    9 * 138.3,                     # pesado: firmas elaboradas en celular 3x + 1 corrección
)
# ESTIMADO: proceso, 10 etapas, ficha, diagnóstico, plan, 40 reactivos (MEDIDO: EC1610),
# cédula, encuestas, ~50 registros de bitácora y ~20 notificaciones, con índices.
OTRAS_FILAS_KB = (80, 150, 250)

# CODIGO: los PDF de formatos, ficha, constancia, encuestas y el CSV de reportes se
# generan al pedirlos y NO se guardan: no suman almacenamiento.

# ── Límites de Supabase (supabase.com/pricing y docs de Storage, nov. 2026) ──
PLANES = {
    'Free': {'storage_gb': 1, 'db_gb': 0.5},
    'Pro': {'storage_gb': 100, 'db_gb': 8},
}
PRECIO_GB_STORAGE_EXTRA = 0.021   # USD/GB/mes en Pro
PRECIO_GB_DISCO_EXTRA = 0.125     # USD/GB/mes en Pro

ESCENARIOS = ('ligero', 'típico', 'pesado')


def calcular():
    filas = []
    for i, nombre in enumerate(ESCENARIOS):
        cuenta = sum(v[i] for v in CUENTA.values()) * RESUBIDA_DOCS[i]
        archivos_proceso = sum(v[i] for k, v in PROCESO.items() if k != 'Productos') + PROCESO['Productos'][i] * VERSIONES_PRODUCTO[i]
        db = (FIRMAS_KB[i] + OTRAS_FILAS_KB[i]) * KB
        filas.append({'escenario': nombre, 'cuenta_mb': cuenta, 'proceso_mb': archivos_proceso,
                      'storage_primera_mb': cuenta + archivos_proceso, 'db_mb': db, 'firmas_mb': FIRMAS_KB[i] * KB})
    return filas


def capacidad(filas, plan):
    p = PLANES[plan]
    return {f['escenario']: (int(p['storage_gb'] * 1024 / f['storage_primera_mb']), int(p['db_gb'] * 1024 / f['db_mb'])) for f in filas}


if __name__ == '__main__':
    import sys
    sys.stdout.reconfigure(encoding='utf-8')  # la consola de Windows no es UTF-8 por defecto
    filas = calcular()
    print('Por certificación (candidato nuevo):')
    for f in filas:
        print(f"  {f['escenario']:7} cuenta {f['cuenta_mb']:6.1f} MB + expediente {f['proceso_mb']:6.1f} MB = Storage {f['storage_primera_mb']:6.1f} MB"
              f" | BD {f['db_mb']:5.2f} MB (firmas {f['firmas_mb']:4.2f})")
    for plan in PLANES:
        print(f'Certificaciones que caben en {plan} (Storage, BD):', capacidad(filas, plan))
    tip = filas[1]
    print('\nTípico a escala (Storage GB / BD GB / costo extra mensual en Pro):')
    for n in (100, 500, 1000, 2500, 5000, 10000):
        st = n * tip['storage_primera_mb'] / 1024
        db = n * tip['db_mb'] / 1024
        extra = max(0, st - 100) * PRECIO_GB_STORAGE_EXTRA + max(0, db - 8) * PRECIO_GB_DISCO_EXTRA
        print(f'  {n:6} cert.  Storage {st:8.1f} GB   BD {db:6.2f} GB   extra ≈ ${extra:7.2f} USD/mes')
