import { Injectable, NotFoundException, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { SesionesService } from '../sesiones/sesiones.service';
import { requireSuperAdmin } from '../common/roles';
import { leerTodo } from '../common/leer-todo';
import { revisarIntegridad } from './integridad';
import { AprobacionesService } from '../aprobaciones/aprobaciones.service';

type JwtUser = { id: string; role: string; email: string };
type Fila = Record<string, any>;

const HORA = 3_600_000;
const DIA = 24 * HORA;
/** Tope de filas de auditoría que se leen para las métricas (evita consultas costosas). */
const TOPE_AUDITORIA = 5000;
/** Días que cubre la actividad diaria. */
const DIAS_ACTIVIDAD = 14;
/** Latencia de base de datos a partir de la cual se avisa. */
const LATENCIA_LENTA_MS = 1000;
/** Fallos de inicio de sesión en 24 h a partir de los cuales se avisa. */
const FALLOS_ALERTA_24H = 20;

const ACCIONES_ACCESO = ['LOGIN_EXITOSO', 'LOGIN_FALLIDO', 'CUENTA_BLOQUEADA_TEMPORALMENTE', 'LOGIN_RECHAZADO_POR_BLOQUEO', 'LOGOUT'];
/** Cambios administrativos que conviene ver de un vistazo. */
const ACCIONES_SENSIBLES = [
  'USER_ROLE_CHANGED', 'USER_ACTIVATED', 'USER_DEACTIVATED', 'USER_DELETED', 'PASSWORD_RESET_BY_ADMIN',
  'PASSWORD_CHANGED', 'SESIONES_REVOCADAS', 'SESIONES_REVOCADAS_GLOBAL', 'CONFIG_CHANGED', 'APROBACION_EJECUTADA', 'ACCION_CRITICA_DIRECTA', 'LANDING_CONTENT_UPDATED', 'PROCESS_BACKUP_EXPORTED', 'REPORT_EXPORTED', 'GRUPO_ELIMINADO', 'GROUP_DELETED',
];
/** Tablas que guardan el tamaño de cada archivo subido. */
const TABLAS_ARCHIVOS: { tabla: string; nombre: string }[] = [
  { tabla: 'evidences', nombre: 'Evidencias' },
  { tabla: 'documents', nombre: 'Documentos de candidatos' },
  { tabla: 'evaluator_documents', nombre: 'Documentos de evaluadores' },
];

/**
 * Centro de control del super admin: salud del backend, seguridad de accesos
 * y actividad, con datos reales. Lo que este backend no puede medir (CPU del
 * servidor, cuota de Supabase, respaldos) se devuelve en `limitaciones`, nunca
 * como un número inventado.
 */
@Injectable()
export class SistemaService implements OnModuleInit {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly audit: AuditLogsService,
    private readonly sesiones: SesionesService,
    private readonly aprobaciones: AprobacionesService,
  ) {}

  onModuleInit() {
    // Al ejecutarse, quien lo pidió y quien lo aprobó conservan su sesión.
    this.aprobaciones.registrar('GLOBAL_REVOKE', async (_p, ctx) => {
      const cerradas = await this.sesiones.revocarTodas(ctx.solicitante, ctx.aprobador);
      return `Se cerraron las sesiones de ${cerradas} ${cerradas === 1 ? 'usuario' : 'usuarios'}.`;
    });
  }

  /**
   * Emergencia: cierra las sesiones de todos los usuarios menos la de quien lo
   * pide. Exige su contraseña y un motivo; queda en la auditoría.
   */
  async revocarTodas(user: JwtUser, password: string, motivo: string) {
    requireSuperAdmin(user);
    const { data: yo } = await this.supabase.admin.from('users').select('password_hash').eq('id', user.id).maybeSingle();
    if (!yo) throw new NotFoundException('No se pudo verificar tu cuenta.');
    if (!(await bcrypt.compare(password, yo.password_hash))) {
      await this.audit.log({ user_id: user.id, action: 'SESIONES_REVOCADAS_GLOBAL_RECHAZADO', entity: 'users', metadata: { motivo: 'contrasena_incorrecta' } });
      throw new UnauthorizedException('Contraseña incorrecta.');
    }
    const r = await this.aprobaciones.solicitarOEjecutar(user, 'GLOBAL_REVOKE', {}, motivo, 'Cerrar las sesiones de todos los usuarios');
    await this.audit.log({ user_id: user.id, action: 'SESIONES_REVOCADAS_GLOBAL', entity: 'users', metadata: { motivo: motivo.trim(), pendiente: r.pendiente } });
    return r.pendiente ? r : { ...r, message: `${r.message} La tuya sigue abierta.` };
  }

  async estado(user: JwtUser) {
    requireSuperAdmin(user);
    const ahora = Date.now();

    const [baseDatos, usuarios, procesos, archivos, auditoria, aprobacionesPendientes] = await Promise.all([
      this.medirBaseDatos(),
      this.filas('users', 'role, is_active, created_at'),
      this.filas('certification_processes', 'status'),
      Promise.all(TABLAS_ARCHIVOS.map(async (t) => ({ ...t, filas: await this.filas(t.tabla, 'size_bytes') }))),
      leerTodo<Fila>(() => this.supabase.admin.from('audit_logs')
        .select('action, created_at, ip_address, new_data, user_id, entity_type, users ( full_name )')
        .order('created_at', { ascending: false }), TOPE_AUDITORIA),
      this.aprobaciones.pendientesPara(user.id),
    ]);

    const desde = (ms: number) => auditoria.filas.filter((f) => ahora - new Date(f.created_at).getTime() < ms);
    const seguridad = this.seguridad(desde(7 * DIA), desde(DIA));
    const memoria = process.memoryUsage();
    const api = {
      version: process.env.npm_package_version ?? null,
      node: process.version,
      entorno: process.env.NODE_ENV ?? 'sin definir',
      activoDesde: new Date(ahora - process.uptime() * 1000).toISOString(),
      uptimeSegundos: Math.round(process.uptime()),
      memoriaMb: { rss: mb(memoria.rss), heapUsado: mb(memoria.heapUsed), heapTotal: mb(memoria.heapTotal) },
    };

    const almacenamiento = {
      porTipo: archivos.map((a) => ({
        nombre: a.nombre,
        archivos: a.filas.length,
        bytes: a.filas.reduce((n, f) => n + (Number(f.size_bytes) || 0), 0),
      })),
      nota: 'Suma de los archivos registrados en evidencias y documentos. No incluye fotos de perfil ni imágenes de la página pública.',
    };

    const alertas = this.alertas(baseDatos, seguridad, auditoria.error);
    if (aprobacionesPendientes > 0) {
      alertas.push({ nivel: 'atencion', mensaje: `${aprobacionesPendientes} ${aprobacionesPendientes === 1 ? 'solicitud espera' : 'solicitudes esperan'} tu aprobación.` });
    }
    return {
      generadoEn: new Date(ahora).toISOString(),
      estadoGeneral: alertas.some((a) => a.nivel === 'critico') ? 'critico' : alertas.length ? 'atencion' : 'ok',
      alertas,
      aprobacionesPendientes,
      api,
      baseDatos,
      usuarios: this.usuarios(usuarios, ahora),
      procesos: contar(procesos.map((p) => p.status)),
      almacenamiento,
      seguridad,
      actividad: this.actividad(desde(DIAS_ACTIVIDAD * DIA), ahora),
      // La auditoría se lee hasta un tope; si se alcanzó, las cifras son una muestra reciente.
      auditoriaParcial: auditoria.filas.length >= TOPE_AUDITORIA,
      limitaciones: [
        { area: 'CPU, disco y red del servidor', motivo: 'El backend no tiene acceso a las métricas del equipo donde se aloja; se consultan en el panel del proveedor de hosting.' },
        { area: 'Cuota y espacio libre de Supabase', motivo: 'Depende del plan contratado; se consulta en el panel de Supabase.' },
        { area: 'Respaldos de la base de datos', motivo: 'Los gestiona Supabase según el plan; este sistema no los programa ni los restaura.' },
        { area: 'Sesiones activas', motivo: 'Los accesos usan tokens JWT sin registro de sesión: se pueden cerrar, y se ven los inicios y cierres de sesión, pero no quién sigue conectado en este momento.' },
        { area: 'Colas y tareas programadas', motivo: 'El sistema no usa colas ni tareas programadas.' },
      ],
    };
  }

  /**
   * Revisión de integridad de los datos: solo lectura. Detecta y explica
   * inconsistencias; no corrige ni borra nada.
   */
  async integridad(user: JwtUser) {
    requireSuperAdmin(user);
    const leer = (tabla: string, columnas: string) => leerTodo<Fila>(() => this.supabase.admin.from(tabla).select(columnas));
    const [procesos, etapas, catalogo, usuarios, participantes, fichas, certificados, evidencias, documentos, docsEvaluador] = await Promise.all([
      leer('certification_processes', 'id, folio, status, participant_id, evaluator_id'),
      leer('certification_process_stages', 'process_id, stage_code'),
      leer('certification_stage_catalog', 'code, is_active'),
      leer('users', 'id, role, is_active, email, full_name'),
      leer('participants', 'id, user_id, email, full_name'),
      leer('fichas_registro', 'id, user_id, estandar_id, estandar_codigo, status'),
      leer('certificates', 'id, process_id, folio, status'),
      leer('evidences', 'id, process_id, file_path, file_name'),
      leer('documents', 'id, participant_id, file_path, file_name'),
      leer('evaluator_documents', 'id, user_id, file_path, file_name'),
    ]);
    const lecturas = { procesos, etapas, catalogo, usuarios, participantes, fichas, certificados, evidencias, documentos, docsEvaluador };
    const errores = Object.entries(lecturas).filter(([, r]) => r.error).map(([t, r]) => `${t}: ${r.error}`);
    const hallazgos = revisarIntegridad(Object.fromEntries(Object.entries(lecturas).map(([k, r]) => [k, r.filas])) as any);
    return {
      generadoEn: new Date().toISOString(),
      revisados: Object.fromEntries(Object.entries(lecturas).map(([k, r]) => [k, r.filas.length])),
      parcial: Object.values(lecturas).some((r) => r.truncado),
      errores,
      hallazgos,
      limitaciones: [
        'No se comprueba que cada archivo exista físicamente en Storage: solo que su registro apunte a una ubicación.',
        'Es una revisión de solo lectura: ningún hallazgo se corrige automáticamente.',
      ],
    };
  }

  // ════════════════════════════════════════════════════════════════════════

  private async filas(tabla: string, columnas: string): Promise<Fila[]> {
    return (await leerTodo<Fila>(() => this.supabase.admin.from(tabla).select(columnas))).filas;
  }

  /** Una consulta mínima para saber si la base responde y cuánto tarda. */
  private async medirBaseDatos() {
    const inicio = Date.now();
    try {
      const { error } = await this.supabase.admin.from('users').select('id').limit(1);
      return { ok: !error, latenciaMs: Date.now() - inicio, error: error?.message ?? null };
    } catch (err) {
      return { ok: false, latenciaMs: Date.now() - inicio, error: err instanceof Error ? err.message : 'Sin respuesta' };
    }
  }

  private usuarios(filas: Fila[], ahora: number) {
    return {
      total: filas.length,
      activos: filas.filter((u) => u.is_active).length,
      inactivos: filas.filter((u) => !u.is_active).length,
      nuevos7d: filas.filter((u) => u.created_at && ahora - new Date(u.created_at).getTime() < 7 * DIA).length,
      porRol: contar(filas.map((u) => u.role)),
    };
  }

  private seguridad(semana: Fila[], dia: Fila[]) {
    const de = (filas: Fila[], accion: string) => filas.filter((f) => f.action === accion);
    const fallidos7d = de(semana, 'LOGIN_FALLIDO');
    const top = (valores: (string | null | undefined)[]) =>
      Object.entries(contar(valores.filter(Boolean) as string[]))
        .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([valor, veces]) => ({ valor, veces }));
    return {
      loginsExitosos: { h24: de(dia, 'LOGIN_EXITOSO').length, d7: de(semana, 'LOGIN_EXITOSO').length },
      loginsFallidos: { h24: de(dia, 'LOGIN_FALLIDO').length, d7: fallidos7d.length },
      bloqueos: { h24: de(dia, 'CUENTA_BLOQUEADA_TEMPORALMENTE').length, d7: de(semana, 'CUENTA_BLOQUEADA_TEMPORALMENTE').length },
      cuentasConMasFallos: top(fallidos7d.map((f) => f.new_data?.email)),
      ipsConMasFallos: top(fallidos7d.map((f) => f.ip_address)),
      cambiosSensibles: semana
        .filter((f) => ACCIONES_SENSIBLES.includes(f.action))
        .slice(0, 12)
        .map((f) => ({ accion: f.action, quien: f.users?.full_name ?? null, entidad: f.entity_type ?? null, fecha: f.created_at })),
    };
  }

  private actividad(filas: Fila[], ahora: number) {
    const porDia: { dia: string; acciones: number; accesos: number }[] = [];
    for (let i = DIAS_ACTIVIDAD - 1; i >= 0; i--) {
      const dia = new Date(ahora - i * DIA).toISOString().slice(0, 10);
      const delDia = filas.filter((f) => String(f.created_at).slice(0, 10) === dia);
      porDia.push({
        dia,
        acciones: delDia.filter((f) => !ACCIONES_ACCESO.includes(f.action)).length,
        accesos: delDia.filter((f) => f.action === 'LOGIN_EXITOSO').length,
      });
    }
    const principales = Object.entries(contar(filas.filter((f) => !ACCIONES_ACCESO.includes(f.action)).map((f) => f.action)))
      .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([accion, veces]) => ({ accion, veces }));
    return { porDia, principales };
  }

  /** Observaciones reales que merecen atención; sin porcentajes inventados. */
  private alertas(baseDatos: { ok: boolean; latenciaMs: number; error: string | null }, seguridad: ReturnType<SistemaService['seguridad']>, errorAuditoria: string | null) {
    const alertas: { nivel: 'critico' | 'atencion'; mensaje: string }[] = [];
    if (!baseDatos.ok) alertas.push({ nivel: 'critico', mensaje: `La base de datos no responde: ${baseDatos.error ?? 'sin detalle'}.` });
    else if (baseDatos.latenciaMs > LATENCIA_LENTA_MS) alertas.push({ nivel: 'atencion', mensaje: `La base de datos tardó ${baseDatos.latenciaMs} ms en responder.` });
    if (errorAuditoria) alertas.push({ nivel: 'atencion', mensaje: `No se pudo leer la auditoría: ${errorAuditoria}.` });
    if (seguridad.loginsFallidos.h24 >= FALLOS_ALERTA_24H) {
      alertas.push({ nivel: 'atencion', mensaje: `${seguridad.loginsFallidos.h24} inicios de sesión fallidos en las últimas 24 horas.` });
    }
    if (seguridad.bloqueos.h24 > 0) {
      alertas.push({ nivel: 'atencion', mensaje: `${seguridad.bloqueos.h24} ${seguridad.bloqueos.h24 === 1 ? 'cuenta bloqueada' : 'cuentas bloqueadas'} temporalmente por intentos fallidos en las últimas 24 horas.` });
    }
    return alertas;
  }
}

const mb = (bytes: number) => Math.round(bytes / 1048576);
function contar(valores: string[]): Record<string, number> {
  const r: Record<string, number> = {};
  for (const v of valores) if (v) r[v] = (r[v] ?? 0) + 1;
  return r;
}
