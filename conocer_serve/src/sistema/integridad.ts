/**
 * Reglas de la revisión de integridad: funciones puras sobre filas ya leídas.
 * Solo detectan y explican; nunca corrigen ni borran.
 */

type Fila = Record<string, any>;
export type Severidad = 'alta' | 'media' | 'info';

export interface Hallazgo {
  clave: string;
  titulo: string;
  severidad: Severidad;
  total: number;
  /** Hasta MAX_EJEMPLOS casos para ubicarlos. */
  ejemplos: { id: string; texto: string }[];
  comoResolver: string;
}

export interface DatosIntegridad {
  procesos: Fila[];        // id, folio, status, participant_id, evaluator_id
  etapas: Fila[];          // process_id, stage_code
  catalogo: Fila[];        // code, is_active
  usuarios: Fila[];        // id, role, is_active, email, full_name
  participantes: Fila[];   // id, user_id, email, full_name
  fichas: Fila[];          // id, user_id, estandar_id, estandar_codigo, status
  certificados: Fila[];    // id, process_id, folio, status
  evidencias: Fila[];      // id, process_id, file_path, file_name
  documentos: Fila[];      // id, participant_id, file_path, file_name
  docsEvaluador: Fila[];   // id, user_id, file_path, file_name
}

const MAX_EJEMPLOS = 5;
const CERRADOS = ['CANCELADO', 'CIERRE', 'AUN_NO_COMPETENTE'];
const CON_CERTIFICADO = ['EMISION', 'CIERRE'];

function hallazgo(clave: string, titulo: string, severidad: Severidad, casos: { id: string; texto: string }[], comoResolver: string): Hallazgo {
  return { clave, titulo, severidad, total: casos.length, ejemplos: casos.slice(0, MAX_EJEMPLOS), comoResolver };
}

function agrupar<T>(filas: T[], clave: (f: T) => string | null | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const f of filas) {
    const k = clave(f);
    if (!k) continue;
    m.set(k, [...(m.get(k) ?? []), f]);
  }
  return m;
}

export function revisarIntegridad(d: DatosIntegridad): Hallazgo[] {
  const usuarios = new Map(d.usuarios.map((u) => [u.id, u]));
  const participantes = new Map(d.participantes.map((p) => [p.id, p]));
  const procesos = new Map(d.procesos.map((p) => [p.id, p]));
  const etapasDe = agrupar(d.etapas, (e) => e.process_id);
  const activas = d.catalogo.filter((c) => c.is_active !== false).map((c) => c.code as string);
  const nombre = (p: Fila) => `${p.folio ?? p.id}`;

  const sinEtapas = d.procesos.filter((p) => !etapasDe.has(p.id))
    .map((p) => ({ id: p.id, texto: `${nombre(p)} (${p.status})` }));

  const etapasFaltantes = d.procesos
    .filter((p) => etapasDe.has(p.id) && !CERRADOS.includes(p.status))
    .map((p) => {
      const tiene = new Set((etapasDe.get(p.id) ?? []).map((e) => e.stage_code));
      const faltan = activas.filter((c) => !tiene.has(c));
      return { p, faltan };
    })
    .filter((x) => x.faltan.length)
    .map(({ p, faltan }) => ({ id: p.id, texto: `${nombre(p)}: falta ${faltan.join(', ')}` }));

  const etapasDuplicadas = [...etapasDe].flatMap(([pid, etapas]) => {
    const repetidas = [...agrupar(etapas, (e) => e.stage_code)].filter(([, v]) => v.length > 1).map(([k]) => k);
    const p = procesos.get(pid);
    return repetidas.length ? [{ id: pid, texto: `${p ? nombre(p) : pid}: ${repetidas.join(', ')}` }] : [];
  });

  const sinParticipante = d.procesos.filter((p) => p.participant_id && !participantes.has(p.participant_id))
    .map((p) => ({ id: p.id, texto: nombre(p) }));

  const evaluadorInvalido = d.procesos
    .filter((p) => !CERRADOS.includes(p.status))
    .flatMap((p) => {
      const u = p.evaluator_id ? usuarios.get(p.evaluator_id) : null;
      if (!p.evaluator_id) return [{ id: p.id, texto: `${nombre(p)}: sin evaluador` }];
      if (!u) return [{ id: p.id, texto: `${nombre(p)}: el evaluador ya no existe` }];
      if (u.role !== 'EVALUADOR') return [{ id: p.id, texto: `${nombre(p)}: ${u.full_name ?? u.email} ya no es evaluador (${u.role})` }];
      if (!u.is_active) return [{ id: p.id, texto: `${nombre(p)}: ${u.full_name ?? u.email} está desactivado` }];
      return [];
    });

  const participantesDuplicados = [...agrupar(d.participantes, (p) => p.user_id)]
    .filter(([, v]) => v.length > 1)
    .map(([uid, v]) => ({ id: uid, texto: `${usuarios.get(uid)?.email ?? uid}: ${v.length} registros de participante` }));

  const fichasDuplicadas = [...agrupar(d.fichas, (f) => (f.user_id && f.estandar_id ? `${f.user_id}|${f.estandar_id}` : null))]
    .filter(([, v]) => v.length > 1)
    .map(([k, v]) => ({ id: k.split('|')[0], texto: `${usuarios.get(k.split('|')[0])?.email ?? k.split('|')[0]} · ${v[0].estandar_codigo ?? 'estándar'}: ${v.length} fichas` }));

  const certificadosDe = agrupar(d.certificados, (c) => c.process_id);
  const sinCertificado = d.procesos.filter((p) => CON_CERTIFICADO.includes(p.status) && !certificadosDe.has(p.id))
    .map((p) => ({ id: p.id, texto: `${nombre(p)} (${p.status})` }));
  const certificadoHuerfano = d.certificados.filter((c) => c.process_id && !procesos.has(c.process_id))
    .map((c) => ({ id: c.id, texto: `Folio ${c.folio}` }));
  const certificadosRepetidos = [...certificadosDe]
    .filter(([, v]) => v.filter((c) => c.status === 'vigente').length > 1)
    .map(([pid, v]) => ({ id: pid, texto: `${procesos.get(pid) ? nombre(procesos.get(pid)!) : pid}: ${v.filter((c) => c.status === 'vigente').map((c) => c.folio).join(', ')}` }));

  const sinRuta = (filas: Fila[], tipo: string) => filas.filter((f) => !f.file_path).map((f) => ({ id: f.id, texto: `${tipo}${f.file_name ? ': ' + f.file_name : ''}` }));
  const archivosSinRuta = [...sinRuta(d.evidencias, 'Evidencia'), ...sinRuta(d.documentos, 'Documento de candidato'), ...sinRuta(d.docsEvaluador, 'Documento de evaluador')];

  const huerfanos = [
    ...d.evidencias.filter((e) => e.process_id && !procesos.has(e.process_id)).map((e) => ({ id: e.id, texto: 'Evidencia de un expediente que no existe' })),
    ...d.documentos.filter((e) => e.participant_id && !participantes.has(e.participant_id)).map((e) => ({ id: e.id, texto: 'Documento de un participante que no existe' })),
    ...d.docsEvaluador.filter((e) => e.user_id && !usuarios.has(e.user_id)).map((e) => ({ id: e.id, texto: 'Documento de un evaluador que no existe' })),
  ];

  const superAdminsActivos = d.usuarios.filter((u) => u.role === 'SUPER_ADMIN' && u.is_active);
  const accesoSuper = superAdminsActivos.length === 0
    ? [{ id: '-', texto: 'No hay ningún super admin activo' }]
    : superAdminsActivos.length === 1
      ? [{ id: superAdminsActivos[0].id, texto: `Solo ${superAdminsActivos[0].email} tiene acceso de super admin` }]
      : [];

  return [
    hallazgo('sin_etapas', 'Expedientes sin etapas', 'alta', sinEtapas,
      'El expediente no muestra nada al abrirlo. Revisa cómo se creó; si es de prueba o quedó a medias, cancélalo desde Grupos.'),
    hallazgo('etapas_duplicadas', 'Etapas repetidas en un expediente', 'alta', etapasDuplicadas,
      'La misma etapa aparece dos veces y puede mostrar avances distintos. Requiere corrección directa en la base de datos con respaldo previo.'),
    hallazgo('sin_participante', 'Expedientes de un participante que no existe', 'alta', sinParticipante,
      'Nadie puede ver ni continuar ese expediente. Revisa si el participante se eliminó; cancela el expediente si no corresponde.'),
    hallazgo('certificado_huerfano', 'Certificados de un expediente que no existe', 'alta', certificadoHuerfano,
      'El certificado se verifica pero no tiene expediente que lo respalde. Revisa su origen antes de entregarlo o revocarlo.'),
    hallazgo('sin_certificado', 'Expedientes entregados sin certificado', 'alta', sinCertificado,
      'El expediente dice que el certificado se entregó, pero no hay certificado registrado. Revisa el trámite en Certificados.'),
    hallazgo('archivos_huerfanos', 'Archivos de registros que ya no existen', 'media', huerfanos,
      'Ocupan espacio y nadie los ve. Revisa si deben conservarse por respaldo antes de pensar en borrarlos.'),
    hallazgo('evaluador_invalido', 'Expedientes abiertos con un evaluador que no puede atenderlos', 'media', evaluadorInvalido,
      'El candidato queda detenido. Asigna otro evaluador desde Grupos o reactiva al evaluador.'),
    hallazgo('etapas_faltantes', 'Expedientes abiertos con etapas que faltan', 'media', etapasFaltantes,
      'Se crearon antes de que existiera esa etapa en el catálogo. El proceso puede avanzar sin ella; agrégala si el flujo la exige.'),
    hallazgo('fichas_duplicadas', 'Fichas repetidas para el mismo estándar', 'media', fichasDuplicadas,
      'El sistema permite una ficha por persona y estándar. Revisa cuál es la vigente en Solicitudes de Ficha.'),
    hallazgo('participantes_duplicados', 'Usuarios con más de un registro de participante', 'media', participantesDuplicados,
      'Sus documentos y expedientes pueden quedar repartidos entre registros. Requiere unificarlos en la base de datos con respaldo previo.'),
    hallazgo('archivos_sin_ruta', 'Archivos registrados sin ubicación', 'media', archivosSinRuta,
      'El registro existe pero no apunta a ningún archivo: no se puede abrir. Pide que se vuelva a subir.'),
    hallazgo('acceso_super_admin', 'Acceso de super admin', superAdminsActivos.length === 0 ? 'alta' : 'info', accesoSuper,
      'Si esa única cuenta se pierde o se bloquea, nadie podrá administrar el sistema. Considera tener una segunda cuenta de super admin.'),
  ];
}
