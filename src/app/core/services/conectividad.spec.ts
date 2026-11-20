import { clasificarFallo, esperaConJitter } from './conectividad.service';
import { tiempoMaximo, MS_GUARDADO, MS_LECTURA, MS_SUBIDA } from '../interceptors/red.interceptor';
import { esFallaDeRed } from '../utils/api-error';

describe('conectividad: clasificar fallos', () => {
  it('sin respuesta: sin internet si el dispositivo está desconectado; si no, servidor caído', () => {
    expect(clasificarFallo(0, undefined, false)).toBe('sin_internet');
    expect(clasificarFallo(0, undefined, true)).toBe('servidor_no_disponible');
    expect(clasificarFallo(408, 'TIEMPO_AGOTADO', true)).toBe('servidor_no_disponible');
  });
  it('la base de datos caída es un servicio interno; mantenimiento y errores de negocio no son de red', () => {
    expect(clasificarFallo(503, 'SERVICIO_NO_DISPONIBLE', true)).toBe('servicio_interno');
    expect(clasificarFallo(502, undefined, true)).toBe('servidor_no_disponible');
    expect(clasificarFallo(503, 'MANTENIMIENTO', true)).toBeNull();
    expect(clasificarFallo(409, undefined, true)).toBeNull();
    expect(clasificarFallo(401, 'SESION_INVALIDA', true)).toBeNull();
  });
});

describe('conectividad: espera creciente con límite', () => {
  it('duplica la espera hasta 60 s y varía ±20 %', () => {
    expect(esperaConJitter(0, 0.5)).toBe(5_000);
    expect(esperaConJitter(1, 0.5)).toBe(10_000);
    expect(esperaConJitter(10, 0.5)).toBe(60_000);
    expect(esperaConJitter(0, 0)).toBe(4_000);
    expect(esperaConJitter(0, 1)).toBe(6_000);
  });
});

describe('tiempo máximo por tipo de petición', () => {
  it('lecturas, guardados y subidas tienen límites distintos; se puede fijar otro', () => {
    expect(tiempoMaximo('GET', false, null)).toBe(MS_LECTURA);
    expect(tiempoMaximo('POST', false, null)).toBe(MS_GUARDADO);
    expect(tiempoMaximo('POST', true, null)).toBe(MS_SUBIDA);
    expect(tiempoMaximo('GET', false, 60_000)).toBe(60_000);
  });
  it('el tiempo agotado cuenta como falla de red; un rechazo del servidor no', () => {
    expect(esFallaDeRed({ status: 408, error: { codigo: 'TIEMPO_AGOTADO' } })).toBe(true);
    expect(esFallaDeRed({ status: 0 })).toBe(true);
    expect(esFallaDeRed({ status: 409, error: { message: 'Ya está completo' } })).toBe(false);
  });
});

describe('P1: reintentos de lectura e idempotencia', () => {
  it('solo se reintentan fallas de red o del servidor, nunca errores de negocio ni mantenimiento', async () => {
    const { reintentable } = await import('../interceptors/red.interceptor');
    const { HttpErrorResponse } = await import('@angular/common/http');
    const { TimeoutError } = await import('rxjs');
    expect(reintentable(new TimeoutError())).toBe(true);
    expect(reintentable(new HttpErrorResponse({ status: 0 }))).toBe(true);
    expect(reintentable(new HttpErrorResponse({ status: 503, error: { codigo: 'SERVICIO_NO_DISPONIBLE' } }))).toBe(true);
    expect(reintentable(new HttpErrorResponse({ status: 503, error: { codigo: 'MANTENIMIENTO' } }))).toBe(false);
    expect(reintentable(new HttpErrorResponse({ status: 409 }))).toBe(false);
    expect(reintentable(new HttpErrorResponse({ status: 401 }))).toBe(false);
  });

  it('la clave se conserva hasta una respuesta definitiva; la fija nunca cambia', async () => {
    const { Intento } = await import('./intentos');
    const i = new Intento();
    const k = i.tomar();
    expect(i.tomar()).toBe(k);          // reintento tras un corte: misma clave
    i.renovar();
    expect(i.tomar()).not.toBe(k);      // los datos cambiaron: clave nueva
    i.terminar();
    expect(i.tomar()).not.toBe(k);      // operación terminada: la siguiente es otra
    const fija = Intento.fijo('pendiente-123');
    fija.terminar(); fija.renovar();
    expect(fija.tomar()).toBe('pendiente-123');
  });
});
