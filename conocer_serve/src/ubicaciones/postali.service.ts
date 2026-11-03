import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Lo que Sepomex dice de un código postal, ya resumido para los formularios. */
export interface DatosCodigoPostal {
  cp: string;
  estado: string;
  municipio: string;
  ciudad: string | null;
  colonias: string[];
}

const DIA_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRADAS = 5000;

/**
 * Consulta de códigos postales de Sepomex mediante la API pública de Postali.
 * Devuelve `false` si el CP no existe y `null` si no se pudo consultar; los
 * errores no se guardan en caché para que el siguiente intento vuelva a preguntar.
 */
@Injectable()
export class PostaliService {
  private readonly cache = new Map<string, { valor: DatosCodigoPostal | false; vence: number }>();
  private readonly url: string;
  private readonly pais: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService) {
    this.url = (config.get<string>('POSTALI_URL') ?? 'https://postali.app/api/v1').replace(/\/+$/, '');
    this.pais = config.get<string>('POSTALI_PAIS') ?? 'mx';
    this.timeoutMs = Number(config.get<string>('POSTALI_TIMEOUT') ?? 5) * 1000;
  }

  async consultar(cp: string): Promise<DatosCodigoPostal | false | null> {
    const enCache = this.cache.get(cp);
    if (enCache && enCache.vence > Date.now()) return enCache.valor;

    let respuesta: Response;
    try {
      respuesta = await fetch(`${this.url}/${this.pais}/cp/${cp}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return null;
    }
    if (respuesta.status === 404) {
      this.guardar(cp, false, DIA_MS);
      return false;
    }
    if (!respuesta.ok) return null;

    let cuerpo: any;
    try { cuerpo = await respuesta.json(); } catch { return null; }
    if (typeof cuerpo?.estado !== 'string' || typeof cuerpo?.municipio !== 'string') return null;

    const asentamientos: { nombre?: unknown; ciudad?: unknown }[] = Array.isArray(cuerpo.asentamientos) ? cuerpo.asentamientos : [];
    const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const colonias = [...new Set(asentamientos.map((a) => texto(a.nombre)).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'es'));
    const ciudad = asentamientos.map((a) => texto(a.ciudad)).find(Boolean) ?? null;

    const datos: DatosCodigoPostal = { cp, estado: cuerpo.estado.trim(), municipio: cuerpo.municipio.trim(), ciudad, colonias };
    this.guardar(cp, datos, 30 * DIA_MS);
    return datos;
  }

  private guardar(cp: string, valor: DatosCodigoPostal | false, duracion: number) {
    // Map conserva el orden de inserción: se descarta lo más antiguo.
    if (this.cache.size >= MAX_ENTRADAS) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(cp, { valor, vence: Date.now() + duracion });
  }
}
