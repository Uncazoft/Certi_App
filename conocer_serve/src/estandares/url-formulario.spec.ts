import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateGuiaDto } from './dto/create-guia.dto';
import { UpdateGuiaDto } from './dto/update-guia.dto';

describe('Liga del cuestionario en línea', () => {
  const errores = (cls: any, body: object) => validateSync(plainToInstance(cls, body) as object).map((e) => e.property);

  it('acepta una liga https de Forms', () => {
    expect(errores(CreateGuiaDto, { titulo: 'Cuestionario 1', tipo: 'cuestionario', url_formulario: 'https://forms.gle/abc123' })).toEqual([]);
  });

  it('rechaza ligas sin https', () => {
    expect(errores(CreateGuiaDto, { titulo: 'C', tipo: 'cuestionario', url_formulario: 'http://forms.gle/abc' })).toContain('url_formulario');
    expect(errores(UpdateGuiaDto, { url_formulario: 'forms.gle/abc' })).toContain('url_formulario');
  });

  it('vacío quita la liga', () => {
    const dto = plainToInstance(UpdateGuiaDto, { url_formulario: '   ' });
    expect(dto.url_formulario).toBeNull();
    expect(validateSync(dto)).toEqual([]);
  });
});
