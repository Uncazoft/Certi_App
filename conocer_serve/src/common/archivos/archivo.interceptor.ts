import { createHash } from 'crypto';
import {
  BadRequestException, CallHandler, ExecutionContext, HttpException, Injectable, mixin, NestInterceptor,
  PayloadTooLargeException, Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';
import { CategoriaArchivo, POLITICA_ARCHIVOS, PoliticaCategoria, textoFormatos, textoMaximo } from './politica-archivos';

/** Archivo ya validado: incluye su huella para registrarla en la auditoría. */
export type ArchivoValidado = Express.Multer.File & { sha256: string };

/** Metadatos de integridad que cada carga deja en la bitácora. */
export function metadatosArchivo(file: Express.Multer.File) {
  return { file_name: file.originalname, mime_type: file.mimetype, size_bytes: file.size, sha256: (file as Partial<ArchivoValidado>).sha256 ?? null };
}

function rechazoFormato(c: PoliticaCategoria) {
  return new BadRequestException(`Formato no permitido. Sube tu ${c.descripcion} en ${textoFormatos(c)}.`);
}

function validar(file: Express.Multer.File, c: PoliticaCategoria): void {
  if (!file.size || !file.buffer?.length) throw new BadRequestException('El archivo está vacío. Vuelve a seleccionarlo.');
  const formato = c.formatos.find((f) => f.mime === file.mimetype);
  if (!formato) throw rechazoFormato(c);
  const ext = file.originalname.split('.').pop()?.toLowerCase() ?? '';
  if (!formato.extensiones.includes(ext)) {
    throw new BadRequestException(`La extensión .${ext || '?'} no corresponde a un archivo ${formato.nombre}. Revisa el archivo y vuelve a subirlo.`);
  }
  // El contenido manda: un ejecutable renombrado a .pdf no empieza como un PDF.
  if (!formato.esValido(file.buffer)) {
    throw new BadRequestException(`El archivo no es un ${formato.nombre} válido o está dañado. Ábrelo en tu equipo para revisarlo y vuelve a subirlo.`);
  }
  (file as ArchivoValidado).sha256 = createHash('sha256').update(file.buffer).digest('hex');
}

/**
 * Carga de un solo archivo según la política de su categoría: tope de tamaño
 * antes de terminar de recibirlo, formato por lista blanca, extensión y firma
 * de bytes coherentes, y huella SHA-256. Los errores salen en español.
 *
 * Si la petición no trae archivo, deja que el servicio decida (algunos lo exigen
 * con su propio mensaje).
 */
export function ArchivoInterceptor(categoria: CategoriaArchivo, campo = 'file'): Type<NestInterceptor> {
  const politica = POLITICA_ARCHIVOS[categoria];
  const Base = FileInterceptor(campo, {
    limits: { fileSize: politica.maxBytes, files: 1, fields: 20, fieldSize: 64 * 1024 },
    fileFilter: (_req, file, cb) => {
      // Rechaza por MIME antes de recibir el contenido; la firma se revisa después.
      if (politica.formatos.some((f) => f.mime === file.mimetype)) cb(null, true);
      else cb(rechazoFormato(politica), false);
    },
  });

  @Injectable()
  class Interceptor extends Base {
    async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      let resultado: Observable<unknown>;
      try {
        resultado = await super.intercept(context, next);
      } catch (e) {
        if (e instanceof PayloadTooLargeException) {
          throw new PayloadTooLargeException(`El archivo supera el máximo de ${textoMaximo(politica)} permitido para ${politica.conArticulo}.`);
        }
        // Los demás errores de multer llegan en inglés ("Too many files", "Unexpected field"…).
        if (e instanceof HttpException && /^(Too many|Unexpected field|Field|Multipart|Malformed)/i.test(e.message)) {
          throw new BadRequestException('Sube un solo archivo a la vez, desde el botón de carga.');
        }
        if (e instanceof HttpException) throw e;
        throw new BadRequestException('No se pudo recibir el archivo. Revisa tu conexión e intenta de nuevo.');
      }
      const file = context.switchToHttp().getRequest<{ file?: Express.Multer.File }>().file;
      if (file) validar(file, politica);
      return resultado;
    }
  }
  return mixin(Interceptor);
}
