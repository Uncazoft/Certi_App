import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateEstandarDto } from './dto/create-estandar.dto';
import { CreateGuiaDto } from './dto/create-guia.dto';
import { CreateReactivoDto } from './dto/create-reactivo.dto';
import { ImportIecDto } from './dto/import-iec.dto';
import { GuardarBateriasDto } from './dto/baterias.dto';
import { extraerBaterias } from './baterias.parser';
import { lineasDeDocumento, TIPOS_BATERIA } from './baterias.reader';
import { requireAdmin } from '../common/roles';
import { criterioDe } from '../certification-process/process-rules';

type JwtUser = { id: string; role: string };

@Injectable()
export class EstandaresService {
  constructor(private readonly supabase: SupabaseService) {}

  // ════════════════════════════════════════════════════════════════════════════
  //  ESTÁNDARES
  // ════════════════════════════════════════════════════════════════════════════

  async list(search?: string) {
    let q = this.supabase.admin
      .from('estandares')
      .select('*')
      .order('codigo');
    // Sin comas, paréntesis ni comodines: el texto va dentro del filtro de PostgREST.
    const texto = (search ?? '').replace(/[,()*%\\:"]/g, ' ').trim().slice(0, 80);
    if (texto) q = q.or(`codigo.ilike.%${texto}%,nombre.ilike.%${texto}%`);
    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  /** Catálogo público: solo vigentes y sin guías/reactivos (no requiere sesión). */
  async listPublic() {
    const { data, error } = await this.supabase.admin
      .from('estandares')
      .select('id, codigo, nombre, categoria, version, vigente, fecha_dof, nivel, proposito, url_estandar, elementos')
      .eq('vigente', true)
      .order('codigo');
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  async getOne(id: string) {
    const { data: estandar, error } = await this.supabase.admin
      .from('estandares')
      .select('*')
      .eq('id', id)
      .single();
    if (error || !estandar) throw new NotFoundException('Estándar no encontrado.');

    const { data: guias } = await this.supabase.admin
      .from('guias_observacion')
      .select('*, reactivos ( * )')
      .eq('estandar_id', id)
      .eq('vigente', true)
      .order('orden');

    // Ordenar reactivos de cada guía por su campo `orden`
    const guiasOrdenadas = (guias ?? []).map((g: any) => ({
      ...g,
      reactivos: (g.reactivos ?? []).sort((a: any, b: any) => (a.orden ?? 0) - (b.orden ?? 0)),
    }));

    return { ...estandar, guias: guiasOrdenadas };
  }

  async create(dto: CreateEstandarDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('estandares')
      .insert({
        codigo: dto.codigo.trim(),
        nombre: dto.nombre.trim(),
        categoria: dto.categoria ?? null,
        version: dto.version ?? 1,
        vigente: dto.vigente ?? true,
        ...this.fichaFields(dto),
      })
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') throw new ConflictException('Ya existe un estándar con ese código.');
      throw new ConflictException(error.message);
    }
    return data;
  }

  /** Solo manda las columnas de la ficha técnica que vienen en el DTO (las nuevas requieren la migración). */
  private fichaFields(dto: Partial<CreateEstandarDto>) {
    const out: Record<string, unknown> = {};
    for (const k of ['fecha_dof', 'nivel', 'proposito', 'puntaje_minimo', 'url_estandar', 'elementos'] as const) {
      if (dto[k] !== undefined) out[k] = dto[k] === '' ? null : dto[k];
    }
    return out;
  }

  async update(id: string, dto: Partial<CreateEstandarDto>, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('estandares')
      .update({ ...dto, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Estándar no encontrado.');
    return data;
  }

  async remove(id: string, user: JwtUser) {
    requireAdmin(user);
    const { error, count } = await this.supabase.admin.from('estandares').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new NotFoundException(error.message);
    if (!count) throw new NotFoundException('No se encontró el estándar.');
    return { message: 'Estándar eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  GUÍAS DE OBSERVACIÓN
  // ════════════════════════════════════════════════════════════════════════════

  async createGuia(estandarId: string, dto: CreateGuiaDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('guias_observacion')
      .insert({
        estandar_id: estandarId,
        titulo: dto.titulo.trim(),
        instrucciones: dto.instrucciones ?? null,
        orden: dto.orden ?? 1,
        tipo: dto.tipo ?? 'guia_observacion',
        producto: dto.tipo === 'lista_cotejo' ? (dto.producto?.trim() || null) : null,
        elemento: dto.elemento ?? null,
        // Solo los cuestionarios llevan liga en línea.
        ...(dto.tipo === 'cuestionario' && dto.url_formulario ? { url_formulario: dto.url_formulario } : {}),
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  async updateGuia(id: string, dto: Partial<CreateGuiaDto>, user: JwtUser) {
    requireAdmin(user);
    // Un instrumento que deja de ser cuestionario pierde su liga en línea.
    if (dto.tipo && dto.tipo !== 'cuestionario') dto = { ...dto, url_formulario: null };
    const { data, error } = await this.supabase.admin
      .from('guias_observacion')
      .update({ ...dto, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Guía no encontrada.');
    return data;
  }

  async removeGuia(id: string, user: JwtUser) {
    requireAdmin(user);
    const { error, count } = await this.supabase.admin.from('guias_observacion').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new NotFoundException(error.message);
    if (!count) throw new NotFoundException('No se encontró la guía.');
    return { message: 'Guía eliminada.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  REACTIVOS
  // ════════════════════════════════════════════════════════════════════════════

  async createReactivo(guiaId: string, dto: CreateReactivoDto, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('reactivos')
      .insert({
        guia_id: guiaId,
        codigo_reactivo: dto.codigo_reactivo.trim(),
        descripcion: dto.descripcion.trim(),
        peso: dto.peso,
        es_actitud_valor: dto.es_actitud_valor ?? false,
        orden: dto.orden ?? 1,
        ...(dto.criterio ? { criterio: dto.criterio.trim() } : {}),
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  async updateReactivo(id: string, dto: Partial<CreateReactivoDto>, user: JwtUser) {
    requireAdmin(user);
    const { data, error } = await this.supabase.admin
      .from('reactivos')
      .update({ ...dto, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new NotFoundException('Reactivo no encontrado.');
    return data;
  }

  async removeReactivo(id: string, user: JwtUser) {
    requireAdmin(user);
    const { error, count } = await this.supabase.admin.from('reactivos').delete({ count: 'exact' }).eq('id', id);
    if (error) throw new NotFoundException(error.message);
    if (!count) throw new NotFoundException('No se encontró el reactivo.');
    return { message: 'Reactivo eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  IMPORTAR IEC (desde el Excel del estándar)
  // ════════════════════════════════════════════════════════════════════════════

  // ════════════════════════════════════════════════════════════════════════════
  //  BATERÍAS DE PREGUNTAS — contienen las respuestas: solo administradores
  // ════════════════════════════════════════════════════════════════════════════

  private async reactivosVigentes(estandarId: string) {
    const { data: estandar } = await this.supabase.admin
      .from('estandares').select('id').eq('id', estandarId).maybeSingle();
    if (!estandar) throw new NotFoundException('Estándar no encontrado.');
    const { data: guias } = await this.supabase.admin
      .from('guias_observacion').select('id, reactivos ( id, codigo_reactivo, criterio, descripcion )')
      .eq('estandar_id', estandarId).eq('vigente', true);
    return ((guias ?? []) as any[]).flatMap((g) => g.reactivos ?? []) as
      { id: string; codigo_reactivo: string; criterio: string | null; descripcion: string }[];
  }

  async analizarBaterias(estandarId: string, file: Express.Multer.File | undefined, user: JwtUser) {
    requireAdmin(user);
    if (!file || !Object.values(TIPOS_BATERIA).includes(file.mimetype)) {
      throw new BadRequestException('Sube el IEC en PDF o Word (.docx).');
    }
    const reactivos = await this.reactivosVigentes(estandarId);
    if (!reactivos.length) throw new ConflictException('Importa primero el instrumento de evaluación de este estándar.');

    let lineas: string[];
    try {
      lineas = await lineasDeDocumento(file.buffer, file.mimetype);
    } catch {
      throw new BadRequestException('No se pudo leer el archivo. Revisa que no esté dañado ni protegido con contraseña.');
    }
    if (lineas.join('').trim().length < 50) {
      throw new BadRequestException('El documento no tiene texto legible; si está escaneado, captura las preguntas a mano.');
    }

    const { baterias, advertencias } = extraerBaterias(lineas);
    const criterioMayus = (codigo: string) => criterioDe(codigo).toUpperCase();
    const vista = baterias.map((b) => {
      // El código puede variar entre el Excel y el documento; el criterio es el mismo.
      const reactivo = reactivos.find((r) => r.codigo_reactivo === b.codigo_reactivo)
        ?? reactivos.find((r) => (r.criterio || criterioMayus(r.codigo_reactivo)).toUpperCase() === criterioMayus(b.codigo_reactivo));
      if (!reactivo) advertencias.push(`${b.codigo_reactivo}: no existe en el instrumento de este estándar y no se guardará.`);
      return { ...b, titulo: reactivo?.descripcion ?? b.titulo, reactivo_id: reactivo?.id ?? null };
    });
    if (!vista.length) advertencias.push('No se encontraron preguntas en el documento; revisa que sea el IEC con sus cuestionarios.');
    return { baterias: vista, advertencias };
  }

  async listBaterias(estandarId: string, user: JwtUser) {
    requireAdmin(user);
    const reactivos = await this.reactivosVigentes(estandarId);
    const { data, error } = await this.supabase.admin
      .from('reactivo_preguntas').select('reactivo_id, orden, enunciado, opciones, correcta')
      .in('reactivo_id', reactivos.map((r) => r.id)).order('orden');
    if (error) throw new ConflictException(`${error.message}. ¿Ya corriste supabase_comentarios_cliente.sql?`);
    return reactivos
      .map((r) => ({
        reactivo_id: r.id, codigo_reactivo: r.codigo_reactivo, titulo: r.descripcion,
        preguntas: ((data ?? []) as any[]).filter((p) => p.reactivo_id === r.id).map(({ reactivo_id, ...p }) => p),
      }))
      .filter((b) => b.preguntas.length);
  }

  /** Sustituye las preguntas de cada reactivo recibido; los expedientes iniciados conservan su copia. */
  async guardarBaterias(estandarId: string, dto: GuardarBateriasDto, user: JwtUser) {
    requireAdmin(user);
    const validos = new Set((await this.reactivosVigentes(estandarId)).map((r) => r.id));
    for (const b of dto.baterias) {
      if (!validos.has(b.reactivo_id)) throw new ConflictException('Una batería no corresponde al instrumento de este estándar.');
      const sinCorrecta = b.preguntas.find((p) => !p.opciones.some((o) => o.id === p.correcta));
      if (sinCorrecta) throw new ConflictException(`La pregunta «${sinCorrecta.enunciado.slice(0, 60)}» debe tener una respuesta correcta entre sus opciones.`);
      if (new Set(b.preguntas.map((p) => p.orden)).size !== b.preguntas.length) throw new ConflictException('Hay preguntas con el mismo número en una batería.');
    }

    let preguntas = 0;
    for (const b of dto.baterias) {
      const { error: delErr } = await this.supabase.admin.from('reactivo_preguntas').delete().eq('reactivo_id', b.reactivo_id);
      if (delErr) throw new ConflictException(`${delErr.message}. ¿Ya corriste supabase_comentarios_cliente.sql?`);
      if (!b.preguntas.length) continue;
      const { error } = await this.supabase.admin.from('reactivo_preguntas').insert(b.preguntas.map((p) => ({
        reactivo_id: b.reactivo_id, orden: p.orden, enunciado: p.enunciado.trim(), opciones: p.opciones, correcta: p.correcta,
      })));
      if (error) throw new ConflictException(error.message);
      preguntas += b.preguntas.length;
    }
    return { baterias: dto.baterias.length, preguntas };
  }

  async importIec(estandarId: string, dto: ImportIecDto, user: JwtUser) {
    requireAdmin(user);
    const { data: estandar } = await this.supabase.admin
      .from('estandares').select('id').eq('id', estandarId).maybeSingle();
    if (!estandar) throw new NotFoundException('Estándar no encontrado.');

    const { data: actuales } = await this.supabase.admin
      .from('guias_observacion').select('id, orden').eq('estandar_id', estandarId).eq('vigente', true);
    let ordenBase = 0;

    if (dto.replace && actuales?.length) {
      const ids = actuales.map((g: { id: string }) => g.id);
      // Se intenta borrar; si algún reactivo ya se usó para evaluar a un
      // candidato (FK en evaluation_reactivos) se conserva como "no vigente"
      // para no perder el historial de esas evaluaciones.
      const { error: delR } = await this.supabase.admin.from('reactivos').delete().in('guia_id', ids);
      const { error: delG } = delR ? { error: delR } : await this.supabase.admin.from('guias_observacion').delete().in('id', ids);
      if (delR || delG) {
        await this.supabase.admin.from('guias_observacion')
          .update({ vigente: false, updated_at: new Date().toISOString() }).in('id', ids);
      }
    } else if (actuales?.length) {
      ordenBase = Math.max(...actuales.map((g: { orden: number }) => g.orden ?? 0));
    }

    let guiasCreadas = 0;
    let reactivosCreados = 0;
    for (const [i, inst] of dto.instrumentos.entries()) {
      const { data: guia, error } = await this.supabase.admin
        .from('guias_observacion')
        .insert({
          estandar_id: estandarId,
          titulo: inst.titulo.trim(),
          orden: ordenBase + i + 1,
          tipo: inst.tipo,
          producto: inst.tipo === 'lista_cotejo' ? (inst.producto?.trim() || inst.titulo.trim()) : null,
          elemento: inst.elemento ?? null,
        })
        .select('id')
        .single();
      if (error || !guia) {
        throw new ConflictException(
          `No se pudo crear "${inst.titulo}": ${error?.message ?? 'error desconocido'}. ¿Ya corriste supabase_proceso_simplificado.sql?`,
        );
      }
      guiasCreadas++;

      const rows = inst.reactivos.map((r, j) => ({
        guia_id: guia.id,
        codigo_reactivo: r.codigo_reactivo.trim(),
        descripcion: r.descripcion.trim(),
        peso: r.peso,
        criterio: r.criterio?.trim() || null,
        es_actitud_valor: r.es_actitud_valor ?? /^AHV/i.test(r.criterio ?? ''),
        orden: j + 1,
      }));
      const { error: rErr } = await this.supabase.admin.from('reactivos').insert(rows);
      if (rErr) throw new ConflictException(`No se pudieron guardar los reactivos de "${inst.titulo}": ${rErr.message}`);
      reactivosCreados += rows.length;
    }

    if (dto.retroalimentacion && Object.keys(dto.retroalimentacion).length) {
      const { error: retroErr } = await this.supabase.admin.from('estandares')
        .update({ retroalimentacion: dto.retroalimentacion, updated_at: new Date().toISOString() })
        .eq('id', estandarId);
      if (retroErr) throw new ConflictException(`No se pudo guardar la retroalimentación: ${retroErr.message}. ¿Ya corriste supabase_formatos_conocer.sql?`);
    }

    return { guias: guiasCreadas, reactivos: reactivosCreados };
  }
}
