import { Test, TestingModule } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { SupabaseService } from './supabase/supabase.service';

/** Supabase falso: la consulta de salud responde con `error` o sin él. */
function supabaseQue(error: unknown) {
  return { admin: { from: () => ({ select: () => ({ limit: async () => ({ data: [], error }) }) }) } };
}

async function controlador(error: unknown) {
  const app: TestingModule = await Test.createTestingModule({
    controllers: [AppController],
    providers: [AppService, { provide: SupabaseService, useValue: supabaseQue(error) }],
  }).compile();
  return app.get<AppController>(AppController);
}

describe('AppController', () => {
  it('should return "Hello World!"', async () => {
    expect((await controlador(null)).getHello()).toBe('Hello World!');
  });

  it('health: 200 cuando la base de datos responde', async () => {
    await expect((await controlador(null)).health()).resolves.toMatchObject({ estado: 'ok', base_datos: 'ok' });
  });

  it('health: 503 cuando la base de datos no responde', async () => {
    await expect((await controlador({ message: 'fetch failed' })).health()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
