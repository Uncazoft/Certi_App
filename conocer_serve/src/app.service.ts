import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { SupabaseService } from './supabase/supabase.service';

@Injectable()
export class AppService {
  constructor(private readonly supabase: SupabaseService) {}

  getHello(): string {
    return 'Hello World!';
  }

  /**
   * Salud para monitores y para el front (al reconectar): el servidor responde y
   * la base de datos contesta. Público y sin datos: solo el estado y cuánto tardó.
   */
  async health() {
    const inicio = Date.now();
    const { error } = await this.supabase.admin.from('users').select('id').limit(1);
    const ms = Date.now() - inicio;
    if (error) throw new ServiceUnavailableException({ estado: 'degradado', base_datos: 'sin_respuesta', ms, codigo: 'SERVICIO_NO_DISPONIBLE' });
    return { estado: 'ok', base_datos: 'ok', ms };
  }
}
