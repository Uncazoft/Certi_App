import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { cargaInterceptor } from './core/interceptors/carga.interceptor';
import { sesionInterceptor } from './core/interceptors/sesion.interceptor';
import { apiServidorInterceptor } from './core/interceptors/api-servidor.interceptor';

import { routes } from './app.routes';
import { provideClientHydration } from '@angular/platform-browser';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideClientHydration(),
    // HttpClient con Fetch API (compatible con SSR de Angular). El interceptor
    // alimenta el indicador global de carga (<app-carga-global>).
    provideHttpClient(withFetch(), withInterceptors([apiServidorInterceptor, cargaInterceptor, sesionInterceptor])),
  ]
};

