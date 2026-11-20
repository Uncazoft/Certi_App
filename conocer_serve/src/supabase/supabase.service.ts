import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { fetchConLimite, MS_ARCHIVOS, MS_CONSULTA } from '../common/red';

@Injectable()
export class SupabaseService {
  private readonly client: SupabaseClient;
  private readonly adminClient: SupabaseClient;

  constructor(private readonly config: ConfigService) {
    const url = this.config.getOrThrow<string>('SUPABASE_URL');
    const anonKey = this.config.getOrThrow<string>('SUPABASE_ANON_KEY');
    const serviceRoleKey = this.config.getOrThrow<string>('SUPABASE_SERVICE_ROLE_KEY');

    // Ninguna llamada a Supabase espera para siempre (configurable en milisegundos).
    const global = {
      fetch: fetchConLimite(
        Number(this.config.get<string>('SUPABASE_TIMEOUT_MS') ?? MS_CONSULTA),
        Number(this.config.get<string>('SUPABASE_ARCHIVOS_TIMEOUT_MS') ?? MS_ARCHIVOS),
      ),
    };

    // Cliente anónimo — para operaciones de auth (login/register)
    this.client = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global,
    });

    // Cliente con service_role — para operaciones administrativas (gestión de usuarios)
    this.adminClient = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global,
    });
  }

  /** Cliente anónimo (auth pública) */
  get supabase(): SupabaseClient {
    return this.client;
  }

  /** Cliente con privilegios de admin (service_role) */
  get admin(): SupabaseClient {
    return this.adminClient;
  }
}
