import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { FiltroServicioCaido } from './common/filtro-servicio-caido';
import { rastreo } from './common/rastreo';
import { IdempotenciaInterceptor } from './common/idempotencia.interceptor';
import { ComoCandidatoInterceptor } from './common/como-candidato.interceptor';
import { SupabaseService } from './supabase/supabase.service';
import { NestExpressApplication } from '@nestjs/platform-express';
import { LIMITE_JSON } from './common/archivos/politica-archivos';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RequestHandler } from 'express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // En producción el backend va detrás del proxy del hosting (Render, Cloudflare):
  // sin esto todas las peticiones parecen venir de su IP y los límites de intentos
  // (login, códigos de grupo, verificación) bloquearían a todos a la vez.
  // TRUST_PROXY = número de proxies delante (Render = 1; Render + Cloudflare = 2).
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  // Firmas en base64 e importación del IEC viajan en JSON: ver LIMITE_JSON.
  app.useBodyParser('json', { limit: LIMITE_JSON });
  // Cada petición con su X-Request-Id, en la respuesta y en los registros.
  app.use(rastreo());

  // Habilitar CORS: dominios configurados en FRONTEND_URL (con y sin www),
  // además de Angular/Flutter en localhost durante desarrollo.
  const origenesPermitidos = new Set<string>();
  for (const crudo of (process.env.FRONTEND_URL ?? 'http://localhost:4200').split(',')) {
    const limpio = crudo.trim().replace(/\/+$/, '');
    if (!limpio) continue;
    origenesPermitidos.add(limpio);
    try {
      const u = new URL(limpio);
      const alterno = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
      if (u.hostname !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
        origenesPermitidos.add(`${u.protocol}//${alterno}${u.port ? ':' + u.port : ''}`);
      }
    } catch {
      // Ignorar URLs mal formadas en FRONTEND_URL
    }
  }

  app.enableCors({
    origin: (origin, callback) => {
      if (
        !origin ||
        origenesPermitidos.has(origin.replace(/\/+$/, '')) ||
        /^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)
      ) {
        callback(null, true);
      } else {
        // Sin cabeceras CORS: el navegador bloquea la respuesta. (Un Error aquí acababa en 500.)
        callback(null, false);
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id', 'X-Actuar-Como'],
    exposedHeaders: ['Idempotent-Replay', 'X-Request-Id'],
    credentials: true,
  });

  // Prefijo global para todas las rutas: /api/auth/*, /api/users/*
  app.setGlobalPrefix('api');

  // Supabase sin responder → 503 SERVICIO_NO_DISPONIBLE (no un 409/500 técnico).
  app.useGlobalFilters(new FiltroServicioCaido(app.get(HttpAdapterHost).httpAdapter));

  // Escrituras con Idempotency-Key: un reintento tras un corte no se ejecuta dos veces.
  // El evaluador en "Mi certificación" se atiende como candidato (X-Actuar-Como).
  app.useGlobalInterceptors(new IdempotenciaInterceptor(app.get(SupabaseService)), new ComoCandidatoInterceptor());

  // Validación automática de DTOs con class-validator
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,           // elimina campos no declarados en el DTO
      forbidNonWhitelisted: true, // lanza error si hay campos extra
      transform: true,           // convierte tipos automáticamente
    }),
  );

  const conFront = await montarFront(app);

  await app.listen(process.env.PORT ?? 3000);
  console.log(`🚀 NestJS corriendo en: http://localhost:${process.env.PORT ?? 3000}/api`);
  if (conFront) console.log(`🌐 Frontend (Angular SSR) en: http://localhost:${process.env.PORT ?? 3000}/`);
}

/**
 * Un solo sistema: con `--con-front` (o SERVIR_FRONT=1) este mismo servidor
 * sirve también el frontend de Angular con SSR, en el mismo puerto y dominio.
 * La API queda en /api y todo lo demás lo atiende Angular. Requiere el build
 * del front (`npm run build` en la raíz). Sin la bandera, el backend funciona
 * solo, como siempre.
 */
async function montarFront(app: NestExpressApplication): Promise<boolean> {
  if (!process.argv.includes('--con-front') && process.env.SERVIR_FRONT !== '1') return false;
  const servidor = process.env.FRONT_SERVER ?? join(__dirname, '../../dist/LAndingpage/server/server.mjs');
  if (!existsSync(servidor)) {
    throw new Error(`No encontré el build del frontend en ${servidor}. Corre "npm run build" en la raíz del proyecto.`);
  }
  // server.mjs exporta reqHandler y no abre su propio puerto cuando se importa.
  const { reqHandler } = (await import(pathToFileURL(servidor).href)) as { reqHandler: RequestHandler };
  app.use(((req, res, next) => (req.path === '/api' || req.path.startsWith('/api/') ? next() : reqHandler(req, res, next))) as RequestHandler);
  return true;
}
bootstrap();

