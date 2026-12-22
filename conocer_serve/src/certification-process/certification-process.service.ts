import { tncConcluidos } from './tnc-concluido';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException, BadRequestException, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ParticipantsService } from '../participants/participants.service';
import { CertificationsService } from '../certifications/certifications.service';
import { SolicitudesService } from '../solicitudes/solicitudes.service';
import { CreateProcessDto } from './dto/create-process.dto';
import { FormarGrupoDto } from './dto/formar-grupo.dto';
import { DeleteGroupDto } from './dto/delete-group.dto';
import { MoverGrupoDto, InscripcionDto } from './dto/lote-grupo.dto';
import { Limitador } from '../common/limitador';
import { faltaFuncion } from '../common/red';
import { canTransition, accesoEtapa } from './process-rules';
import { ADMIN_ROLES, requireAdmin } from '../common/roles';
import { NotificationsService } from '../notifications/notifications.service';
import { exigirDocumentos } from '../documents/documentos-requeridos';

const AUTOEVALUACION = 'Un evaluador no puede evaluarse a sí mismo: asigna a otro evaluador.';

/** Resultado por expediente de una acción en lote. */
export interface ResultadoLote { process_id: string; folio?: string; ok: boolean; error?: string }

/** Intentos de código por candidato: frena adivinar códigos. */
const limiteCodigo = new Limitador(10, 5 * 60_000, 'Probaste muchos códigos seguidos. Espera unos minutos e intenta de nuevo.');

/** Expedientes que ya no se mueven ni se suspenden. */
const CERRADOS_LOTE = ['CIERRE', 'CANCELADO'];

export interface FormarGrupoResultItem {
  ficha_id: string;
  ok: boolean;
  process_id?: string;
  folio?: string;
  group_id?: string | null;
  error?: string;
}

export type JwtUser = { id: string; role: string; email: string };

const ENTITY = 'certification_processes';
/** Etapas que el candidato ve siempre, sin permiso del evaluador. */
export const ALWAYS_VISIBLE_STAGES = ['DERECHOS_OBLIGACIONES'];

/**
 * Expediente formal del candidato (certification_processes +
 * certification_process_stages). Solo se crea cuando la solicitud ya está
 * APROBADA, tiene curso asignado, y el evaluador fue re-validado en backend
 * (nunca se confía en lo que ya se mostró en el frontend).
 */
@Injectable()
export class CertificationProcessService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly auditLogs: AuditLogsService,
    private readonly participants: ParticipantsService,
    private readonly certifications: CertificationsService,
    private readonly solicitudes: SolicitudesService,
    // Opcional para que el servicio también se construya sin ella (p. ej. en pruebas).
    @Optional() private readonly notifications?: NotificationsService,
  ) {}


  // ════════════════════════════════════════════════════════════════════════
  //  EVALUADORES CALIFICADOS (para la pantalla de selección)
  // ════════════════════════════════════════════════════════════════════════

  async getQualifiedEvaluators(estandarId: string, user: JwtUser) {
    requireAdmin(user);
    return this.certifications.getQualifiedEvaluators(estandarId);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CREAR EL PROCESO
  // ════════════════════════════════════════════════════════════════════════

  async create(dto: CreateProcessDto, user: JwtUser) {
    requireAdmin(user);

    const { data: application, error: appErr } = await this.supabase.admin
      .from('course_applications')
      .select('id, participant_id, estandar_id, course_id, group_id, status')
      .eq('id', dto.application_id)
      .single();
    if (appErr || !application) throw new NotFoundException('Solicitud no encontrada.');
    if (application.status !== 'aprobada') {
      throw new ConflictException('Solo una solicitud aprobada puede convertirse en proceso de certificación.');
    }
    if (!application.course_id) {
      throw new ConflictException('Primero debes preparar la solicitud con un curso (y grupo, si aplica).');
    }

    const { data: existingProcess } = await this.supabase.admin
      .from('certification_processes').select('id').eq('application_id', dto.application_id).maybeSingle();
    if (existingProcess) {
      throw new ConflictException('Esta solicitud ya tiene un proceso de certificación.');
    }

    // Re-validación server-side de la regla completa de evaluador calificado
    // — nunca confiar solo en lo que ya filtró el frontend.
    await this.certifications.assertEvaluatorQualified(dto.evaluator_id, application.estandar_id);
    await this.exigirEvaluadorAjeno(application.participant_id, dto.evaluator_id);

    // Nadie entra a un grupo sin sus documentos obligatorios validados por la administración.
    const { data: candidato } = await this.supabase.admin
      .from('participants').select('user_id, full_name').eq('id', application.participant_id).maybeSingle();
    if (candidato?.user_id) {
      await exigirDocumentos(this.supabase.admin, candidato.user_id, 'validados', `A ${candidato.full_name ?? 'este candidato'} le falta`);
    }

    const { data: estandar } = await this.supabase.admin
      .from('estandares').select('codigo, nombre').eq('id', application.estandar_id).single();

    const folio = await this.generateUniqueFolio(estandar?.codigo ?? 'PROC');

    const { data: process, error } = await this.supabase.admin
      .from('certification_processes')
      .insert({
        folio,
        application_id: application.id,
        participant_id: application.participant_id,
        estandar_id: application.estandar_id,
        course_id: application.course_id,
        group_id: application.group_id ?? null,
        evaluator_id: dto.evaluator_id,
        status: 'PREPARACION',
      })
      .select('*')
      .single();
    if (error || !process) throw new ConflictException(error?.message ?? 'No se pudo crear el proceso.');

    // Genera TODAS las etapas del catálogo — nunca se agregan/quitan después.
    const { data: catalog } = await this.supabase.admin
      .from('certification_stage_catalog')
      .select('code, stage_order')
      .eq('is_active', true)
      .order('stage_order', { ascending: true });

    if (catalog?.length) {
      const stageRows = catalog.map((s: { code: string }) => ({
        process_id: process.id,
        stage_code: s.code,
        status: 'pending',
      }));
      // La base puede haber creado ya etapas al insertar el proceso: solo se agregan las que falten.
      const { error: stagesErr } = await this.supabase.admin
        .from('certification_process_stages')
        .upsert(stageRows, { onConflict: 'process_id,stage_code', ignoreDuplicates: true });
      if (stagesErr) {
        // Sin etapas el expediente no se puede operar: no se deja a medias.
        await this.supabase.admin.from('certification_processes').delete().eq('id', process.id);
        throw new ConflictException(`No se pudieron crear las etapas del proceso: ${stagesErr.message}`);
      }
    }

    await this.auditLogs.log({
      user_id: user.id,
      action: 'EVALUADOR_ASIGNADO',
      entity: ENTITY,
      entityid: process.id,
      metadata: { evaluator_id: dto.evaluator_id, application_id: application.id },
    });
    await this.auditLogs.log({
      user_id: user.id,
      action: 'CERTIFICATION_PROCESS_CREADO',
      entity: ENTITY,
      entityid: process.id,
      metadata: { folio, estandar_id: application.estandar_id },
    });

    return this.getOne(process.id, user);
  }

  // ════════════════════════════════════════════════════════════════════════
  //  FORMAR GRUPO — acción compuesta del admin: a partir de fichas de
  //  registro ya validadas, crea/adopta la solicitud de cada candidato, la
  //  aprueba con el curso/grupo elegido y de inmediato le asigna el
  //  evaluador. Reemplaza abrir la solicitud de cada candidato una por una.
  // ════════════════════════════════════════════════════════════════════════

  async formarGrupo(dto: FormarGrupoDto, user: JwtUser): Promise<FormarGrupoResultItem[]> {
    requireAdmin(user);

    // Se valida una sola vez para todo el grupo — si el evaluador no
    // califica, no tiene sentido seguir candidato por candidato.
    await this.certifications.assertEvaluatorQualified(dto.evaluator_id, dto.estandar_id);
    const { groupId, creado } = await this.resolverGrupoParaFormar(dto, user);

    const results: FormarGrupoResultItem[] = [];
    for (const fichaId of dto.ficha_ids) {
      try {
        const application = await this.solicitudes.createFromFicha(
          { ficha_id: fichaId, course_id: dto.course_id, group_id: groupId ?? undefined },
          user,
        );
        let process;
        try {
          process = await this.create({ application_id: application.id, evaluator_id: dto.evaluator_id }, user);
        } catch (e) {
          // Sin expediente, la solicitud no se queda apuntando a este grupo (impediría borrarlo
          // y un reintento en otro grupo dejaría el expediente en el equivocado).
          await this.supabase.admin.from('course_applications').update({ group_id: null }).eq('id', application.id);
          throw e;
        }
        results.push({ ficha_id: fichaId, ok: true, process_id: process.id, folio: process.folio, group_id: groupId });
      } catch (err: any) {
        results.push({
          ficha_id: fichaId,
          ok: false,
          error: err?.message ?? 'No se pudo formar el grupo para esta ficha.',
        });
      }
    }
    // Un solo aviso al evaluador por grupo formado, con el total de candidatos nuevos.
    const nuevos = results.filter((x) => x.ok).length;
    // Un grupo recién creado sin ningún candidato no se queda vacío.
    if (creado && groupId && !nuevos) {
      // Las solicitudes de los intentos fallidos apuntan al grupo: se liberan antes de borrarlo.
      await this.supabase.admin.from('course_applications').update({ group_id: null }).eq('group_id', groupId);
      await this.supabase.admin.from('groups').delete().eq('id', groupId);
    }
    if (nuevos) {
      const { data: est } = await this.supabase.admin.from('estandares').select('codigo, nombre').eq('id', dto.estandar_id).maybeSingle();
      await this.notifications?.notifyUser(dto.evaluator_id, {
        type: 'PROCESO',
        title: nuevos === 1 ? 'Tienes un candidato nuevo' : `Tienes ${nuevos} candidatos nuevos`,
        message: `La administración te asignó ${nuevos === 1 ? 'un candidato' : `${nuevos} candidatos`} de ${est?.codigo ?? 'un estándar'}${est?.nombre ? ' · ' + est.nombre : ''}. Revisa sus expedientes en Mis Procesos.`,
        payload: { tab: 'mis-procesos', process_ids: results.filter((x) => x.ok).map((x: any) => x.process_id) },
      });
    }
    return results;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  ACCIONES EN LOTE DESDE "PARTICIPANTES" DEL GRUPO (solo administración)
  //  Cada expediente se procesa por separado: si uno falla, los demás siguen,
  //  y se devuelve el resultado de cada uno.
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Mueve expedientes a otro grupo del mismo estándar. Conserva todo el
   * avance; si el grupo destino tiene otro evaluador, el expediente pasa a él
   * (debe estar calificado) y se le avisa.
   */
  async moverDeGrupo(dto: MoverGrupoDto, user: JwtUser): Promise<ResultadoLote[]> {
    requireAdmin(user);
    const { data: destino } = await this.supabase.admin
      .from('groups').select('id, name, course_id, evaluator_id, capacity, archivado_at, courses ( estandar_id )')
      .eq('id', dto.group_id).maybeSingle<{
        id: string; name: string; course_id: string; evaluator_id: string | null; capacity: number | null;
        archivado_at: string | null; courses: { estandar_id: string } | null;
      }>();
    if (!destino) throw new NotFoundException('Grupo destino no encontrado.');
    if (destino.archivado_at) throw new ConflictException('El grupo destino está archivado.');
    const forzado = !!dto.forzar_cupo;
    if (forzado && !dto.motivo?.trim()) throw new BadRequestException('Para rebasar el cupo escribe el motivo.');

    const { data: procesos, error } = await this.supabase.admin
      .from('certification_processes')
      .select('id, folio, status, course_id, estandar_id, evaluator_id, group_id, participant_id')
      .in('id', dto.process_ids);
    if (error) throw new ConflictException(error.message);
    const porId = new Map((procesos ?? []).map((p: any) => [p.id as string, p]));

    if (destino.capacity && !forzado) {
      const { count } = await this.supabase.admin
        .from('certification_processes').select('id', { count: 'exact', head: true })
        .eq('group_id', destino.id).neq('status', 'CANCELADO');
      const entran = (procesos ?? []).filter((p: any) => p.group_id !== destino.id && !CERRADOS_LOTE.includes(p.status)).length;
      const libres = destino.capacity - (count ?? 0);
      if (entran > libres) {
        throw new ConflictException(`El grupo "${destino.name}" solo tiene ${Math.max(0, libres)} lugar(es) libre(s) y quieres mover ${entran}. Puedes rebasar el cupo indicando el motivo.`);
      }
    }
    if (destino.evaluator_id && destino.courses?.estandar_id) {
      await this.certifications.assertEvaluatorQualified(destino.evaluator_id, destino.courses.estandar_id);
    }

    const resultados: ResultadoLote[] = [];
    const nuevosParaEvaluador: string[] = [];
    for (const id of dto.process_ids) {
      const p = porId.get(id);
      const falla = (error: string) => resultados.push({ process_id: id, folio: p?.folio, ok: false, error });
      if (!p) { falla('Expediente no encontrado.'); continue; }
      if (p.group_id === destino.id) { falla('Ya está en ese grupo.'); continue; }
      if (CERRADOS_LOTE.includes(p.status)) { falla('El expediente está cerrado o cancelado.'); continue; }
      if (p.course_id !== destino.course_id) { falla('El grupo destino es de otro estándar.'); continue; }

      const evaluador = destino.evaluator_id ?? p.evaluator_id;
      if (evaluador !== p.evaluator_id && await this.esSuCandidato(p.participant_id, evaluador)) {
        falla(AUTOEVALUACION); continue;
      }
      const { error: upErr } = await this.supabase.admin
        .from('certification_processes').update({ group_id: destino.id, evaluator_id: evaluador }).eq('id', id);
      if (upErr) { falla(upErr.message); continue; }
      if (evaluador !== p.evaluator_id) nuevosParaEvaluador.push(id);
      await this.auditLogs.log({
        user_id: user.id, action: 'GRUPO_CAMBIADO', entity: ENTITY, entityid: id,
        old_data: { group_id: p.group_id, evaluator_id: p.evaluator_id },
        metadata: { group_id: destino.id, evaluator_id: evaluador, cupo_rebasado: forzado, motivo: dto.motivo?.trim() || null },
      });
      resultados.push({ process_id: id, folio: p.folio, ok: true });
    }

    if (nuevosParaEvaluador.length && destino.evaluator_id) {
      const n = nuevosParaEvaluador.length;
      await this.notifications?.notifyUser(destino.evaluator_id, {
        type: 'PROCESO',
        title: n === 1 ? 'Tienes un candidato nuevo' : `Tienes ${n} candidatos nuevos`,
        message: `La administración movió ${n === 1 ? 'un candidato' : `${n} candidatos`} a tu grupo "${destino.name}". Conservan todo su avance.`,
        payload: { tab: 'mis-procesos', process_ids: nuevosParaEvaluador },
      });
    }
    return resultados;
  }

  /**
   * Suspende o reactiva la inscripción. Un expediente suspendido conserva
   * todo, pero no aparece en "Te toca" ni recibe recordatorios.
   */
  async cambiarInscripcion(dto: InscripcionDto, user: JwtUser): Promise<ResultadoLote[]> {
    requireAdmin(user);
    const suspender = dto.estado === 'suspendida';
    if (suspender && !dto.motivo?.trim()) throw new BadRequestException('Escribe el motivo de la suspensión.');

    const { data: procesos, error } = await this.supabase.admin
      .from('certification_processes').select('id, folio, status, inscripcion_estado').in('id', dto.process_ids);
    if (error) throw new ConflictException(error.message);
    const porId = new Map((procesos ?? []).map((p: any) => [p.id as string, p]));

    const resultados: ResultadoLote[] = [];
    for (const id of dto.process_ids) {
      const p = porId.get(id);
      const falla = (error: string) => resultados.push({ process_id: id, folio: p?.folio, ok: false, error });
      if (!p) { falla('Expediente no encontrado.'); continue; }
      if (CERRADOS_LOTE.includes(p.status)) { falla('El expediente está cerrado o cancelado.'); continue; }
      if ((p.inscripcion_estado ?? 'activa') === dto.estado) { falla(suspender ? 'Ya estaba suspendido.' : 'Ya estaba activo.'); continue; }

      const { error: upErr } = await this.supabase.admin.from('certification_processes').update({
        inscripcion_estado: dto.estado,
        suspendido_motivo: suspender ? dto.motivo!.trim() : null,
        suspendido_at: suspender ? new Date().toISOString() : null,
      }).eq('id', id);
      if (upErr) { falla(upErr.message); continue; }
      await this.auditLogs.log({
        user_id: user.id, action: suspender ? 'INSCRIPCION_SUSPENDIDA' : 'INSCRIPCION_REACTIVADA', entity: ENTITY, entityid: id,
        metadata: { motivo: dto.motivo?.trim() || null },
      });
      resultados.push({ process_id: id, folio: p.folio, ok: true });
    }
    return resultados;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  UNIRSE A UN GRUPO CON CÓDIGO (candidato; Moodle: enrol_self)
  // ════════════════════════════════════════════════════════════════════════

  /** Grupo abierto con ese código, o el motivo por el que no se puede entrar. */
  private async grupoPorCodigo(codigo: string) {
    const { data: g } = await this.supabase.admin
      .from('groups')
      .select('id, name, course_id, evaluator_id, capacity, archivado_at, sede, modalidad, horario, start_date, end_date, inscripcion_abierta, inscripcion_desde, inscripcion_hasta, courses ( estandar_id, code, name ), users ( full_name )')
      .eq('clave_inscripcion', codigo.trim().toUpperCase()).maybeSingle<Record<string, any>>();
    if (!g) throw new NotFoundException('No encontramos un grupo con ese código. Revisa que esté bien escrito.');
    if (g.archivado_at || !g.inscripcion_abierta) throw new ConflictException('Este grupo no está recibiendo inscripciones.');
    const ahora = Date.now();
    const dia = (f: string) => new Date(f).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
    if (g.inscripcion_desde && Date.parse(g.inscripcion_desde) > ahora) throw new ConflictException(`La inscripción a este grupo abre el ${dia(g.inscripcion_desde)}.`);
    if (g.inscripcion_hasta && Date.parse(g.inscripcion_hasta) < ahora) throw new ConflictException(`La inscripción a este grupo cerró el ${dia(g.inscripcion_hasta)}.`);
    if (!g.evaluator_id) throw new ConflictException('Este grupo aún no tiene evaluador. Avisa a la administración.');
    let libres: number | null = null;
    if (g.capacity) {
      const { count } = await this.supabase.admin.from('certification_processes')
        .select('id', { count: 'exact', head: true }).eq('group_id', g.id).neq('status', 'CANCELADO');
      libres = Math.max(0, g.capacity - (count ?? 0));
    }
    return { g, libres };
  }

  /** Ficha validada del candidato para el estándar del grupo, o el motivo por el que no puede unirse. */
  private async fichaParaGrupo(user: JwtUser, estandarId: string, codigoEc: string): Promise<{ fichaId: string | null; motivo: string | null }> {
    const { data: fichas } = await this.supabase.admin
      .from('fichas_registro').select('id, status').eq('user_id', user.id).eq('estandar_id', estandarId);
    const validada = (fichas ?? []).find((f: { status: string }) => f.status === 'validada');
    if (!validada) {
      return { fichaId: null, motivo: (fichas ?? []).length
        ? `Tu ficha de registro de ${codigoEc} aún no está validada. Cuando la validen podrás unirte.`
        : `Primero llena tu ficha de registro de ${codigoEc}; cuando la validen podrás unirte con este código.` };
    }
    const { data: part } = await this.supabase.admin.from('participants').select('id').eq('user_id', user.id).maybeSingle();
    if (part) {
      const { data: abiertos, error } = await this.supabase.admin.from('certification_processes')
        .select('id, status').eq('participant_id', part.id).eq('estandar_id', estandarId).not('status', 'in', '(CANCELADO,CIERRE)');
      if (error) throw new ConflictException(error.message);
      // QA-0188: un "todavía no competente" ratificado ya concluyó; puede volver a evaluarse en otro grupo.
      const concluidos = await tncConcluidos(this.supabase.admin,
        (abiertos ?? []).filter((x) => x.status === 'AUN_NO_COMPETENTE').map((x) => x.id as string));
      if ((abiertos ?? []).some((x) => !concluidos.has(x.id))) return { fichaId: null, motivo: `Ya tienes un proceso de ${codigoEc} en curso.` };
    }
    return { fichaId: validada.id, motivo: null };
  }

  async vistaPreviaCodigo(user: JwtUser, codigo: string) {
    if (user.role !== 'CANDIDATO') throw new ForbiddenException('Solo un candidato puede unirse a un grupo con código.');
    limiteCodigo.registrar(user.id);
    const { g, libres } = await this.grupoPorCodigo(codigo);
    const { motivo } = await this.fichaParaGrupo(user, g.courses?.estandar_id, g.courses?.code ?? 'este estándar');
    return {
      grupo: {
        nombre: g.name, estandar: g.courses?.name ?? g.courses?.code ?? null, sede: g.sede, modalidad: g.modalidad, horario: g.horario,
        inicio: g.start_date, fin: g.end_date, evaluador: g.users?.full_name ?? null,
      },
      lleno: libres === 0,
      motivo: motivo ?? (libres === 0 ? 'Este grupo ya está completo.' : null),
    };
  }

  async unirseConCodigo(user: JwtUser, codigo: string) {
    if (user.role !== 'CANDIDATO') throw new ForbiddenException('Solo un candidato puede unirse a un grupo con código.');
    limiteCodigo.registrar(user.id);
    // shortcut: el cupo se revisa antes de crear; dos inscripciones al mismo segundo podrían rebasarlo por uno.
    const { g, libres } = await this.grupoPorCodigo(codigo);
    if (libres === 0) throw new ConflictException('Este grupo ya está completo.');
    // Antes de tocar nada: con un mensaje dirigido a él, no al administrador.
    await exigirDocumentos(this.supabase.admin, user.id, 'validados', 'Para unirte a un grupo falta');
    const { fichaId, motivo } = await this.fichaParaGrupo(user, g.courses?.estandar_id, g.courses?.code ?? 'este estándar');
    if (!fichaId) throw new ConflictException(motivo ?? 'No puedes unirte a este grupo.');

    // Acción del sistema en nombre del candidato: el código, la ficha propia y
    // el cupo ya se validaron; createFromFicha y create siguen validando la
    // ficha, el curso y que el evaluador del grupo esté calificado.
    const sistema: JwtUser = { ...user, role: 'ADMIN' };
    const solicitud = await this.solicitudes.createFromFicha({ ficha_id: fichaId, course_id: g.course_id, group_id: g.id }, sistema);
    const proceso = await this.create({ application_id: solicitud.id, evaluator_id: g.evaluator_id }, sistema);

    await this.auditLogs.log({
      user_id: user.id, action: 'INSCRIPCION_POR_CODIGO', entity: ENTITY, entityid: proceso.id,
      metadata: { group_id: g.id, ficha_id: fichaId },
    });
    await this.notifications?.notifyUser(g.evaluator_id, {
      type: 'PROCESO', title: 'Un candidato se unió a tu grupo',
      message: `Un candidato se unió con código a "${g.name}". Revisa su expediente en Mis Procesos.`,
      payload: { tab: 'mis-procesos', process_ids: [proceso.id] },
    });
    await this.notifications?.notifyUser(user.id, {
      type: 'PROCESO', title: `Bienvenido a ${g.name}`,
      message: `Ya eres parte del grupo ${g.name}${g.sede ? ' (' + g.sede + ')' : ''}. Tu primer paso es leer y aceptar tus derechos y obligaciones.`,
      payload: { tab: 'mi-certificacion', exp: proceso.id },
    });
    return { process_id: proceso.id, folio: proceso.folio, grupo: g.name };
  }

  /**
   * Grupo al que entran los candidatos al formar: uno existente (mismo curso,
   * no archivado, mismo evaluador y con cupo) o uno nuevo con los datos dados.
   * Sin ninguno de los dos, los expedientes quedan sin grupo (como antes).
   */
  private async resolverGrupoParaFormar(dto: FormarGrupoDto, user: JwtUser): Promise<{ groupId: string | null; creado: boolean }> {
    const n = dto.ficha_ids.length;
    if (dto.group_id && dto.nuevo_grupo) {
      throw new BadRequestException('Elige un grupo existente o crea uno nuevo, no ambos.');
    }

    if (dto.group_id) {
      const { data: g } = await this.supabase.admin
        .from('groups').select('id, course_id, evaluator_id, capacity, archivado_at')
        .eq('id', dto.group_id).maybeSingle<{ id: string; course_id: string; evaluator_id: string | null; capacity: number | null; archivado_at: string | null }>();
      if (!g) throw new NotFoundException('Grupo no encontrado.');
      if (g.archivado_at) throw new ConflictException('Ese grupo está archivado: desarchívalo o elige otro.');
      if (g.course_id !== dto.course_id) throw new ConflictException('Ese grupo es de otro estándar.');
      if (g.evaluator_id && g.evaluator_id !== dto.evaluator_id) {
        throw new ConflictException('Ese grupo tiene otro evaluador. Elige al evaluador del grupo o forma un grupo nuevo.');
      }
      if (g.capacity) {
        const { count } = await this.supabase.admin
          .from('certification_processes').select('id', { count: 'exact', head: true })
          .eq('group_id', g.id).neq('status', 'CANCELADO');
        const libres = g.capacity - (count ?? 0);
        if (n > libres) {
          throw new ConflictException(libres > 0
            ? `El grupo solo tiene lugar para ${libres} candidato(s) más (cupo ${g.capacity}).`
            : `El grupo ya está completo (cupo ${g.capacity}).`);
        }
      }
      if (!g.evaluator_id) {
        await this.supabase.admin.from('groups').update({ evaluator_id: dto.evaluator_id }).eq('id', g.id);
      }
      return { groupId: g.id, creado: false };
    }

    if (dto.nuevo_grupo) {
      const ng = dto.nuevo_grupo;
      if (ng.capacity && ng.capacity < n) {
        throw new ConflictException(`El cupo (${ng.capacity}) es menor que los ${n} candidatos seleccionados.`);
      }
      const { data, error } = await this.supabase.admin
        .from('groups')
        .insert({
          course_id: dto.course_id,
          evaluator_id: dto.evaluator_id,
          name: ng.name.trim(),
          sede: ng.sede?.trim() || null,
          modalidad: ng.modalidad ?? null,
          horario: ng.horario?.trim() || null,
          start_date: ng.start_date ?? null,
          end_date: ng.end_date ?? null,
          capacity: ng.capacity ?? null,
          visibilidad: 'propia',
          // Solo si se eligió: así no depende de la migración de convocatorias.
          ...(ng.convocatoria_id ? { convocatoria_id: ng.convocatoria_id } : {}),
        })
        .select('id').single<{ id: string }>();
      if (error || !data) throw new ConflictException(`No se pudo crear el grupo: ${error?.message ?? ''}`);
      await this.auditLogs.log({
        user_id: user.id, action: 'GRUPO_CREADO', entity: 'groups', entityid: data.id,
        metadata: { course_id: dto.course_id, name: ng.name, candidatos: n },
      });
      return { groupId: data.id, creado: true };
    }

    return { groupId: null, creado: false };
  }

  /** Como getProcessForActor, para acciones que modifican: un expediente cerrado o cancelado ya no cambia. */
  async getOpenProcessForActor(id: string, user: JwtUser) {
    const process = await this.getProcessForActor(id, user);
    if (['CIERRE', 'CANCELADO'].includes(process.status)) {
      throw new ConflictException('Este expediente está cerrado o cancelado.');
    }
    return process;
  }

  /** Cierra el proceso (CIERRE) y marca la solicitud origen como completada. */
  async closeProcess(processId: string, user: JwtUser) {
    const process = await this.advanceStatus(processId, 'CIERRE', user, { completed_at: new Date().toISOString() });
    await this.solicitudes.markCompleted(process.application_id, user);
    return process;
  }

  /**
   * Cancela el proceso de un candidato dentro de un grupo (ADMIN) — para
   * deshacer una asignación hecha por error o dar de baja a un candidato
   * que ya no continuará. Libera también la solicitud origen (queda
   * 'cancelada'), por lo que el candidato vuelve a aparecer como disponible
   * para "Formar Grupo" en este estándar.
   */
  async cancelProcess(processId: string, user: JwtUser) {
    requireAdmin(user);
    const process = await this.getProcessRaw(processId);
    if (['CIERRE', 'CANCELADO'].includes(process.status)) {
      throw new ConflictException('Este proceso ya está cerrado o cancelado.');
    }
    const updated = await this.advanceStatus(processId, 'CANCELADO', user);
    await this.solicitudes.cancel(process.application_id, user);
    return updated;
  }

  private async generateUniqueFolio(estandarCodigo: string): Promise<string> {
    const prefix = (estandarCodigo || 'PROC').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'PROC';
    for (let attempt = 0; attempt < 5; attempt++) {
      const random = crypto.randomBytes(4).toString('hex').toUpperCase();
      const year = new Date().getFullYear();
      const folio = `PROC-${prefix}-${year}-${random}`;
      const { data } = await this.supabase.admin
        .from('certification_processes').select('id').eq('folio', folio).maybeSingle();
      if (!data) return folio;
    }
    throw new ConflictException('No se pudo generar un folio único. Intenta de nuevo.');
  }

  // ════════════════════════════════════════════════════════════════════════
  //  ACCESO / PROPIEDAD — reutilizado por StagesService y EvidencesService
  // ════════════════════════════════════════════════════════════════════════

  async getProcessRaw(id: string) {
    const { data, error } = await this.supabase.admin
      .from('certification_processes').select('*').eq('id', id).single();
    if (error || !data) throw new NotFoundException('Proceso de certificación no encontrado.');
    return data;
  }

  /**
   * Verifica que `user` pueda actuar sobre el proceso `id` y devuelve el
   * proceso. Un EVALUADOR solo puede ver/actuar sobre SUS procesos
   * asignados; un CANDIDATO solo sobre el suyo; ADMIN/SUPER_ADMIN sin
   * restricción. Lanza ForbiddenException en cualquier otro caso — esta es
   * la barrera que bloquea "evaluador viendo proceso de otro" y "candidato
   * viendo expediente ajeno".
   */
  /** ¿El evaluador es el propio candidato del expediente? (un evaluador también se certifica) */
  async esSuCandidato(participantId: string, evaluatorId: string | null | undefined): Promise<boolean> {
    if (!evaluatorId || !participantId) return false;
    const { data } = await this.supabase.admin.from('participants').select('user_id').eq('id', participantId).maybeSingle();
    return data?.user_id === evaluatorId;
  }

  /** Nadie se evalúa a sí mismo. */
  async exigirEvaluadorAjeno(participantId: string, evaluatorId: string | null | undefined) {
    if (await this.esSuCandidato(participantId, evaluatorId)) throw new ConflictException(AUTOEVALUACION);
  }

  async getProcessForActor(id: string, user: JwtUser) {
    const process = await this.getProcessRaw(id);
    if (ADMIN_ROLES.includes(user.role)) return process;

    if (user.role === 'EVALUADOR') {
      if (process.evaluator_id !== user.id) {
        throw new ForbiddenException('No tienes acceso a este proceso: no eres el evaluador asignado.');
      }
      return process;
    }

    if (user.role === 'CANDIDATO') {
      const { data: participant } = await this.supabase.admin
        .from('participants').select('id, user_id').eq('id', process.participant_id).single();
      if (!participant || participant.user_id !== user.id) {
        throw new ForbiddenException('No tienes acceso a este expediente de certificación.');
      }
      // El candidato siempre puede abrir su expediente (Derechos y
      // obligaciones está siempre visible); cada etapa siguiente la libera
      // el evaluador (ver getActiveStages / assertStageUnlockedForCandidate).
      return process;
    }

    throw new ForbiddenException('No tienes acceso a este proceso.');
  }

  /**
   * El evaluador asignado (o un admin) habilita el acceso del candidato a
   * su propio expediente. Antes de esto, el candidato solo ve el grupo en
   * su lista pero no puede abrirlo.
   */
  async enableForCandidate(processId: string, user: JwtUser) {
    const process = await this.getProcessRaw(processId);
    const isAdmin = ADMIN_ROLES.includes(user.role);
    const isAssignedEvaluador = user.role === 'EVALUADOR' && process.evaluator_id === user.id;
    if (!isAdmin && !isAssignedEvaluador) {
      throw new ForbiddenException('Solo el evaluador asignado o un admin pueden habilitar el acceso del candidato.');
    }
    if (process.candidate_enabled) return process;

    const { data, error } = await this.supabase.admin
      .from('certification_processes')
      .update({ candidate_enabled: true })
      .eq('id', processId)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo habilitar el acceso del candidato.');

    await this.auditLogs.log({
      user_id: user.id, action: 'CANDIDATO_HABILITADO', entity: ENTITY, entityid: processId,
    });
    return data;
  }

  /**
   * Elimina definitivamente un grupo ya cancelado — solo cuando TODOS sus
   * candidatos están en CANCELADO. Borra el historial de esos procesos y,
   * si el grupo tenía nombre, también la fila de `groups` (y sus sesiones).
   * Acción destructiva: solo un admin puede hacerla.
   */
  async deleteCancelledGroup(dto: DeleteGroupDto, user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo un admin puede eliminar un grupo.');
    }

    const { data: processes, error } = await this.supabase.admin
      .from('certification_processes').select('id, status').in('id', dto.process_ids);
    if (error) throw new ConflictException(error.message);
    if (!processes || processes.length !== dto.process_ids.length) {
      throw new NotFoundException('Alguno de los procesos indicados no existe.');
    }
    if (processes.some((p: { status: string }) => p.status !== 'CANCELADO')) {
      throw new ConflictException('Solo se puede eliminar un grupo cuando todos sus candidatos están cancelados.');
    }

    // Todo o nada en Postgres (supabase_integridad.sql); sin la migración, paso a paso.
    const { error: rpcErr } = await this.supabase.admin.rpc('eliminar_grupo_cancelado', {
      p_process_ids: dto.process_ids, p_group: dto.group_id ?? null,
    });
    if (rpcErr && !faltaFuncion(rpcErr)) throw new ConflictException(`No se pudo eliminar el grupo: ${rpcErr.message}`);
    if (rpcErr) await this.supabase.admin.from('certification_processes').delete().in('id', dto.process_ids);
    if (rpcErr && dto.group_id) {
      await this.supabase.admin.from('sessions').delete().eq('group_id', dto.group_id);
      await this.supabase.admin.from('course_applications').update({ group_id: null }).eq('group_id', dto.group_id);
      const { error: grupoErr } = await this.supabase.admin.from('groups').delete().eq('id', dto.group_id);
      if (grupoErr) throw new ConflictException('Se borraron los expedientes, pero no el grupo: ' + grupoErr.message);
    }

    await this.auditLogs.log({
      user_id: user.id, action: 'GRUPO_ELIMINADO', entity: ENTITY, entityid: dto.group_id ?? 'sin-grupo',
      metadata: { process_ids: dto.process_ids },
    });
    return { message: 'Grupo eliminado.' };
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CONSULTAR
  // ════════════════════════════════════════════════════════════════════════

  /**
   * Etapas ACTIVAS del proceso, en orden. `candidate_access` indica si el
   * candidato puede verla y actuar en ella: "Derechos y obligaciones" siempre;
   * las demás solo cuando el evaluador (o admin) le da permiso. Las etapas
   * desactivadas del catálogo (plan, instrumento, cédula, encuestas — ahora
   * fusionadas en otras) no se devuelven aunque el proceso las tenga.
   */
  async getActiveStages(processId: string) {
    const [{ data: stages }, { data: proceso }] = await Promise.all([
      this.supabase.admin
        .from('certification_process_stages')
        .select('*, certification_stage_catalog ( name, description, stage_order, is_active )')
        .eq('process_id', processId),
      this.supabase.admin.from('certification_processes').select('group_id, groups ( * )').eq('id', processId).maybeSingle<Record<string, any>>(),
    ]);
    // Modo grupo: lo que se ve lo decide el grupo, una sola vez para todos (como una actividad en Moodle).
    const enGrupo = !!proceso?.group_id;
    const delGrupo: string[] = proceso?.groups?.etapas_visibles ?? [];

    const ordered = (stages ?? [])
      .filter((s: any) => s.certification_stage_catalog?.is_active !== false)
      .sort((a: any, b: any) => (a.certification_stage_catalog?.stage_order ?? 0) - (b.certification_stage_catalog?.stage_order ?? 0));

    return ordered.map((s: any) => {
      const candidate_access = accesoEtapa(s.stage_code, enGrupo, delGrupo, s.metadata?.candidate_enabled === true);
      return { ...s, candidate_access, locked: !candidate_access };
    });
  }

  /** El candidato solo puede ver/actuar sobre una etapa que su evaluador ya le habilitó. */
  async assertStageUnlockedForCandidate(processId: string, stageCode: string, user: JwtUser) {
    if (user.role !== 'CANDIDATO') return;
    const stages = await this.getActiveStages(processId);
    const stage = stages.find((s: any) => s.stage_code === stageCode);
    if (stage && !stage.candidate_access) {
      throw new ForbiddenException('Tu evaluador aún no te habilita esta etapa.');
    }
  }

  async getOne(id: string, user: JwtUser) {
    const process = await this.getProcessForActor(id, user);

    const [stages, { data: participant }, { data: estandar }, { data: course }, { data: group }, { data: evaluator }] = await Promise.all([
      this.getActiveStages(id),
      this.supabase.admin.from('participants').select('id, full_name, email, phone, user_id').eq('id', process.participant_id).single(),
      this.supabase.admin.from('estandares').select('*').eq('id', process.estandar_id).single(),
      this.supabase.admin.from('courses').select('id, name, code').eq('id', process.course_id).single(),
      process.group_id ? this.supabase.admin.from('groups').select('id, name').eq('id', process.group_id).single() : Promise.resolve({ data: null }),
      this.supabase.admin.from('users').select('id, full_name, email').eq('id', process.evaluator_id).single(),
    ]);

    const { data: judgment } = await this.supabase.admin
      .from('process_judgments').select('*').eq('process_id', id).maybeSingle();

    return { ...process, stages, participant, estandar, course, group, evaluator, judgment: judgment ?? null };
  }

  /**
   * Modo grupo: el estado del plan de cada expediente del evaluador, en una
   * sola consulta (para saber de quién copiar y a quién le falta).
   */
  async planesMios(user: JwtUser) {
    if (user.role !== 'EVALUADOR' && !ADMIN_ROLES.includes(user.role)) {
      throw new ForbiddenException('Solo el evaluador o la administración.');
    }
    const { data: procesos, error } = await this.supabase.admin
      .from('certification_processes').select('id').eq('evaluator_id', user.id);
    if (error) throw new ConflictException(error.message);
    const ids = (procesos ?? []).map((p) => p.id);
    const planes: unknown[] = [];
    for (let i = 0; i < ids.length; i += 150) {
      const { data, error: e } = await this.supabase.admin.from('evaluation_plans')
        .select('process_id, status, planned_start, planned_end, location, modality, criteria->evaluacion')
        .in('process_id', ids.slice(i, i + 150));
      if (e) throw new ConflictException(e.message);
      planes.push(...(data ?? []));
    }
    return planes;
  }

  async listMine(user: JwtUser, status?: string) {
    if (user.role === 'CANDIDATO') {
      const participant = await this.participants.resolveOrCreateSelfParticipant(user);
      let q = this.supabase.admin
        .from('certification_processes')
        .select('*, estandares ( codigo, nombre ), courses ( name, code ), groups ( id, name ), users:evaluator_id ( id, full_name, email )')
        .eq('participant_id', participant.id)
        .order('created_at', { ascending: false });
      if (status) q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw new ConflictException(error.message);
      return data ?? [];
    }
    if (user.role === 'EVALUADOR') {
      let q = this.supabase.admin
        .from('certification_processes')
        .select('*, estandares ( codigo, nombre ), courses ( name, code ), groups ( id, name ), participants ( full_name, email )')
        .eq('evaluator_id', user.id)
        .order('created_at', { ascending: false });
      if (status) q = q.eq('status', status);
      const { data, error } = await q;
      if (error) throw new ConflictException(error.message);
      return data ?? [];
    }
    return this.listAll(user, status);
  }

  async listAll(user: JwtUser, status?: string) {
    requireAdmin(user);
    let q = this.supabase.admin
      .from('certification_processes')
      .select('*, estandares ( codigo, nombre ), courses ( name, code ), groups ( id, name ), participants ( full_name, email ), users:evaluator_id ( full_name, email )')
      .order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw new ConflictException(error.message);
    return data ?? [];
  }

  // ════════════════════════════════════════════════════════════════════════
  //  TRANSICIONES DE ESTADO DEL PROCESO — siempre con rastro en audit_logs
  // ════════════════════════════════════════════════════════════════════════

  async advanceStatus(processId: string, toStatus: string, user: JwtUser, extra: Record<string, unknown> = {}) {
    const process = await this.getProcessRaw(processId);
    if (process.status === toStatus) return process;
    if (!canTransition(process.status, toStatus)) {
      throw new ConflictException(`El proceso no puede pasar de ${process.status} a ${toStatus}.`);
    }
    const { data, error } = await this.supabase.admin
      .from('certification_processes')
      .update({ status: toStatus, ...extra })
      .eq('id', processId)
      .select('*')
      .single();
    if (error || !data) throw new ConflictException('No se pudo actualizar el estado del proceso.');
    await this.auditLogs.log({
      user_id: user.id,
      action: 'CERTIFICATION_PROCESS_STATUS_CHANGED',
      entity: ENTITY,
      entityid: processId,
      old_data: { status: process.status },
      metadata: { status: toStatus },
    });
    return data;
  }
}
