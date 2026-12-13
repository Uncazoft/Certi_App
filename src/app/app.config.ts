import { ApplicationConfig, ErrorHandler, inject, isDevMode, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { AuthService } from './core/services/auth.service';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { cargaInterceptor } from './core/interceptors/carga.interceptor';
import { sesionInterceptor } from './core/interceptors/sesion.interceptor';
import { modoCandidatoInterceptor } from './core/services/modo-candidato.service';
import { apiServidorInterceptor } from './core/interceptors/api-servidor.interceptor';
import { redInterceptor } from './core/interceptors/red.interceptor';
import { idempotenciaInterceptor } from './core/interceptors/idempotencia.interceptor';
import { rastreoInterceptor } from './core/interceptors/rastreo.interceptor';
import { ReporteDeErrores } from './core/errores-cliente';

import { routes } from './app.routes';
import { provideClientHydration } from '@angular/platform-browser';
import { provideServiceWorker } from '@angular/service-worker';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: ReporteDeErrores },
    provideRouter(routes),
    // Antes de la primera pantalla se restaura la sesión con la cookie httpOnly.
    provideAppInitializer(() => inject(AuthService).iniciar()),
    provideClientHydration(),
    // App instalable y que abre sin red (solo la app; los datos de la API nunca se guardan aquí).
    provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerWhenStable:30000' }),
    // HttpClient con Fetch API (compatible con SSR de Angular). El interceptor
    // alimenta el indicador global de carga (<app-carga-global>).
    provideHttpClient(withFetch(), withInterceptors([apiServidorInterceptor, modoCandidatoInterceptor, rastreoInterceptor, redInterceptor, cargaInterceptor, idempotenciaInterceptor, sesionInterceptor])),
  ]
};

