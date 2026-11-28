import { ConflictException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { requireSuperAdmin } from '../common/roles';

type JwtUser = { id: string; role: string };

/** Código que el frontend usa para mostrar el aviso de mantenimiento. */
export const EN_MANTENIMIENTO = 'MANTENIMIENTO';

/**
 * Nombre con el que se instala la app (PWA): el que aparece bajo el ícono del
 * celular y en la ventana de instalación. corto = lo que cabe bajo el ícono.
 */
export const MARCAS = {
  conocer: { nombre: 'CONOCER — Casa Certificadora de Competencias Laborales', corto: 'CONOCER' },
  baikal: { nombre: 'BAIKAL ESTRATEGIA', corto: 'BAIKAL' },
} as const;
export type Marca = keyof typeof MARCAS;
export const LISTA_MARCAS = Object.keys(MARCAS) as Marca[];

export interface ConfiguracionGlobal {
  mantenimiento: {
    activo: boolean;
    /** Lo que ven candidatos y evaluadores mientras dura. */
    mensaje: string;
    /** Hora estimada de regreso (ISO), solo informativa. */
    hasta: string | null;
  };
  modulos: {
    /** Crear cuentas de candidato desde /registro. */
    registroPublico: boolean;
    /** Formulario de cotización de la página pública. */
    cotizaciones: boolean;
    /** Verificación pública de certificados (/verificar y el QR impreso). */
    verificacionPublica: boolean;
    /** Evaluación presencial: guardar en el dispositivo lo capturado sin señal y enviarlo al volver. */
    evaluacionSinConexion: boolean;
    /** El evaluador puede guardar su firma y reutilizarla (apagado: firma cada vez). */
    firmaGuardada: boolean;
    /** Avisos automáticos al candidato 7 días y 1 día antes de su evaluación, y al evaluador de su agenda de mañana. */
    recordatoriosCandidato: boolean;
  };
  /** App instalable (PWA). */
  app: { marca: Marca };
}

export const CONFIG_POR_DEFECTO: ConfiguracionGlobal = {
  mantenimiento: {
    activo: false,
    mensaje: 'Estamos dando mantenimiento al sistema. Vuelve a intentarlo en unos minutos.',
    hasta: null,
  },
  modulos: { registroPublico: true, cotizaciones: true, verificacionPublica: true, evaluacionSinConexion: true, firmaGuardada: true, recordatoriosCandidato: true },
  app: { marca: 'conocer' },
};

/** Opciones agregadas después: si un cliente no las manda, se conserva lo que había. */
type OpcionesNuevas = 'evaluacionSinConexion' | 'firmaGuardada' | 'recordatoriosCandidato';

const CLAVE = 'global';
const CACHE_MS = 15_000;

/**
 * Configuración global del sistema (tabla system_settings, una fila 'global').
 *
 * Se cachea CACHE_MS porque se consulta en cada petición (modo
 * mantenimiento). Un cambio aplica al instante en esta instancia y en otras,
 * a más tardar en CACHE_MS. Si la tabla no existe todavía (falta
 * supabase_configuracion_global.sql) se usan los valores por defecto y
 * guardar responde con un aviso claro.
 *
 * No guarda secretos: esos viven en variables de entorno.
 */
@Injectable()
export class ConfiguracionService {
  private readonly logger = new Logger(ConfiguracionService.name);
  private cache: { valor: ConfiguracionGlobal; expira: number } | null = null;
  private tablaDisponible: boolean | null = null;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly audit: AuditLogsService,
  ) {}

  async obtener(): Promise<ConfiguracionGlobal> {
    const ahora = Date.now();
    if (this.cache && this.cache.expira > ahora) return this.cache.valor;
    const valor = await this.leer();
    this.cache = { valor, expira: ahora + CACHE_MS };
    return valor;
  }

  /** Lo que cualquiera puede saber (sin datos internos). */
  async publica() {
    const c = await this.obtener();
    return { mantenimiento: c.mantenimiento, modulos: c.modulos, app: c.app };
  }

  /**
   * Manifest de la PWA con el nombre de la marca elegida. Rutas absolutas: el
   * manifest se sirve desde /api y las rutas relativas apuntarían ahí.
   */
  async manifiesto() {
    const { app } = await this.obtener();
    const m = MARCAS[app.marca] ?? MARCAS.conocer;
    return {
      id: '/',
      name: m.nombre,
      short_name: m.corto,
      description: 'Certificación de competencias laborales: expedientes, evaluación y capacitación.',
      lang: 'es-MX',
      dir: 'ltr',
      start_url: '/dashboard',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      background_color: '#ffffff',
      theme_color: '#0f766e',
      categories: ['education', 'business', 'productivity'],
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
      // Vista previa en la ventana de instalación de Android/Chrome.
      screenshots: [
        { src: '/icons/captura-escritorio.png', sizes: '1280x720', type: 'image/png', form_factor: 'wide', label: 'Página de inicio en computadora' },
        { src: '/icons/captura-celular.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Página de inicio en el celular' },
      ],
    };
  }

  /** Vista completa para el super admin, con el historial de cambios (de la auditoría). */
  async paraSuperAdmin(user: JwtUser) {
    requireSuperAdmin(user);
    const [config, { data: historial }] = await Promise.all([
      this.obtener(),
      this.supabase.admin.from('audit_logs')
        .select('id, created_at, old_data, new_data, users ( full_name )')
        .eq('action', 'CONFIG_CHANGED').order('created_at', { ascending: false }).limit(20),
    ]);
    return { config, disponible: this.tablaDisponible !== false, historial: historial ?? [] };
  }

  async actualizar(user: JwtUser, nueva: { mantenimiento: { activo: boolean; mensaje: string; hasta?: string | null }; modulos: Omit<ConfiguracionGlobal['modulos'], OpcionesNuevas> & Partial<Pick<ConfiguracionGlobal['modulos'], OpcionesNuevas>>; app?: { marca?: Marca } }, motivo: string) {
    requireSuperAdmin(user);
    const anterior = await this.leer();
    const valor: ConfiguracionGlobal = {
      mantenimiento: {
        activo: !!nueva.mantenimiento.activo,
        mensaje: nueva.mantenimiento.mensaje.trim() || CONFIG_POR_DEFECTO.mantenimiento.mensaje,
        hasta: nueva.mantenimiento.hasta || null,
      },
      modulos: {
        registroPublico: !!nueva.modulos.registroPublico,
        cotizaciones: !!nueva.modulos.cotizaciones,
        verificacionPublica: !!nueva.modulos.verificacionPublica,
        // Opcionales en el DTO: un cliente anterior que no las mande conserva lo que había.
        evaluacionSinConexion: nueva.modulos.evaluacionSinConexion ?? anterior.modulos.evaluacionSinConexion,
        firmaGuardada: nueva.modulos.firmaGuardada ?? anterior.modulos.firmaGuardada,
        recordatoriosCandidato: nueva.modulos.recordatoriosCandidato ?? anterior.modulos.recordatoriosCandidato,
      },
      // Opcional: un cliente anterior que no la mande conserva la marca que había.
      app: { marca: nueva.app?.marca ?? anterior.app.marca },
    };
    const { error } = await this.supabase.admin.from('system_settings').upsert(
      { key: CLAVE, value: valor, updated_by: user.id, updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    );
    if (error) {
      if (esTablaFaltante(error)) {
        this.tablaDisponible = false;
        throw new ConflictException('Para guardar la configuración hay que ejecutar antes la migración supabase_configuracion_global.sql.');
      }
      throw new ConflictException('No se pudo guardar la configuración: ' + error.message);
    }
    this.tablaDisponible = true;
    this.cache = null;
    await this.audit.log({
      user_id: user.id, action: 'CONFIG_CHANGED', entity: 'system_settings', entityid: CLAVE,
      old_data: anterior as unknown as Record<string, unknown>,
      metadata: { ...valor, motivo: motivo.trim(), cambios: cambios(anterior, valor) },
    });
    return valor;
  }

  /** Lanza 503 MANTENIMIENTO si el sistema está en mantenimiento (para quien no es admin). */
  async exigirSinMantenimiento(): Promise<void> {
    const { mantenimiento } = await this.obtener();
    if (mantenimiento.activo) {
      throw new HttpException(
        { statusCode: 503, message: mantenimiento.mensaje, codigo: EN_MANTENIMIENTO, hasta: mantenimiento.hasta },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  /** Lanza 403 si el módulo público está apagado. */
  async exigirModulo(modulo: keyof ConfiguracionGlobal['modulos'], mensaje: string): Promise<void> {
    const { modulos } = await this.obtener();
    if (!modulos[modulo]) throw new HttpException({ statusCode: 403, message: mensaje, codigo: 'MODULO_DESACTIVADO' }, HttpStatus.FORBIDDEN);
  }

  // ════════════════════════════════════════════════════════════════════════

  private async leer(): Promise<ConfiguracionGlobal> {
    const { data, error } = await this.supabase.admin.from('system_settings').select('value').eq('key', CLAVE).maybeSingle();
    if (error) {
      if (esTablaFaltante(error)) {
        if (this.tablaDisponible !== false) this.logger.warn('Falta la tabla system_settings: se usa la configuración por defecto (ejecuta supabase_configuracion_global.sql).');
        this.tablaDisponible = false;
        return CONFIG_POR_DEFECTO;
      }
      // Error pasajero: mejor la última conocida que bloquear o abrir de golpe.
      this.logger.error('No se pudo leer la configuración: ' + error.message);
      return this.cache?.valor ?? CONFIG_POR_DEFECTO;
    }
    this.tablaDisponible = true;
    const v = (data?.value ?? {}) as Partial<ConfiguracionGlobal>;
    return {
      mantenimiento: { ...CONFIG_POR_DEFECTO.mantenimiento, ...(v.mantenimiento ?? {}) },
      modulos: { ...CONFIG_POR_DEFECTO.modulos, ...(v.modulos ?? {}) },
      app: { marca: v.app?.marca && v.app.marca in MARCAS ? v.app.marca : CONFIG_POR_DEFECTO.app.marca },
    };
  }
}

/** Qué cambió, en texto, para la auditoría y el historial. */
function cambios(a: ConfiguracionGlobal, b: ConfiguracionGlobal): string[] {
  const r: string[] = [];
  if (a.mantenimiento.activo !== b.mantenimiento.activo) r.push(b.mantenimiento.activo ? 'Mantenimiento activado' : 'Mantenimiento desactivado');
  if (a.mantenimiento.mensaje !== b.mantenimiento.mensaje) r.push('Mensaje de mantenimiento');
  if (a.mantenimiento.hasta !== b.mantenimiento.hasta) r.push('Hora estimada de regreso');
  const nombres: Record<string, string> = {
    registroPublico: 'Registro público', cotizaciones: 'Cotizaciones', verificacionPublica: 'Verificación pública',
    evaluacionSinConexion: 'Evaluación sin conexión', firmaGuardada: 'Firma guardada del evaluador',
    recordatoriosCandidato: 'Recordatorios automáticos',
  };
  for (const k of Object.keys(b.modulos) as (keyof ConfiguracionGlobal['modulos'])[]) {
    if (a.modulos[k] !== b.modulos[k]) r.push(`${nombres[k]}: ${b.modulos[k] ? 'encendido' : 'apagado'}`);
  }
  if (a.app.marca !== b.app.marca) r.push(`Nombre de la app: ${MARCAS[b.app.marca].corto}`);
  return r;
}

function esTablaFaltante(error: { code?: string; message?: string }): boolean {
  const msg = error.message ?? '';
  return error.code === '42P01' || error.code === 'PGRST205' || (/system_settings/.test(msg) && /does not exist|could not find/i.test(msg));
}
