import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, signal } from '@angular/core';
import { HttpBackend, HttpClient, HttpContext, HttpErrorResponse, HttpInterceptorFn, HttpRequest, provideHttpClient, withInterceptors } from '@angular/common/http';
import { Observable } from 'rxjs';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { redInterceptor } from './red.interceptor';
import { idempotenciaInterceptor } from './idempotencia.interceptor';
import { sesionInterceptor } from './sesion.interceptor';
import { rastreoInterceptor } from './rastreo.interceptor';
import { SIN_INDICADOR } from './carga.interceptor';
import { ConectividadService } from '../services/conectividad.service';
import { AuthService } from '../services/auth.service';
import { Intento, conIntento } from '../services/intentos';
import { apiErrorMessage } from '../utils/api-error';

/**
 * P5: pruebas de fallas de red. Cada caso simula una falla real (sin respuesta,
 * servidor caído, respuesta perdida, sesión vencida) y comprueba que la app
 * reacciona como se diseñó en P0–P4.
 */

const URL = '/api/prueba';
const sinRed = { status: 0, statusText: 'Unknown Error' };

function montar(interceptores: HttpInterceptorFn[], extra: unknown[] = []) {
  TestBed.configureTestingModule({
    providers: [
      { provide: PLATFORM_ID, useValue: 'browser' },
      provideHttpClient(withInterceptors(interceptores)),
      provideHttpClientTesting(),
      ...(extra as never[]),
    ],
  });
  return { http: TestBed.inject(HttpClient), ctrl: TestBed.inject(HttpTestingController) };
}

/**
 * Servidor que nunca contesta (caso B). HttpClientTestingBackend no deja correr
 * el reloj simulado de rxjs, así que para los tiempos máximos se usa este.
 */
function montarSinRespuesta(interceptores: HttpInterceptorFn[]) {
  const pedidos: HttpRequest<unknown>[] = [];
  let vivos = 0; // un reintento reenvía el mismo objeto de petición: se cuentan suscripciones
  const abiertos = () => vivos;
  TestBed.configureTestingModule({
    providers: [
      { provide: PLATFORM_ID, useValue: 'browser' },
      provideHttpClient(withInterceptors(interceptores)),
      { provide: HttpBackend, useValue: { handle: (req: HttpRequest<unknown>) => new Observable(() => {
        pedidos.push(req);
        vivos++;
        return () => { vivos--; };
      }) } },
    ],
  });
  return { http: TestBed.inject(HttpClient), pedidos, abiertos };
}

function capturar<T>(o: { subscribe: (obs: { next: (v: T) => void; error: (e: unknown) => void }) => unknown }) {
  const r: { valor?: T; error?: HttpErrorResponse } = {};
  o.subscribe({ next: v => { r.valor = v; }, error: e => { r.error = e as HttpErrorResponse; } });
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
  // La comprobación de salud del administrador de conectividad no sale a la red en las pruebas.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('sin red en pruebas')));
});
afterEach(() => {
  TestBed.inject(HttpTestingController, null)?.verify();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('P5 · tiempos máximos y reintentos (caso B: el servidor no responde)', () => {
  it('una lectura sin respuesta se corta a los 20 s, se reintenta 2 veces y termina en 408 claro', async () => {
    // Sin variación aleatoria: esperas entre reintentos de 1 s y 2 s exactos.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { http, pedidos, abiertos } = montarSinRespuesta([redInterceptor]);
    const r = capturar(http.get(URL));
    const esperas = [1_000, 2_000];
    for (let i = 0; i < 3; i++) {
      expect(abiertos()).toBe(1);
      await vi.advanceTimersByTimeAsync(20_000); // se corta y se cancela
      expect(abiertos()).toBe(0);
      expect(pedidos).toHaveLength(i + 1);
      if (i < 2) await vi.advanceTimersByTimeAsync(esperas[i]);
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(pedidos).toHaveLength(3); // nunca un cuarto intento
    vi.mocked(Math.random).mockRestore();
    expect(r.error?.status).toBe(408);
    expect(r.error?.error.codigo).toBe('TIEMPO_AGOTADO');
    expect(r.error?.error.message).toContain('tardó demasiado');
  });

  it('un guardado sin respuesta NO se reintenta solo y avisa que pudo haberse guardado (caso F)', async () => {
    const { http, pedidos } = montarSinRespuesta([redInterceptor]);
    const r = capturar(http.post(URL, { a: 1 }));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(r.error).toBeUndefined(); // aún no se rinde
    await vi.advanceTimersByTimeAsync(5_001);
    expect(pedidos).toHaveLength(1);
    expect(r.error?.status).toBe(408);
    expect(r.error?.error.message).toContain('Es posible que sí se haya guardado');
  });

  it('lectura con corte de red: 3 intentos en total; si el segundo responde, el usuario ni lo nota', async () => {
    const { http, ctrl } = montar([redInterceptor]);
    const r = capturar(http.get<{ ok: boolean }>(URL));
    ctrl.expectOne(URL).flush(null, sinRed);
    await vi.advanceTimersByTimeAsync(3_000);
    ctrl.expectOne(URL).flush({ ok: true });
    expect(r.valor).toEqual({ ok: true });
    expect(r.error).toBeUndefined();
  });

  it('un rechazo de negocio (409) o un guardado con el servidor caído (503) no se reintentan', async () => {
    const { http, ctrl } = montar([redInterceptor]);
    const a = capturar(http.get(URL));
    ctrl.expectOne(URL).flush({ message: 'Ya existe.' }, { status: 409, statusText: 'Conflict' });
    const b = capturar(http.post(URL, {}));
    ctrl.expectOne(URL).flush({ codigo: 'SERVICIO_NO_DISPONIBLE' }, { status: 503, statusText: 'x' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ctrl.match(URL)).toHaveLength(0);
    expect(a.error?.status).toBe(409);
    expect(b.error?.status).toBe(503);
  });
});

describe('P5 · circuito abierto (el servidor está caído)', () => {
  it('las consultas de fondo no insisten; las del usuario sí salen; al responder algo se cierra', async () => {
    const { http, ctrl } = montar([redInterceptor]);
    const red = TestBed.inject(ConectividadService);
    red.reportarFallo(0, undefined);
    expect(red.circuitoAbierto()).toBe(true);

    const fondo = capturar(http.get(URL, { context: new HttpContext().set(SIN_INDICADOR, true) }));
    expect(ctrl.match(URL)).toHaveLength(0);
    expect(fondo.error?.status).toBe(0);

    capturar(http.get(URL));
    ctrl.expectOne(URL).flush({});
    expect(red.circuitoAbierto()).toBe(false);
    expect(red.estado()).toBe('reconectado');
  });

  it('la base de datos caída (503 SERVICIO_NO_DISPONIBLE) se distingue de un servidor apagado', async () => {
    const { http, ctrl } = montar([redInterceptor]);
    const red = TestBed.inject(ConectividadService);
    capturar(http.post(URL, {}));
    ctrl.expectOne(URL).flush({ codigo: 'SERVICIO_NO_DISPONIBLE' }, { status: 503, statusText: 'x' });
    expect(red.estado()).toBe('servicio_interno');
  });
});

describe('P5 · respuesta perdida y reintento del usuario (idempotencia)', () => {
  it('tras un corte, el reintento usa la MISMA clave: el servidor no lo ejecuta dos veces', async () => {
    const { http, ctrl } = montar([idempotenciaInterceptor]);
    const intento = new Intento();
    capturar(http.post(URL, { a: 1 }, { context: conIntento(intento) }));
    const primera = ctrl.expectOne(URL);
    const clave = primera.request.headers.get('Idempotency-Key');
    expect(clave).toMatch(/^[A-Za-z0-9_-]{16,100}$/);
    primera.flush(null, sinRed);

    capturar(http.post(URL, { a: 1 }, { context: conIntento(intento) }));
    const segunda = ctrl.expectOne(URL);
    expect(segunda.request.headers.get('Idempotency-Key')).toBe(clave);
    segunda.flush({ ok: true });

    // Con respuesta definitiva, la siguiente es otra operación.
    capturar(http.post(URL, { a: 2 }, { context: conIntento(intento) }));
    const tercera = ctrl.expectOne(URL);
    expect(tercera.request.headers.get('Idempotency-Key')).not.toBe(clave);
    tercera.flush({});
  });

  it('un rechazo de negocio libera la clave; datos distintos con la misma clave se reenvían una vez con clave nueva', async () => {
    const { http, ctrl } = montar([idempotenciaInterceptor]);
    const intento = new Intento();
    capturar(http.post(URL, {}, { context: conIntento(intento) }));
    const a = ctrl.expectOne(URL);
    const claveA = a.request.headers.get('Idempotency-Key');
    a.flush({ message: 'Dato inválido' }, { status: 400, statusText: 'Bad Request' });

    const r = capturar(http.post(URL, { b: 1 }, { context: conIntento(intento) }));
    const b = ctrl.expectOne(URL);
    const claveB = b.request.headers.get('Idempotency-Key');
    expect(claveB).not.toBe(claveA);
    b.flush({ codigo: 'IDEMPOTENCIA_DISTINTA' }, { status: 422, statusText: 'x' });
    const c = ctrl.expectOne(URL);
    expect(c.request.headers.get('Idempotency-Key')).not.toBe(claveB);
    c.flush({ ok: true });
    expect(r.valor).toEqual({ ok: true });
  });

  it('las lecturas nunca llevan clave', async () => {
    const { http, ctrl } = montar([idempotenciaInterceptor]);
    capturar(http.get(URL, { context: conIntento(new Intento()) }));
    const req = ctrl.expectOne(URL);
    expect(req.request.headers.has('Idempotency-Key')).toBe(false);
    req.flush({});
  });
});

describe('P5 · sesión vencida (caso D)', () => {
  function authFalso(renovar: () => Promise<string | null>) {
    return { isAuthenticated: signal(true), renovarSesion: vi.fn(renovar), sesionCerrada: vi.fn() };
  }
  const vencida = { status: 401, statusText: 'Unauthorized' };

  it('renueva con la cookie y repite la petición una vez con el token nuevo', async () => {
    const auth = authFalso(async () => 'nuevo');
    const { http, ctrl } = montar([sesionInterceptor], [{ provide: AuthService, useValue: auth }]);
    const r = capturar(http.get(URL));
    ctrl.expectOne(URL).flush({ codigo: 'SESION_INVALIDA' }, vencida);
    await vi.runAllTimersAsync();
    const repetida = ctrl.expectOne(URL);
    expect(repetida.request.headers.get('Authorization')).toBe('Bearer nuevo');
    repetida.flush({ ok: true });
    expect(r.valor).toEqual({ ok: true });
    expect(auth.sesionCerrada).not.toHaveBeenCalled();
  });

  it('si el servidor ya no acepta la sesión, se cierra con el motivo', async () => {
    const auth = authFalso(async () => null);
    const { http, ctrl } = montar([sesionInterceptor], [{ provide: AuthService, useValue: auth }]);
    const r = capturar(http.get(URL));
    ctrl.expectOne(URL).flush({ codigo: 'SESION_INVALIDA', message: 'Sesión revocada.' }, vencida);
    await vi.runAllTimersAsync();
    expect(auth.sesionCerrada).toHaveBeenCalledWith('Sesión revocada.');
    expect(r.error?.status).toBe(401);
  });

  it('si la renovación falla por la red, NO se saca al usuario', async () => {
    const auth = authFalso(async () => { throw new HttpErrorResponse(sinRed); });
    const { http, ctrl } = montar([sesionInterceptor], [{ provide: AuthService, useValue: auth }]);
    const r = capturar(http.get(URL));
    ctrl.expectOne(URL).flush({ codigo: 'SESION_INVALIDA' }, vencida);
    await vi.runAllTimersAsync();
    expect(auth.sesionCerrada).not.toHaveBeenCalled();
    expect(r.error?.status).toBe(0);
  });

  it('una contraseña incorrecta (401 en /auth/login) no intenta renovar', async () => {
    const auth = authFalso(async () => 'nuevo');
    const { http, ctrl } = montar([sesionInterceptor], [{ provide: AuthService, useValue: auth }]);
    capturar(http.post('/api/auth/login', {}));
    ctrl.expectOne('/api/auth/login').flush({ codigo: 'SESION_INVALIDA' }, vencida);
    await vi.runAllTimersAsync();
    expect(auth.renovarSesion).not.toHaveBeenCalled();
  });
});

describe('P5 · código de petición en los errores', () => {
  it('cada petición lleva su id y el error trae el del servidor', async () => {
    const { http, ctrl } = montar([rastreoInterceptor]);
    const r = capturar(http.get(URL));
    const req = ctrl.expectOne(URL);
    expect(req.request.headers.get('X-Request-Id')).toBeTruthy();
    req.flush({ message: 'Falló.' }, { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'srv12345-abc' } });
    expect(r.error?.error.idPeticion).toBe('srv12345-abc');
    expect(apiErrorMessage(r.error)).toBe('Falló. (código srv12345)');
  });

  it('un tiempo agotado (sin respuesta del servidor) muestra el id propio de la petición', async () => {
    const { http, pedidos } = montarSinRespuesta([rastreoInterceptor, redInterceptor]);
    const r = capturar(http.post(URL, {}));
    const id = pedidos[0].headers.get('X-Request-Id')!;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.error?.status).toBe(408);
    expect(apiErrorMessage(r.error)).toContain(`(código ${id.slice(0, 8)})`);
  });
});

describe('Consulta de pantalla fallida (el servicio devolvería "vacío")', () => {
  it('un error del servidor al leer avisa que puede faltar información; un 404, un guardado o una consulta de fondo no', async () => {
    const { http, ctrl } = montar([redInterceptor]);
    const red = TestBed.inject(ConectividadService);

    capturar(http.get(URL));
    ctrl.expectOne(URL).flush({ message: 'No existe.' }, { status: 404, statusText: 'Not Found' });
    capturar(http.post(URL, {}));
    ctrl.expectOne(URL).flush({}, { status: 500, statusText: 'x' });
    capturar(http.get(URL, { context: new HttpContext().set(SIN_INDICADOR, true) }));
    ctrl.expectOne(URL).flush({}, { status: 500, statusText: 'x' });
    expect(red.lecturaFallida()).toBe(false);

    capturar(http.get(URL));
    ctrl.expectOne(URL).flush({}, { status: 500, statusText: 'x' });
    expect(red.lecturaFallida()).toBe(true);
    red.descartarLecturaFallida();
    expect(red.lecturaFallida()).toBe(false);
  });
});
