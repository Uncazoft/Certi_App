import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Header,
  Request,
  Req,
  Res,
} from '@nestjs/common';
import type { Request as ExpressRequest, Response } from 'express';
import { leerCookie, ponerCookieSesion, quitarCookieSesion } from './cookie-sesion';
import { sesionInvalida } from '../sesiones/sesiones.service';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { SubmitFichaRegistroDto } from './dto/submit-ficha-registro.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { RefreshDto } from './dto/refresh.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string; role: string };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * POST /api/auth/login
   * Body: { email, password }
   * Response: { accessToken, user } + cookie httpOnly con el refresh
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    return this.entregar(req, res, await this.authService.login(dto, req.ip ?? null));
  }

  /**
   * POST /api/auth/register
   * Body: { full_name, email, password, phone?, role?, institution_name? }
   * Response: { accessToken, user } + cookie httpOnly con el refresh
   */
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() dto: RegisterDto, @Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    return this.entregar(req, res, await this.authService.register(dto, req.ip ?? null));
  }

  /**
   * GET /api/auth/sesion — ¿mi sesión sigue vigente? El guard ya lo decide
   * (cuenta activa, rol y que no se hayan cerrado sus sesiones); la app lo
   * consulta cada minuto para sacar al usuario en cuanto se le cierra la sesión.
   */
  @Get('sesion')
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  sesion() {
    return { vigente: true };
  }

  /**
   * GET /api/auth/me
   * Header: Authorization: Bearer <token>
   * Response: SafeUser
   */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  getMe(@Request() req: AuthenticatedRequest) {
    return this.authService.getMe(req.user.id);
  }

  /**
   * PATCH /api/auth/me/ficha-registro
   * Header: Authorization: Bearer <token>
   * Body: { ...campos de la ficha } — se guarda tal cual en ficha_registro_data.
   * Ficha de registro GENERAL de la cuenta (no ligada a una certificación en
   * particular): se llena una sola vez, justo después de crear la cuenta.
   * Response: SafeUser (ya con ficha_registro_submitted_at actualizado)
   */
  @Patch('me/ficha-registro')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  submitFichaRegistro(@Body() dto: SubmitFichaRegistroDto, @Request() req: AuthenticatedRequest) {
    return this.authService.submitFichaRegistro(req.user.id, dto.form_data);
  }

  /**
   * GET /api/auth/me/ficha-registro
   * Header: Authorization: Bearer <token>
   * Devuelve la Ficha de Registro del propio usuario autenticado.
   * Disponible para cualquier rol (el usuario ve su propia ficha).
   */
  @Get('me/ficha-registro')
  @UseGuards(JwtAuthGuard)
  getMyFichaRegistro(@Request() req: AuthenticatedRequest) {
    return this.authService.getMyFichaRegistro(req.user.id);
  }

  /**
   * POST /api/auth/me/change-password
   * Header: Authorization: Bearer <token>
   * Body: { current_password, new_password, confirm_password }
   * Permite al usuario cambiar su propia contraseña.
   * Verifica la contraseña actual antes de actualizar.
   */
  @Post('me/change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  changePassword(@Body() dto: ChangePasswordDto, @Request() req: AuthenticatedRequest) {
    return this.authService.changePassword(
      req.user.id,
      dto.current_password,
      dto.new_password,
      dto.confirm_password,
    );
  }

  /**
   * POST /api/auth/refresh
   * Cookie httpOnly certiapp_rt (o, una sola vez, { refreshToken } en el body
   * para migrar sesiones de la versión que lo guardaba en localStorage).
   * Renueva el access token (dura JWT_EXPIRES_IN) sin volver a pedir contraseña.
   * Si las sesiones se revocaron, la cuenta se desactivó o el refresh venció,
   * responde 401 SESION_INVALIDA y el frontend manda al login.
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshDto, @Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    const token = leerCookie(req) ?? dto.refreshToken;
    if (!token) throw sesionInvalida('No hay una sesión iniciada.');
    try {
      return this.entregar(req, res, await this.authService.refreshFromToken(token));
    } catch (e) {
      quitarCookieSesion(req, res);
      throw e;
    }
  }

  /**
   * POST /api/auth/logout
   * Con la cookie de sesión (no hace falta un access token vigente): invalida
   * el refresh en la BD y borra la cookie, aunque ya esté vencida.
   */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    const token = leerCookie(req);
    quitarCookieSesion(req, res);
    if (token) await this.authService.logoutDesdeRefresh(token);
    return { message: 'Sesión cerrada correctamente.' };
  }

  /** El refresh va en la cookie; al navegador solo le llega el access token. */
  private entregar<T extends { refreshToken: string }>(req: ExpressRequest, res: Response, r: T): Omit<T, 'refreshToken'> {
    const { refreshToken, ...resto } = r;
    ponerCookieSesion(req, res, refreshToken);
    return resto;
  }
}
