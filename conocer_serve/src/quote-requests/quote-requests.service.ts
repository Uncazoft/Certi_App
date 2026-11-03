import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateQuoteRequestDto } from './dto/create-quote-request.dto';
import { ADMIN_ROLES } from '../common/roles';

type JwtUser = { id: string; role: string };
const MAX_POR_HORA = 5;
const HORA_MS = 60 * 60 * 1000;

/** Solicitud de cotización del módulo público (App CONOCER, lámina 6). */
@Injectable()
export class QuoteRequestsService {
  /** El endpoint es público: limita envíos por IP para frenar abuso. */
  private readonly intentos = new Map<string, number[]>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  private registrarIntento(ip: string) {
    const ahora = Date.now();
    const recientes = (this.intentos.get(ip) ?? []).filter((t) => ahora - t < HORA_MS);
    if (recientes.length >= MAX_POR_HORA) {
      throw new HttpException('Recibimos varias solicitudes desde tu conexión. Intenta más tarde.', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.intentos.set(ip, [...recientes, ahora]);
  }

  async create(dto: CreateQuoteRequestDto, ip: string) {
    // Campo oculto que solo llenan los bots: se responde igual, sin guardar nada.
    if (dto.website) return { ok: true };
    if (!dto.acepta_privacidad) throw new BadRequestException('Debes aceptar el uso de tus datos para responder la solicitud.');
    this.registrarIntento(ip);

    const { data, error } = await this.supabase.admin
      .from('quote_requests')
      .insert({
        nombre: dto.nombre.trim(),
        correo: dto.correo.trim().toLowerCase(),
        telefono: dto.telefono?.trim() || null,
        organizacion: dto.organizacion.trim(),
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
      message: `${dto.nombre.trim()} (${dto.organizacion.trim()}) pidió una cotización para ${dto.participantes} persona(s): ${dto.estandar.trim()}. Revísala en Reportes.`,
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
