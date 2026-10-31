import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateEstandarDto } from './dto/create-estandar.dto';
import { CreateGuiaDto } from './dto/create-guia.dto';
import { CreateReactivoDto } from './dto/create-reactivo.dto';
import { ImportIecDto } from './dto/import-iec.dto';

type JwtUser = { id: string; role: string };

@Injectable()
export class EstandaresService {
  constructor(private readonly supabase: SupabaseService) {}

  private requireAdmin(user: JwtUser) {
    if (!['SUPER_ADMIN', 'ADMIN'].includes(user.role)) {
      throw new ForbiddenException('No tienes permisos para esta acción.');
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  ESTÁNDARES
  // ════════════════════════════════════════════════════════════════════════════

  async list(search?: string) {
    let q = this.supabase.admin
      .from('estandares')
      .select('*')
      .order('codigo');
    if (search) q = q.or(`codigo.ilike.%${search}%,nombre.ilike.%${search}%`);
    const { data, error } = await q;
    if (error) throw new NotFoundException(error.message);
    return data ?? [];
  }

  /** Catálogo público: solo vigentes y sin guías/reactivos (no requiere sesión). */
  async listPublic() {
    const { data, error } = await this.supabase.admin
      .from('estandares')
      .select('id, codigo, nombre, categoria, version, vigente')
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
    this.requireAdmin(user);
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
    this.requireAdmin(user);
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
    this.requireAdmin(user);
    const { error } = await this.supabase.admin.from('estandares').delete().eq('id', id);
    if (error) throw new NotFoundException(error.message);
    return { message: 'Estándar eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  GUÍAS DE OBSERVACIÓN
  // ════════════════════════════════════════════════════════════════════════════

  async createGuia(estandarId: string, dto: CreateGuiaDto, user: JwtUser) {
    this.requireAdmin(user);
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
      })
      .select('*')
      .single();
    if (error) throw new ConflictException(error.message);
    return data;
  }

  async updateGuia(id: string, dto: Partial<CreateGuiaDto>, user: JwtUser) {
    this.requireAdmin(user);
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
    this.requireAdmin(user);
    const { error } = await this.supabase.admin.from('guias_observacion').delete().eq('id', id);
    if (error) throw new NotFoundException(error.message);
    return { message: 'Guía eliminada.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  REACTIVOS
  // ════════════════════════════════════════════════════════════════════════════

  async createReactivo(guiaId: string, dto: CreateReactivoDto, user: JwtUser) {
    this.requireAdmin(user);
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
    this.requireAdmin(user);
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
    this.requireAdmin(user);
    const { error } = await this.supabase.admin.from('reactivos').delete().eq('id', id);
    if (error) throw new NotFoundException(error.message);
    return { message: 'Reactivo eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  IMPORTAR IEC (desde el Excel del estándar)
  // ════════════════════════════════════════════════════════════════════════════

  async importIec(estandarId: string, dto: ImportIecDto, user: JwtUser) {
    this.requireAdmin(user);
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
