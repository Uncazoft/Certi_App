import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // Contenido dinámico por token/folio — no se puede prerenderizar en build time.
  {
    path: 'verificar',
    renderMode: RenderMode.Server
  },
  {
    path: 'verificar/:ref',
    renderMode: RenderMode.Server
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
