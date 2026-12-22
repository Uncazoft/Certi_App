import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { SupabaseService } from '../supabase/supabase.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateFichaRegistroDto } from './dto/create-ficha-registro.dto';
import { UbicacionesService } from '../ubicaciones/ubicaciones.service';
import { ADMIN_ROLES } from '../common/roles';
import { exigirDocumentos } from '../documents/documentos-requeridos';

const TIPOS_DISCAPACIDAD = ['discapacidadMotriz', 'discapacidadVisual', 'discapacidadAuditiva',
  'discapacidadLenguaje', 'discapacidadIntelectual', 'discapacidadOtras'];

/** Reglas que el formulario también aplica; devuelve el mensaje del primer error o null. */
export function validarFicha(f: Record<string, any>, hoy = new Date().toISOString().slice(0, 10)): string | null {
  const fecha = String(f['fechaNacimiento'] ?? '');
  if (fecha && (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy || fecha < '1900-01-01')) {
    return 'La fecha de nacimiento no es válida: no puede ser futura. Revisa tu CURP.';
  }
  if (f['cuentaCertificacion'] === 'Sí' && !String(f['cualesCertificaciones'] ?? '').trim()) {
    return 'Escribe cuáles certificaciones tienes.';
  }
  if (f['tieneDiscapacidad'] === 'Sí' && !TIPOS_DISCAPACIDAD.some(k => f[k] === true)) {
    return 'Marca al menos un tipo de discapacidad.';
  }
  return null;
}

@Injectable()
export class FichaRegistroService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationsService,
    private readonly ubicaciones: UbicacionesService,
  ) {}

  // ──────────────────────────────────────────────────────────────────────────
  // CREATE — el candidato envía una nueva ficha para un estándar
  // ──────────────────────────────────────────────────────────────────────────
  async create(userId: string, dto: CreateFichaRegistroDto) {
    const client = this.supabase.admin;

    // 0. Sin sus documentos obligatorios (INE, CURP y foto) subidos no se envía la ficha.
    await exigirDocumentos(client, userId, 'subidos');
    const errorFicha = validarFicha(dto.form_data ?? {});
    if (errorFicha) throw new BadRequestException(errorFicha);

    // 1. Verificar que el estándar existe (snapshot de código/nombre para el PDF)
    const { data: estandar, error: estandarErr } = await client
      .from('estandares')
      .select('id, codigo, nombre')
      .eq('id', dto.estandar_id)
      .single();

    if (estandarErr || !estandar) {
      throw new NotFoundException('Estándar no encontrado.');
    }

    // 2. Insertar la ficha
    // La tabla real no tiene UNIQUE(user_id, estandar_id) a nivel de BD, así
    // que la regla de negocio "una ficha por estándar" se valida aquí.
    const { data: existing } = await client
      .from('fichas_registro')
      .select('id, status')
      .eq('user_id', userId)
      .eq('estandar_id', estandar.id)
      .maybeSingle();
    // Una ficha rechazada se corrige: se reenvía sobre la misma fila.
    if (existing && existing.status !== 'rechazada') {
      throw new ConflictException('Ya tienes una ficha registrada para este estándar.');
    }

    // status real: 'borrador' | 'enviada' | 'validada' | 'rechazada' (NOT NULL,
    // sin default) — se envía directo en 'enviada' porque el candidato la
    // manda de una vez desde el formulario.
    // El CP debe existir; con datos de Sepomex, municipio y entidad salen de ahí.
    const { form: formData, oficial } = await this.ubicaciones.alinearDomicilio(dto.form_data);

    const fields = {
      estandar_codigo: estandar.codigo,
      estandar_nombre: estandar.nombre,
      form_data: formData,
      status: 'enviada',
      submitted_at: new Date().toISOString(),
    };
    const { data, error } = existing
      ? await client
          .from('fichas_registro')
          .update({ ...fields, motivo_rechazo: null, validated_by: null, validated_at: null })
          .eq('id', existing.id)
          .select('*')
          .single()
      : await client
          .from('fichas_registro')
          .insert({ user_id: userId, estandar_id: estandar.id, ...fields })
          .select('*')
          .single();

    if (error) {
      throw new InternalServerErrorException('No se pudo guardar la ficha de registro: ' + error.message);
    }

    if (oficial) await this.ubicaciones.guardarColonia(oficial, String(formData['colonia'] ?? ''), userId);

    // 3. Backfill best-effort del CURP en users (solo si aún no lo tenía)
    const curp = (dto.form_data as any)?.curp;
    if (curp && typeof curp === 'string') {
      await client
        .from('users')
        .update({ curp: curp.toUpperCase() })
        .eq('id', userId)
        .is('curp', null);
    }

    // Folio interno del registro general: uno por candidato, sin importar cuántas fichas llene.
    await client
      .from('users')
      .update({ folio_interno: `CAND-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}` })
      .eq('id', userId)
      .is('folio_interno', null);

    // 4. Notificar a los admins (best-effort, nunca rompe el submit)
    const { data: requester } = await client
      .from('users')
      .select('full_name')
      .eq('id', userId)
      .single();

    await this.notifications.notifyAdmins({
      type: 'FICHA_REGISTRO_SUBMITTED',
      title: 'Nueva ficha de registro',
      message: `${requester?.full_name ?? 'Un candidato'} envió su ficha de registro para el estándar ${estandar.codigo} - ${estandar.nombre}.`,
      payload: {
        ficha_id: data.id,
        user_id: userId,
        full_name: requester?.full_name ?? null,
        estandar_codigo: estandar.codigo,
        estandar_nombre: estandar.nombre,
      },
    });

    return data;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // GET mis fichas
  // ──────────────────────────────────────────────────────────────────────────
  async findMine(userId: string) {
    const { data, error } = await this.supabase.admin
      .from('fichas_registro')
      .select('*, users!user_id ( folio_interno )')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw new InternalServerErrorException(error.message);
    return data ?? [];
  }

  // ──────────────────────────────────────────────────────────────────────────
  // GET una ficha — dueño o admin
  // ──────────────────────────────────────────────────────────────────────────
  async findOne(id: string, requester: { id: string; role: string }) {
    const { data, error } = await this.supabase.admin
      .from('fichas_registro')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) throw new NotFoundException('Ficha no encontrada.');

    const isAdmin = ADMIN_ROLES.includes(requester.role);
    if (!isAdmin && data.user_id !== requester.id) {
      throw new ForbiddenException('No tienes acceso a esta ficha.');
    }

    return data;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // GET todas las fichas con datos del candidato — vista admin "Solicitudes"
  // ──────────────────────────────────────────────────────────────────────────
  async findAllWithParticipant(requester: { id: string; role: string }) {
    this.requireAdmin(requester.role);

    const { data, error } = await this.supabase.admin
      .from('fichas_registro')
      .select('id, user_id, estandar_id, estandar_codigo, estandar_nombre, status, submitted_at, created_at, motivo_rechazo, users!user_id ( full_name, email, folio_interno )')
      .order('submitted_at', { ascending: false });

    if (error) {
      // 42703: falta una columna, normalmente por una migración sin correr.
      throw new InternalServerErrorException(error.code === '42703'
        ? `${error.message}. ¿Ya corriste supabase_formatos_conocer.sql y supabase_documentos_evaluador_encuestas.sql?`
        : error.message);
    }
    return data ?? [];
  }

  // ──────────────────────────────────────────────────────────────────────────
  // PATCH estado de una ficha — solo admin
  // ──────────────────────────────────────────────────────────────────────────
  async updateStatus(id: string, status: 'validada' | 'rechazada', requester: { id: string; role: string }, motivo?: string) {
    this.requireAdmin(requester.role);
    if (status === 'rechazada' && !motivo?.trim()) {
      throw new BadRequestException('Indica el motivo del rechazo para que el candidato pueda corregir su ficha.');
    }

    const { data, error } = await this.supabase.admin
      .from('fichas_registro')
      .update({
        status,
        motivo_rechazo: status === 'rechazada' ? motivo!.trim() : null,
        validated_by: requester.id,
        validated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error || !data) throw new NotFoundException('Ficha no encontrada.');
    return data;
  }

  private requireAdmin(role: string) {
    if (!ADMIN_ROLES.includes(role)) {
      throw new ForbiddenException('Se requiere rol de administrador.');
    }
  }
}
