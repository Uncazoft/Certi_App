import { Controller, Get, Header } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  // GET /api/health — sin sesión; 200 si el servidor y la base de datos responden, 503 si no.
  @Get('health')
  @Header('Cache-Control', 'no-store')
  health() {
    return this.appService.health();
  }
}
