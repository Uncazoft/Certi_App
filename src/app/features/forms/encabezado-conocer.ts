/**
 * Encabezado CONOCER de los formatos de inscripción (carta y ficha). Solo cambia
 * el espacio que deja debajo, que cada formato ajusta a su diseño.
 */
export function encabezadoConocer(margenInferior: number): any {
  return {
    columns: [
      {
        stack: [
          { text: 'red', bold: true, color: '#CC0000', fontSize: 12 },
          { text: 'conocer', bold: true, color: '#333333', fontSize: 12 },
          { text: 'de prestadores de servicios', fontSize: 5, color: '#555' },
          { text: 'Entidad de Certificación y Evaluación', fontSize: 5, color: '#555' }
        ],
        width: '*'
      },
      {
        stack: [
          {
            table: {
              widths: [30, '*'],
              body: [[
                {
                  canvas: [
                    { type: 'ellipse', x: 15, y: 15, r1: 15, r2: 15, color: '#FF6600' },
                    { type: 'ellipse', x: 15, y: 15, r1: 10, r2: 10, color: '#FFCC00' }
                  ],
                  border: [false, false, false, false]
                },
                {
                  stack: [
                    { text: 'UNIPOLL', bold: true, color: '#FF6600', fontSize: 11 },
                    { text: 'Universidad Politécnica de Durango', fontSize: 5, color: '#555' }
                  ],
                  border: [false, false, false, false],
                  margin: [4, 6, 0, 0]
                }
              ]]
            },
            layout: 'noBorders'
          }
        ],
        width: 'auto'
      }
    ],
    margin: [0, 0, 0, margenInferior]
  };
}
