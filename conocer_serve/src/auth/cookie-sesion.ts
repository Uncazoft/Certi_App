import type { CookieOptions, Request, Response } from 'express';

/**
 * El refresh token viaja en una cookie httpOnly: el JavaScript de la página
 * (y por tanto un XSS) no puede leerlo. SameSite=Strict evita que otro sitio
 * la use (CSRF) y la ruta la limita a /api/auth. El access token, que dura
 * 15 min, lo guarda el frontend solo en memoria.
 */
export const COOKIE_SESION = 'certiapp_rt';

function opciones(req: Request): CookieOptions {
  // Secure cuando llega por https (con trust proxy, también detrás del proxy).
  return { httpOnly: true, secure: req.secure, sameSite: 'strict', path: '/api/auth' };
}

/** Lee una cookie de la cabecera (sin cookie-parser). */
export function leerCookie(req: Request, nombre = COOKIE_SESION): string | null {
  const cabecera = req.headers.cookie;
  if (!cabecera) return null;
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()) || null; } catch { return null; }
    }
  }
  return null;
}

/** Segundos hasta que vence un JWT (campo exp), para que la cookie dure lo mismo. */
export function segundosRestantes(jwt: string, ahora = Date.now()): number {
  try {
    const exp = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')).exp;
    return typeof exp === 'number' ? Math.max(0, Math.floor(exp - ahora / 1000)) : 0;
  } catch {
    return 0;
  }
}

export function ponerCookieSesion(req: Request, res: Response, refreshToken: string) {
  res.cookie(COOKIE_SESION, refreshToken, { ...opciones(req), maxAge: segundosRestantes(refreshToken) * 1000 });
}

export function quitarCookieSesion(req: Request, res: Response) {
  res.clearCookie(COOKIE_SESION, opciones(req));
}
