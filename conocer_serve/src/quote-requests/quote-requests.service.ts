import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Limitador } from '../common/limitador';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { SupabaseService } from '../supabase/supabase.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateQuoteRequestDto } from './dto/create-quote-request.dto';
import { ADMIN_ROLES } from '../common/roles';

type JwtUser = { id: string; role: string };

/** Solicitud de cotización del módulo público (App CONOCER, lámina 6). */
@Injectable()
export class QuoteRequestsService {
  /** El endpoint es público: limita envíos por IP para frenar abuso (5 por hora). */
  private readonly limite = new Limitador(5, 60 * 60 * 1000, 'Recibimos varias solicitudes desde tu conexión. Intenta más tarde.');

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationsService,
    // Opcional para que el servicio también se pueda construir sin ella (p. ej. en pruebas).
    @Optional() private readonly configuracion?: ConfiguracionService,
  ) {}

  async create(dto: CreateQuoteRequestDto, ip: string) {
    // Campo oculto que solo llenan los bots: se responde igual, sin guardar nada.
    if (dto.website) return { ok: true };
    if (!dto.acepta_privacidad) throw new BadRequestException('Debes aceptar el uso de tus datos para responder la solicitud.');
    await this.configuracion?.exigirModulo('cotizaciones', 'Por el momento no estamos recibiendo solicitudes de cotización.');
    this.limite.registrar(ip);

    const { data, error } = await this.supabase.admin
      .from('quote_requests')
      .insert({
        nombre: dto.nombre.trim(),
        correo: dto.correo.trim().toLowerCase(),
        telefono: dto.telefono?.trim() || null,
        organizacion: dto.organizacion?.trim() || null,
        estandar: dto.estandar.trim(),
        participantes: dto.participantes,
        mensaje: dto.mensaje?.trim() || null,
        status: 'nueva',
      })
      .select('id')
      .single();
    if (error) throw new ConflictException('No se pudo enviar tu solicitud. Intenta de nuevo.');

    await this.notifications.notifyAdmins({
      type: 'COTIZACION',
      title: 'Nueva solicitud de cotización',
      message: `${dto.nombre.trim()}${dto.organizacion?.trim() ? ` (${dto.organizacion.trim()})` : ''} pidió una cotización para ${dto.participantes} persona(s): ${dto.estandar.trim()}. Revísala en Reportes.`,
      payload: { quote_request_id: data.id },
    });
    return { ok: true };
  }

  async list(user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('No tienes permisos para esta acción.');
    const { data, error } = await this.supabase.admin
      .from('quote_requests').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw new ConflictException(error.message);
    return data ?? [];
  }

  async setStatus(id: string, status: 'nueva' | 'atendida', user: JwtUser) {
    if (!ADMIN_ROLES.includes(user.role)) throw new ForbiddenException('No tienes permisos para esta acción.');
    const { data, error } = await this.supabase.admin
      .from('quote_requests')
      .update({ status, attended_by: status === 'atendida' ? user.id : null, attended_at: status === 'atendida' ? new Date().toISOString() : null })
      .eq('id', id).select('*').maybeSingle();
    if (error) throw new ConflictException(error.message);
    if (!data) throw new NotFoundException('Solicitud no encontrada.');
    return data;
  }
}
