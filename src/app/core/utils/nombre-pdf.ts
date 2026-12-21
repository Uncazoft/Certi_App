/**
 * Nombre de archivo legible para un PDF descargado: qué documento es, la
 * certificación y, si aplica, la persona. Ej.:
 * "Plan de Evaluación - EC0217.01 Impartición de cursos - Fernanda Serrano".
 * Quita los caracteres que Windows/macOS no permiten en un nombre de archivo.
 */
export function nombrePdf(...partes: (string | null | undefined)[]): string {
  const nombre = partes
    .map(p => (p ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' - ');
  return (nombre || 'documento').slice(0, 150).trim();
}
