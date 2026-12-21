// Nombre legible de los PDF al descargarlos (en vez de un código al azar).

/** "Documento - Código Estándar - Candidato", sin caracteres que no admite un nombre de archivo. */
export function nombreArchivoPdf(...partes: (string | null | undefined)[]): string {
  const nombre = partes
    .map((p) => (p ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' - ');
  return (nombre || 'documento').slice(0, 150).trim();
}

/** Encabezado de descarga con el nombre legible (y una versión sin acentos para navegadores viejos). */
export function dispositionPdf(nombre: string): string {
  const ascii = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/"/g, '');
  return `inline; filename="${ascii || 'documento'}.pdf"; filename*=UTF-8''${encodeURIComponent(nombre + '.pdf')}`;
}
