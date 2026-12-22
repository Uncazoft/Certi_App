import { RenderMode, ServerRoute } from '@angular/ssr';

/** Páginas con sesión o con datos de una persona: fuera de los buscadores. */
const NO_INDEXAR = { 'X-Robots-Tag': 'noindex' };

export const serverRoutes: ServerRoute[] = [
  // Contenido dinámico por token/folio — no se puede prerenderizar en build time.
  {
    path: 'verificar',
    renderMode: RenderMode.Server
  },
  {
    path: 'verificar/:ref',
    renderMode: RenderMode.Server,
    headers: NO_INDEXAR
  },
  // La sesión se restaura en el navegador (cookie de /api/auth + token en memoria): en el servidor no hay sesión y el guard
  // mandaba a /login en cada recarga. Estas rutas se renderizan en el navegador.
  {
    path: 'dashboard',
    renderMode: RenderMode.Client,
    headers: NO_INDEXAR
  },
  {
    path: 'expediente/:id',
    renderMode: RenderMode.Client,
    headers: NO_INDEXAR
  },
  {
    path: 'login',
    renderMode: RenderMode.Client,
    headers: NO_INDEXAR
  },
  {
    path: 'registro',
    renderMode: RenderMode.Client
  },
  // El catálogo se carga de la API en el navegador (y lee ?q= de la URL).
  {
    path: 'certificaciones',
    renderMode: RenderMode.Client
  },
  {
    path: '**',
    renderMode: RenderMode.Prerender
  }
];
