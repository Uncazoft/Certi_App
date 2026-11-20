import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { NEVER, Observable, of, throwError } from 'rxjs';
import { AuthService, User } from './auth.service';
import { ApiService } from './api.service';
import { ColaSinConexionService, Pendiente } from './cola-sin-conexion.service';
import { EvaluacionPresencialService } from './evaluacion-presencial.service';
import { EvidencesService } from './evidences.service';
import { CoursesService } from './courses.service';

/** P5: abrir la app sin red, con el servidor lento o con la sesión ya cerrada; y la cola sin conexión. */

const PISTA = 'app_session';
const SALIDA = 'app_salida_pendiente';
const usuario: User = {
  id: 'u1', institution_name: null, email: 'ana@ejemplo.mx', full_name: 'Ana', role: 'EVALUADOR', phone: '555',
  avatar_url: null, avatar_status: null, is_active: true, created_at: '', updated_at: '',
};
const sinRed = () => throwError(() => new HttpErrorResponse({ status: 0 }));
const rechazo = () => throwError(() => new HttpErrorResponse({ status: 401, error: { codigo: 'SESION_INVALIDA' } }));

function montarAuth(post: (ruta: string, cuerpo: unknown) => Observable<unknown>) {
  const api = { post: vi.fn(post), get: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: PLATFORM_ID, useValue: 'browser' },
      { provide: ApiService, useValue: api },
      { provide: Router, useValue: { navigate: vi.fn() } },
    ],
  });
  return { auth: TestBed.inject(AuthService), api };
}

const conPista = () => localStorage.setItem(PISTA, JSON.stringify({ id: 'u1', role: 'EVALUADOR', full_name: 'Ana' }));

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('P5 · abrir la app y restaurar la sesión (cookie httpOnly)', () => {
  it('con red: recupera el token (solo en memoria) y el perfil; en el almacenamiento no quedan credenciales ni datos de contacto', async () => {
    conPista();
    const { auth } = montarAuth(() => of({ accessToken: 'tok', user: usuario }));
    await auth.iniciar();
    expect(auth.getToken()).toBe('tok');
    expect(auth.currentUser()?.email).toBe('ana@ejemplo.mx');
    const guardado = JSON.stringify(localStorage);
    expect(guardado).not.toContain('tok');
    expect(guardado).not.toContain('ana@ejemplo.mx');
    expect(guardado).not.toContain('555');
  });

  it('sin red: la app abre con la sesión (no saca al usuario) y renueva al volver la conexión', async () => {
    conPista();
    let red = false;
    const { auth, api } = montarAuth(() => (red ? of({ accessToken: 'tok', user: usuario }) : sinRed()));
    await auth.iniciar();
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.getToken()).toBeNull();

    red = true;
    await new Promise(r => setTimeout(r, 10)); // la red vuelve después, no en el mismo instante
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(auth.getToken()).toBe('tok'));
    expect(api.post).toHaveBeenCalledTimes(2);
  });

  it('con el servidor colgado: a los 8 s se sigue con la sesión guardada', async () => {
    vi.useFakeTimers();
    conPista();
    const { auth } = montarAuth(() => NEVER);
    let listo = false;
    void auth.iniciar().then(() => { listo = true; });
    await vi.advanceTimersByTimeAsync(7_900);
    expect(listo).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(listo).toBe(true);
    expect(auth.isAuthenticated()).toBe(true);
  });

  it('si el servidor ya no acepta la sesión (revocada o vencida), se borra', async () => {
    conPista();
    const { auth } = montarAuth(() => rechazo());
    await auth.iniciar();
    expect(auth.isAuthenticated()).toBe(false);
    expect(localStorage.getItem(PISTA)).toBeNull();
  });

  it('una sesión de la versión anterior (tokens en localStorage) pasa a la cookie y se borran los tokens', async () => {
    localStorage.setItem('app_access_token', 'viejo-acceso');
    localStorage.setItem('app_refresh_token', 'viejo-refresh');
    conPista();
    const { auth, api } = montarAuth(() => of({ accessToken: 'tok', user: usuario }));
    await auth.iniciar();
    expect(api.post).toHaveBeenCalledWith('/auth/refresh', { refreshToken: 'viejo-refresh' });
    expect(localStorage.getItem('app_refresh_token')).toBeNull();
    expect(localStorage.getItem('app_access_token')).toBeNull();
  });
});

describe('P5 · cerrar sesión sin red (equipo compartido)', () => {
  it('sin red, la salida queda pendiente y al abrir de nuevo se completa antes de entrar', async () => {
    conPista();
    let red = false;
    const { auth, api } = montarAuth((ruta) => (!red ? sinRed() : ruta === '/auth/logout' ? of({}) : of({ accessToken: 'tok', user: usuario })));
    await auth.logout();
    expect(auth.isAuthenticated()).toBe(false);
    expect(localStorage.getItem(SALIDA)).toBe('1');

    // Siguiente apertura, ya con red: se cierra en el servidor y NO se restaura la sesión.
    red = true;
    await auth.iniciar();
    expect(api.post).toHaveBeenLastCalledWith('/auth/logout', {});
    expect(localStorage.getItem(SALIDA)).toBeNull();
    expect(auth.getToken()).toBeNull();
  });

  it('iniciar sesión de nuevo quita la salida pendiente (no se cierra la sesión nueva)', async () => {
    localStorage.setItem(SALIDA, '1');
    const { auth } = montarAuth(() => of({ accessToken: 'tok', user: usuario }));
    expect((await auth.login('ana@ejemplo.mx', 'x')).success).toBe(true);
    expect(localStorage.getItem(SALIDA)).toBeNull();
  });
});

describe('P5 · cola sin conexión (evaluación presencial)', () => {
  function montarCola(asistencia: () => Promise<unknown>) {
    const presencial = { asistencia: vi.fn(asistencia) };
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: EvaluacionPresencialService, useValue: presencial },
        { provide: EvidencesService, useValue: {} },
        { provide: CoursesService, useValue: {} },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'u1' }) } },
      ],
    });
    const cola = TestBed.inject(ColaSinConexionService);
    // Almacén en memoria en lugar de IndexedDB.
    const almacen = new Map<string, Pendiente & { usuario?: string }>();
    (cola as unknown as { tx: unknown }).tx = async (_modo: string, op: (s: unknown) => unknown) => op({
      getAll: () => [...almacen.values()],
      put: (p: Pendiente) => almacen.set(p.id, p),
      delete: (id: string) => almacen.delete(id),
    });
    return { cola, almacen, presencial };
  }
  const pendiente = (id: string, creado: string, usuario = 'u1') => ({
    id, creado, usuario, tipo: 'asistencia' as const, processId: 'p-' + id, nombre: 'Candidato ' + id,
    body: { fecha: '2026-11-20', estado: 'presente' as const },
  });

  it('si se cae la red a la mitad, se detiene y conserva lo que falta, en orden', async () => {
    const { cola, almacen, presencial } = montarCola(() => Promise.reject(new HttpErrorResponse({ status: 0 })));
    almacen.set('b', pendiente('b', '2026-11-20T10:01:00Z'));
    almacen.set('a', pendiente('a', '2026-11-20T10:00:00Z'));
    await (cola as unknown as { recargar: () => Promise<void> }).recargar();
    await cola.sincronizar();
    expect(presencial.asistencia).toHaveBeenCalledTimes(1);
    expect(presencial.asistencia).toHaveBeenCalledWith('p-a', expect.anything()); // el más antiguo primero
    expect(almacen.size).toBe(2);
  });

  it('lo que el servidor rechaza se reporta y se quita; lo demás se envía', async () => {
    let n = 0;
    const { cola, almacen } = montarCola(() => (n++ === 0
      ? Promise.reject(new HttpErrorResponse({ status: 403, error: { message: 'Ya no eres el evaluador.' } }))
      : Promise.resolve({})));
    almacen.set('a', pendiente('a', '2026-11-20T10:00:00Z'));
    almacen.set('b', pendiente('b', '2026-11-20T10:01:00Z'));
    await (cola as unknown as { recargar: () => Promise<void> }).recargar();
    await cola.sincronizar();
    expect(almacen.size).toBe(0);
    expect(cola.rechazados()).toEqual(['Candidato a: Ya no eres el evaluador.']);
  });

  it('en un equipo compartido no se envía lo que capturó otra persona', async () => {
    const { cola, almacen, presencial } = montarCola(() => Promise.resolve({}));
    almacen.set('a', pendiente('a', '2026-11-20T10:00:00Z', 'otro'));
    await (cola as unknown as { recargar: () => Promise<void> }).recargar();
    await cola.sincronizar();
    expect(presencial.asistencia).not.toHaveBeenCalled();
    expect(almacen.size).toBe(1);
  });
});
