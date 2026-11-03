import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { PostaliService, DatosCodigoPostal } from './postali.service';
import { entidadDelCatalogo, mismaEntidad, normalizar } from './entidades';

export type ConsultaCodigoPostal = DatosCodigoPostal & { fuente: 'sepomex' | 'local' };

const MAX_POR_MINUTO = 60;
const MINUTO_MS = 60 * 1000;

/**
 * Código postal → estado, municipio y colonias. Primero Sepomex; si el servicio
 * está caído, las colonias que ya se registraron en la tabla `ubicaciones`.
 */
@Injectable()
export class UbicacionesService {
  private readonly consultas = new Map<string, number[]>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly postali: PostaliService,
  ) {}

  /** Límite por usuario para no agotar la API externa. */
  registrarConsulta(userId: string) {
    const ahora = Date.now();
    const recientes = (this.consultas.get(userId) ?? []).filter((t) => ahora - t < MINUTO_MS);
    if (recientes.length >= MAX_POR_MINUTO) {
      throw new HttpException('Hiciste muchas consultas seguidas. Intenta en un minuto.', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.consultas.set(userId, [...recientes, ahora]);
  }

  /** `'no_existe'` si Sepomex no conoce el CP; `null` si no hay forma de saberlo. */
  async consultarPorCP(cp: string): Promise<ConsultaCodigoPostal | 'no_existe' | null> {
    const oficial = await this.postali.consultar(cp);
    if (oficial) return { ...oficial, fuente: 'sepomex' };
    if (oficial === false) return 'no_existe';

    const { data, error } = await this.supabase.admin
      .from('ubicaciones').select('colonia, municipio, ciudad, estado').eq('codigo_postal', cp);
    const filas = (data ?? []) as { colonia: string; municipio: string | null; ciudad: string | null; estado: string | null }[];
    if (error || !filas.length) return null;
    return {
      cp,
      estado: filas[0].estado ?? '',
      municipio: filas[0].municipio ?? '',
      ciudad: filas[0].ciudad,
      colonias: [...new Set(filas.map((f) => f.colonia))].sort((a, b) => a.localeCompare(b, 'es')),
      fuente: 'local',
    };
  }

  /**
   * Antes de guardar la ficha: el CP debe existir y, con datos oficiales,
   * municipio y entidad se toman de Sepomex en lugar de lo que mandó el navegador.
   * Si el servicio está caído solo se exigen los 5 dígitos.
   */
  async alinearDomicilio(form: Record<string, any>): Promise<{ form: Record<string, any>; oficial: ConsultaCodigoPostal | null }> {
    if (form['cp'] === undefined) return { form, oficial: null };
    const cp = String(form['cp'] ?? '').trim();
    if (!/^\d{5}$/.test(cp)) throw new BadRequestException('El código postal debe tener 5 dígitos.');

    const consulta = await this.consultarPorCP(cp);
    if (consulta === 'no_existe') throw new BadRequestException('El código postal no existe. Revísalo.');
    if (consulta?.fuente !== 'sepomex') return { form: { ...form, cp }, oficial: null };

    const ciudad = String(form['ciudad'] ?? '');
    const aceptadas = [consulta.municipio, consulta.ciudad].filter(Boolean).map((v) => normalizar(v!));
    return {
      form: {
        ...form,
        cp,
        ciudad: aceptadas.includes(normalizar(ciudad)) ? ciudad : consulta.municipio,
        entidadFederativa: mismaEntidad(String(form['entidadFederativa'] ?? ''), consulta.estado)
          ? form['entidadFederativa']
          : entidadDelCatalogo(consulta.estado),
      },
      oficial: consulta,
    };
  }

  /**
   * Guarda la colonia elegida como respaldo para cuando Sepomex no responda.
   * Solo con datos oficiales, para no servir a otros lo que alguien escribió a mano.
   * Nunca impide guardar la ficha.
   */
  async guardarColonia(oficial: ConsultaCodigoPostal, colonia: string, userId: string) {
    const nombre = (colonia ?? '').trim().slice(0, 150);
    if (!nombre) return;
    const { error } = await this.supabase.admin.from('ubicaciones').upsert({
      codigo_postal: oficial.cp,
      colonia: nombre,
      municipio: oficial.municipio.slice(0, 150),
      ciudad: oficial.ciudad?.slice(0, 150) ?? null,
      estado: oficial.estado.slice(0, 100),
      created_by: userId,
    }, { onConflict: 'codigo_postal,colonia', ignoreDuplicates: true });
    if (error) console.warn('[UbicacionesService] No se guardó la colonia de respaldo:', error.message);
  }
}
