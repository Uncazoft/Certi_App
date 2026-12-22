import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

/**
 * Example Express Rest API endpoints can be defined here.
 * Uncomment and define endpoints as necessary.
 *
 * Example:
 * ```ts
 * app.get('/api/{*splat}', (req, res) => {
 *   // Handle API request
 * });
 * ```
 */

/**
 * /.well-known (p. ej. assetlinks.json para publicar la app como TWA en Google Play):
 * express.static ignora las carpetas que empiezan con punto, así que se sirve aparte.
 * Los archivos van en public/.well-known/.
 */
app.use('/.well-known', express.static(join(browserDistFolder, '.well-known'), { index: false, redirect: false }));

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
    // Lo que no lleva hash en el nombre no se guarda un año: si no, la app instalada no se enteraría de versiones nuevas.
    setHeaders: (res, ruta) => {
      // Íconos incluidos: sin hash, un año en caché dejaba en algunos navegadores (tablets) el ícono viejo de Angular.
      if (/(ngsw-worker\.js|ngsw\.json|safety-worker\.js|worker-basic\.min\.js|manifest\.webmanifest|index\.csr\.html|robots\.txt|sitemap\.xml|google[0-9a-f]+\.html|favicon\.ico|[\\/]icons[\\/][^\\/]+\.png)$/.test(ruta)) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
const embebidoEnBackend = process.argv.includes('--con-front') || process.env['SERVIR_FRONT'] === '1';
if (!embebidoEnBackend && (isMainModule(import.meta.url) || process.env['pm_id'])) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
