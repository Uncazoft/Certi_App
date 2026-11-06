import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfiguracionController } from './configuracion.controller';
import { ConfiguracionService } from './configuracion.service';
import { MantenimientoInterceptor } from './mantenimiento.interceptor';

/** Global: auth, cotizaciones y certificados consultan el modo mantenimiento y los módulos. */
@Global()
@Module({
  controllers: [ConfiguracionController],
  providers: [ConfiguracionService, { provide: APP_INTERCEPTOR, useClass: MantenimientoInterceptor }],
  exports: [ConfiguracionService],
})
export class ConfiguracionModule {}
