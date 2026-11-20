import type { Request } from 'express';
import { leerCookie, segundosRestantes } from './cookie-sesion';

const conCookie = (cookie?: string) => ({ headers: { cookie } }) as unknown as Request;
const jwtCon = (payload: object) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;

describe('cookie de sesión', () => {
  it('lee la cookie por nombre entre otras', () => {
    expect(leerCookie(conCookie('a=1; certiapp_rt=abc.def; b=2'))).toBe('abc.def');
    expect(leerCookie(conCookie('certiapp_rt_otra=1'))).toBeNull();
    expect(leerCookie(conCookie(undefined))).toBeNull();
    expect(leerCookie(conCookie('certiapp_rt='))).toBeNull();
  });
  it('la cookie dura lo que le queda al refresh token', () => {
    const ahora = 1_000_000_000_000;
    expect(segundosRestantes(jwtCon({ exp: ahora / 1000 + 3600 }), ahora)).toBe(3600);
    expect(segundosRestantes(jwtCon({ exp: ahora / 1000 - 5 }), ahora)).toBe(0);
    expect(segundosRestantes('no-es-jwt', ahora)).toBe(0);
  });
});
