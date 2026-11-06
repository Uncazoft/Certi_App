import { Global, Module } from '@nestjs/common';
import { SesionesService } from './sesiones.service';

/** Global: lo usan la estrategia JWT, usuarios y el centro de control. */
@Global()
@Module({
  providers: [SesionesService],
  exports: [SesionesService],
})
export class SesionesModule {}
