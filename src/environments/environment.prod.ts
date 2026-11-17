export const environment = {
  production: true,
  /**
   * Front y back en el mismo sistema (npm run start:todo): la API está en /api
   * del mismo dominio, así que no hace falta poner el dominio ni configurar CORS.
   * El build de producción (`npm run build`) usa este archivo en lugar de environment.ts.
   */
  apiUrl: '/api',
};
