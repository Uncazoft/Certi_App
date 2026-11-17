import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { LIMITE_JSON } from './common/archivos/politica-archivos';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // En producción el backend va detrás del proxy del hosting (Render, Cloudflare):
  // sin esto todas las peticiones parecen venir de su IP y los límites de intentos
  // (login, códigos de grupo, verificación) bloquearían a todos a la vez.
  // TRUST_PROXY = número de proxies delante (Render = 1; Render + Cloudflare = 2).
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  // Firmas en base64 e importación del IEC viajan en JSON: ver LIMITE_JSON.
  app.useBodyParser('json', { limit: LIMITE_JSON });

  // Habilitar CORS: Angular (localhost:4200) y Flutter web (puerto variable
  // asignado por `flutter run -d chrome`), ambos en localhost/127.0.0.1.
  app.enableCors({
    origin: (origin, callback) => {
      if (
        !origin ||
        origin === (process.env.FRONTEND_URL ?? 'http://localhost:4200') ||
        /^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)
      ) {
        callback(null, true);
      } else {
        callback(new Error('Origen no permitido por CORS.'), false);
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });

  // Prefijo global para todas las rutas: /api/auth/*, /api/users/*
  app.setGlobalPrefix('api');

  // Validación automática de DTOs con class-validator
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,           // elimina campos no declarados en el DTO
      forbidNonWhitelisted: true, // lanza error si hay campos extra
      transform: true,           // convierte tipos automáticamente
    }),
  );

  await app.listen(process.env.PORT ?? 3000);
  console.log(`🚀 NestJS corriendo en: http://localhost:${process.env.PORT ?? 3000}/api`);
}
bootstrap();

