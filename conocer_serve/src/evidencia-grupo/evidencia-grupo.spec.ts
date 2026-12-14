import { FakeSupabase } from '../../test/fake-supabase';
import { EvidenciaGrupoService } from './evidencia-grupo.service';
import { fechaTomaJpeg } from './exif';

/** JPEG mínimo con EXIF (big endian) y DateTimeOriginal en el sub-IFD Exif. */
function jpegConFecha(fecha: string): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4 + 20);
  tiff.write('MM', 0, 'latin1'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  // IFD0: una etiqueta, puntero al Exif IFD.
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x8769, 10); tiff.writeUInt16BE(4, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt32BE(26, 18);
  tiff.writeUInt32BE(0, 22);
  // Exif IFD: DateTimeOriginal.
  tiff.writeUInt16BE(1, 26);
  tiff.writeUInt16BE(0x9003, 28); tiff.writeUInt16BE(2, 30); tiff.writeUInt32BE(20, 32); tiff.writeUInt32BE(44, 36);
  tiff.writeUInt32BE(0, 40);
  tiff.write(`${fecha}\0`, 44, 'latin1');
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const largo = Buffer.alloc(2); largo.writeUInt16BE(app1.length + 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), largo, app1, Buffer.from([0xff, 0xd9])]);
}

describe('Evidencia de la evaluación por grupo', () => {
  const montar = () => {
    const db = new FakeSupabase();
    const evaluador = db.seed('users', { role: 'EVALUADOR' });
    const otro = db.seed('users', { role: 'EVALUADOR' });
    const grupo = db.seed('groups', { name: 'EC0217 · Mañana', evaluator_id: evaluador.id });
    const logs: any[] = [];
    const svc = new EvidenciaGrupoService(db as never, { log: async (e: any) => { logs.push(e); } } as never);
    const yo = { id: evaluador.id, role: 'EVALUADOR', email: '' };
    const admin = { id: 'admin', role: 'ADMIN', email: '' };
    const archivo = (buf = jpegConFecha('2026:12:14 09:30:05')) =>
      ({ originalname: 'foto.jpg', mimetype: 'image/jpeg', size: buf.length, buffer: buf }) as Express.Multer.File;
    return { db, svc, grupo, yo, admin, otro: { id: otro.id, role: 'EVALUADOR', email: '' }, logs, archivo };
  };

  it('lee la fecha en que la cámara tomó la foto', () => {
    expect(fechaTomaJpeg(jpegConFecha('2026:12:14 09:30:05'))).toBe('2026-12-14 09:30:05');
    expect(fechaTomaJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(fechaTomaJpeg(Buffer.from('no es jpeg'))).toBeNull();
  });

  it('el evaluador del grupo sube y se guarda la fecha de la cámara', async () => {
    const { db, svc, grupo, yo, archivo, logs } = montar();
    await svc.subir(grupo.id, archivo(), { tipo: 'foto_evaluacion' }, yo);
    expect(db.rows('group_evidences')[0]).toMatchObject({ group_id: grupo.id, tomada_at: '2026-12-14 09:30:05', subido_por: yo.id });
    expect(logs[0].action).toBe('GROUP_EVIDENCE_UPLOADED');
  });

  it('nadie más sube: ni otro evaluador, ni el Admin, ni un candidato', async () => {
    const { svc, grupo, otro, admin, archivo } = montar();
    await expect(svc.subir(grupo.id, archivo(), {}, otro)).rejects.toThrow(/solo el evaluador del grupo/);
    await expect(svc.subir(grupo.id, archivo(), {}, admin)).rejects.toThrow(/solo el evaluador del grupo/);
    await expect(svc.subir(grupo.id, archivo(), {}, { id: 'c', role: 'CANDIDATO', email: '' })).rejects.toThrow(/solo el evaluador del grupo/);
  });

  it('el candidato y el super admin no la ven', async () => {
    const { svc, grupo } = montar();
    await expect(svc.listar(grupo.id, { id: 'c', role: 'CANDIDATO', email: '' })).rejects.toThrow(/no encontrado/);
    await expect(svc.listar(grupo.id, { id: 's', role: 'SUPER_ADMIN', email: '' })).rejects.toThrow(/no encontrado/);
  });

  it('el evaluador borra lo suyo solo durante 24 horas', async () => {
    const { db, svc, grupo, yo } = montar();
    const reciente = db.seed('group_evidences', { group_id: grupo.id, file_path: 'a', file_name: 'a.jpg', subido_por: yo.id, subido_at: new Date().toISOString() });
    const vieja = db.seed('group_evidences', { group_id: grupo.id, file_path: 'b', file_name: 'b.jpg', subido_por: yo.id, subido_at: new Date(Date.now() - 25 * 3_600_000).toISOString() });
    await expect(svc.eliminar(grupo.id, reciente.id, undefined, yo)).resolves.toBeDefined();
    await expect(svc.eliminar(grupo.id, vieja.id, undefined, yo)).rejects.toThrow(/solo la administración/);
    expect(db.rows('group_evidences').map((r) => r.id)).toEqual([vieja.id]);
  });

  it('el Admin borra en cualquier momento, con motivo que queda en la auditoría', async () => {
    const { db, svc, grupo, yo, admin, logs } = montar();
    const vieja = db.seed('group_evidences', { group_id: grupo.id, file_path: 'b', file_name: 'b.jpg', subido_por: yo.id, subido_at: '2026-01-01T00:00:00Z' });
    await expect(svc.eliminar(grupo.id, vieja.id, undefined, admin)).rejects.toThrow(/motivo/);
    await svc.eliminar(grupo.id, vieja.id, 'Foto de otro grupo', admin);
    expect(db.rows('group_evidences')).toHaveLength(0);
    expect(logs.at(-1)).toMatchObject({ action: 'GROUP_EVIDENCE_DELETED', metadata: { motivo: 'Foto de otro grupo' } });
  });
});
