import { escribirPng, imagenFirma, recortarFirma } from './firma-imagen';
import { dispositionPdf, nombreArchivoPdf } from './nombre-archivo';

/** Recuadro de firma transparente (como el <canvas>) con un trazo pequeño. */
function firmaDePrueba(ancho: number, alto: number, trazo: { x0: number; y0: number; x1: number; y1: number }): string {
  const rgba = Buffer.alloc(ancho * alto * 4);
  for (let y = trazo.y0; y <= trazo.y1; y++) {
    for (let x = trazo.x0; x <= trazo.x1; x++) {
      const i = (y * ancho + x) * 4;
      rgba[i] = 15; rgba[i + 1] = 23; rgba[i + 2] = 42; rgba[i + 3] = 255;
    }
  }
  return 'data:image/png;base64,' + escribirPng(ancho, alto, rgba).toString('base64');
}

describe('Firmas en los PDF', () => {
  it('recorta el espacio vacío alrededor del trazo', () => {
    const f = recortarFirma(firmaDePrueba(600, 200, { x0: 40, y0: 60, x1: 99, y1: 79 }));
    expect(f).not.toBeNull();
    // 60×20 de trazo + 6 px de margen por lado.
    expect(f!.ancho).toBe(72);
    expect(f!.alto).toBe(32);
  });

  it('una firma pequeña y una grande ocupan el mismo espacio y quedan sobre la línea', () => {
    const chica = imagenFirma(firmaDePrueba(600, 200, { x0: 10, y0: 10, x1: 40, y1: 20 }), 150, 55);
    const grande = imagenFirma(firmaDePrueba(600, 200, { x0: 0, y0: 0, x1: 599, y1: 199 }), 150, 55);
    for (const n of [chica, grande]) {
      expect(n.height + n.margin[1]).toBeCloseTo(55);
      expect(n.width <= 150 + 1e-9 && n.height <= 55 + 1e-9).toBe(true);
    }
    // La pequeña se amplía hasta llenar su espacio (antes se veía diminuta).
    expect(Math.max(chica.width / 150, chica.height / 55)).toBeCloseTo(1);
  });

  it('sin firma o con algo que no es PNG no pinta nada', () => {
    expect(imagenFirma(null, 150, 55)).toBeNull();
    expect(imagenFirma('data:image/jpeg;base64,AAAA', 150, 55)).toBeNull();
    // Recuadro vacío: no hay trazo que mostrar.
    expect(recortarFirma(firmaDePrueba(50, 50, { x0: 0, y0: 0, x1: -1, y1: -1 }))?.ancho).toBe(50);
  });
});

describe('Nombre de los PDF', () => {
  it('dice qué documento es, la certificación y la persona', () => {
    expect(nombreArchivoPdf('Plan de Evaluación', 'EC0217.01 Impartición de cursos: presencial', 'Fernanda Serrano'))
      .toBe('Plan de Evaluación - EC0217.01 Impartición de cursos presencial - Fernanda Serrano');
    expect(nombreArchivoPdf('Certificado', '  ', null)).toBe('Certificado');
  });

  it('el encabezado lleva el nombre con y sin acentos', () => {
    const h = dispositionPdf('Cédula de Evaluación - EC0217');
    expect(h).toContain('filename="Cedula de Evaluacion - EC0217.pdf"');
    expect(h).toContain("filename*=UTF-8''C%C3%A9dula%20de%20Evaluaci%C3%B3n%20-%20EC0217.pdf");
  });
});
