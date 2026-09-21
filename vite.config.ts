import { defineConfig } from 'vite';

/**
 * Configuración extra de Vite para el dev-server de Angular.
 *
 * @mediapipe/tasks-vision usa dynamic import con variable (import(variable))
 * en su código interno para cargar el runtime WASM.  Vite no puede analizar
 * ese patrón estáticamente y emite una advertencia en cada compilación.
 * Excluirlo de optimizeDeps evita que Vite procese ese código y silencia
 * la advertencia sin afectar el funcionamiento en runtime.
 */
export default defineConfig({
  optimizeDeps: {
    exclude: ['@mediapipe/tasks-vision'],
  },
});
