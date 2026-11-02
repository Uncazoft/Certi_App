import { ForbiddenException } from '@nestjs/common';
import { FakeSupabase } from '../../test/fake-supabase';
import { extraerBaterias } from './baterias.parser';
import { lineasDeDocx } from './baterias.reader';
import { EstandaresService } from './estandares.service';

/** Mismo acomodo que el IEC real: preguntas partidas entre páginas y anexo con código desfasado. */
const IEC = [
  '16.1/1-R1E1 Usuario molesto en la guía 3.00',
  'En caso de no presentarse la situación, responda el cuestionario.',
  'Cuestionario 1:',
  'Código del Reactivo Sí No Peso OBSERVACIONES',
  '36.1/1-C1E1 Técnicas de comunicación. 3.00',
  'Instrucciones: Seleccione la respuesta correcta para cada reactivo.',
  '1. ¿Cuáles son los canales',
  'de percepción?',
  'a) Oídos y ojos.',
  'b) Auditivo, visual',
  'y kinestésico.',
  'FIRMA DEL CANDIDATO FIRMA DEL EVALUADOR',
  'Formato de Instrumento de Evaluación de Versión',
  'N-FO-03 2.0',
  'Página 11 de 20',
  'c) Emociones.',
  '2. ¿Qué es la empatía?',
  'a) Pensar igual. b) Entender al otro.',
  'Código del Reactivo Sí No Peso OBSERVACIONES',
  'Título que va antes del código',
  '16.1/1-R1E1 Llegada de un usuario molesto. 3.00',
  'Instrucciones: Seleccione la respuesta correcta, en caso de no presentarse.',
  'situación emergente no se haya presentado.',
  '1.¿Cuál es la respuesta esperada ante la llegada de un usuario molesto?',
  'a) Calmarlo.',
  'b) Parafrasear.',
  'V. INSTRUCCIONES PARA LA CUANTIFICACIÓN',
  '1. Indique el peso obtenido',
  'ANEXO 1. OBSERVACIONES DEL EVALUADOR',
  'ANEXO 2. RESPUESTAS A LOS REACTIVOS DE CONOCIMIENTO',
  'Técnicas de comunicación.',
  '1. ¿Cuáles son los canales b)',
  '36.1/1-C1E1 2. ¿Qué es la empatía? b)',
  'ANEXO 3. RESPUESTA AL REACTIVO',
  '16.1/1-R1E1',
  '1.¿Cuál es la respuesta esperada ante la llegada de un b)',
];

describe('extraerBaterias', () => {
  it('separa preguntas, opciones y respuestas aunque crucen de página', () => {
    const { baterias, advertencias } = extraerBaterias(IEC);
    expect(advertencias).toEqual([]);
    expect(baterias.map((b) => b.codigo_reactivo)).toEqual(['36.1/1-C1E1', '16.1/1-R1E1']);
    const [c1, r1] = baterias;
    expect(c1.preguntas[0]).toEqual({
      orden: 1,
      enunciado: '¿Cuáles son los canales de percepción?',
      opciones: [{ id: 'a', texto: 'Oídos y ojos.' }, { id: 'b', texto: 'Auditivo, visual y kinestésico.' }, { id: 'c', texto: 'Emociones.' }],
      correcta: 'b',
    });
    expect(c1.preguntas[1].opciones).toEqual([{ id: 'a', texto: 'Pensar igual.' }, { id: 'b', texto: 'Entender al otro.' }]);
    expect(c1.preguntas[1].correcta).toBe('b');
    expect(r1.titulo).toBe('Llegada de un usuario molesto.');
    expect(r1.preguntas[0].correcta).toBe('b');
  });

  it('no inventa respuestas: avisa lo que no encontró', () => {
    const { baterias, advertencias } = extraerBaterias(IEC.slice(0, IEC.indexOf('ANEXO 2. RESPUESTAS A LOS REACTIVOS DE CONOCIMIENTO')));
    expect(baterias[0].preguntas[0].correcta).toBeNull();
    expect(advertencias[0]).toMatch(/Anexo 2/);
    expect(advertencias.some((a) => /falta la respuesta correcta/.test(a))).toBe(true);
  });

  it('un documento sin cuestionarios no produce baterías', () => {
    expect(extraerBaterias(['Carta de interés', 'A quien corresponda']).baterias).toEqual([]);
  });
});

/** ZIP mínimo sin compresión con un solo archivo. */
function zipDe(nombre: string, contenido: string): Buffer {
  const datos = Buffer.from(contenido, 'utf8');
  const n = Buffer.from(nombre);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(datos.length, 18);
  local.writeUInt32LE(datos.length, 22);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(datos.length, 20);
  central.writeUInt32LE(datos.length, 24);
  central.writeUInt16LE(n.length, 28);
  const inicioCentral = local.length + n.length + datos.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + n.length, 12);
  eocd.writeUInt32LE(inicioCentral, 16);
  return Buffer.concat([local, n, datos, central, n, eocd]);
}

describe('lineasDeDocx', () => {
  const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const tc = (...ps: string[]) => `<w:tc>${ps.map(p).join('')}</w:tc>`;

  it('lee párrafos y une las filas de tabla de una sola línea', () => {
    const xml = `<w:document><w:body>${p('ANEXO 2 &amp; más')}<w:tbl>`
      + `<w:tr>${tc('36.1/1-C1E1')}${tc('1. ¿Uno?')}${tc('b)')}</w:tr>`
      + `<w:tr>${tc('Título', '1. ¿Dos?', 'a) Sí')}${tc('')}</w:tr>`
      + `</w:tbl></w:body></w:document>`;
    expect(lineasDeDocx(zipDe('word/document.xml', xml))).toEqual([
      'ANEXO 2 & más', '36.1/1-C1E1 1. ¿Uno? b)', 'Título', '1. ¿Dos?', 'a) Sí',
    ]);
  });

  it('rechaza un archivo que no es Word', () => {
    expect(() => lineasDeDocx(Buffer.from('no es un zip, solo texto cualquiera de prueba'))).toThrow();
  });
});

describe('EstandaresService: baterías', () => {
  const admin = { id: 'a', role: 'ADMIN' };
  const evaluador = { id: 'e', role: 'EVALUADOR' };
  const pregunta = { orden: 1, enunciado: '¿Uno?', opciones: [{ id: 'a', texto: 'A' }, { id: 'b', texto: 'B' }], correcta: 'b' };

  const montar = () => {
    const db = new FakeSupabase();
    const est = db.seed('estandares', { codigo: 'EC1', nombre: 'Uno' });
    const guia = db.seed('guias_observacion', { estandar_id: est.id, vigente: true, tipo: 'cuestionario' });
    const reactivo = db.seed('reactivos', { guia_id: guia.id, codigo_reactivo: '36.1/1-C1E1', criterio: 'C1E1', descripcion: 'Técnicas' });
    return { db, est, reactivo, svc: new EstandaresService(db as never) };
  };

  it('solo administradores las analizan, consultan o guardan', async () => {
    const { svc, est, reactivo } = montar();
    await expect(svc.listBaterias(est.id, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.analizarBaterias(est.id, undefined, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.guardarBaterias(est.id, { baterias: [{ reactivo_id: reactivo.id, preguntas: [pregunta] }] }, evaluador)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('guardar sustituye las preguntas y valida la respuesta correcta y el reactivo', async () => {
    const { db, svc, est, reactivo } = montar();
    await svc.guardarBaterias(est.id, { baterias: [{ reactivo_id: reactivo.id, preguntas: [pregunta, { ...pregunta, orden: 2 }] }] }, admin);
    expect(db.rows('reactivo_preguntas')).toHaveLength(2);
    await svc.guardarBaterias(est.id, { baterias: [{ reactivo_id: reactivo.id, preguntas: [pregunta] }] }, admin);
    expect(db.rows('reactivo_preguntas')).toHaveLength(1);
    await expect(svc.guardarBaterias(est.id, { baterias: [{ reactivo_id: reactivo.id, preguntas: [{ ...pregunta, correcta: 'z' }] }] }, admin)).rejects.toThrow(/respuesta correcta/);
    await expect(svc.guardarBaterias(est.id, { baterias: [{ reactivo_id: 'otro', preguntas: [pregunta] }] }, admin)).rejects.toThrow(/no corresponde/);
    const lista = await svc.listBaterias(est.id, admin);
    expect(lista[0]).toMatchObject({ codigo_reactivo: '36.1/1-C1E1', preguntas: [{ correcta: 'b' }] });
  });

  it('rechaza archivos que no son PDF ni Word y un estándar sin instrumento', async () => {
    const { db, svc, est } = montar();
    const archivo = (mimetype: string) => ({ buffer: Buffer.from('x'), mimetype }) as Express.Multer.File;
    await expect(svc.analizarBaterias(est.id, archivo('image/png'), admin)).rejects.toThrow(/PDF o Word/);
    db.tables['guias_observacion'] = [];
    await expect(svc.analizarBaterias(est.id, archivo('application/pdf'), admin)).rejects.toThrow(/instrumento/);
  });
});
