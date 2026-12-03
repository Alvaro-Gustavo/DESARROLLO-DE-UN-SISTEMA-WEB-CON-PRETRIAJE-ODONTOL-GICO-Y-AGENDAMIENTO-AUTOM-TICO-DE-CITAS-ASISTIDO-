import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ConfirmarDocumentacionClinicaUseCase } from '../../application/use-cases/confirmar-documentacion-clinica.use-case';
import { ExtraerDocumentacionClinicaUseCase } from '../../application/use-cases/extraer-documentacion-clinica.use-case';
import { TranscribirDictadoUseCase } from '../../application/use-cases/transcribir-dictado.use-case';
import {
  TAMANO_MAXIMO_AUDIO_BYTES,
  mimeDeAudioDeclaradoEsAdmisible,
} from '../../domain/value-objects/audio-de-dictado.vo';
import { ConfirmarDocumentacionDto } from '../dtos/confirmar-documentacion.dto';
import { ExtraerDocumentacionDto } from '../dtos/extraer-documentacion.dto';
import {
  DocumentacionConfirmadaRespuesta,
  PropuestaDocumentacionRespuesta,
  TranscripcionRespuesta,
  aDocumentacionConfirmadaRespuesta,
  aPropuestaRespuesta,
} from '../documentacion.respuesta';

/**
 * Configuracion de multer para el audio del dictado.
 *
 * `memoryStorage`, como en las imagenes del portal, y aqui con una razon mas
 * fuerte: el audio es dato de salud y NO SE GUARDA EN NINGUNA PARTE. Con
 * `diskStorage` quedaria escrito en un directorio temporal antes de que ninguna
 * logica lo viera, y su borrado dependeria de que nadie olvidara un `unlink` en
 * cada camino de error. En memoria, los bytes desaparecen con la peticion.
 *
 * `limits.fileSize` acota lo que `memoryStorage` puede retener: multer aborta la
 * lectura al superar 10 MiB, sin bufferizar el resto, y Nest lo traduce a 413.
 *
 * `fileFilter` solo ve el tipo que DECLARA el cliente; la garantia es la firma,
 * que se lee en `AudioDeDictado.crear`.
 */
const OPCIONES_DE_AUDIO = {
  storage: memoryStorage(),
  limits: {
    fileSize: TAMANO_MAXIMO_AUDIO_BYTES,
    // Un solo archivo y ningun campo de texto: aqui no viaja nada mas que el
    // audio. Ni siquiera el paciente, por la misma minimizacion que `/extraer`.
    files: 1,
    fields: 0,
  },
  fileFilter: (
    _peticion: unknown,
    archivo: { mimetype: string },
    cb: (error: Error | null, acepta: boolean) => void,
  ): void => {
    if (!mimeDeAudioDeclaradoEsAdmisible(archivo.mimetype)) {
      // Con error y no con `cb(null, false)`: ver la misma nota en el
      // controlador del portal. Descartar en silencio acabaria en «falta el
      // archivo» cuando el archivo si llego.
      cb(
        new BadRequestException(
          'Se admiten unicamente grabaciones de audio WebM, MP4, Ogg o MP3',
        ),
        false,
      );
      return;
    }

    cb(null, true);
  },
};

/**
 * API de la documentacion clinica asistida (Modulo 6, funcion 2).
 *
 * DOS ENDPOINTS Y NO UNO, que es la decision de diseno del modulo entera y la
 * unica que no se puede negociar. Un solo `POST /documentacion-clinica` que
 * dictara, extrajera y guardara seria mas comodo de consumir y convertiria una
 * salida de modelo de lenguaje en un acto medico firmado sin que ninguna persona
 * la leyera — en una tabla que despues no admite correccion. La pausa entre los
 * dos endpoints ES el control.
 *
 * Es el mismo reparto que en triaje, donde clasificar no agenda. La diferencia
 * es que alli la separacion protege la evaluabilidad del clasificador, y aqui
 * protege el historial clinico de un paciente.
 *
 * VIVE EN FichasClinicasModule Y NO EN UN MODULO PROPIO, al reves que triaje.
 * Triaje tiene tabla propia y vocabulario propio; esto escribe en
 * `fichas_clinicas` y valida con los value objects de este modulo. Sacarlo fuera
 * obligaria a exportar el repositorio clinico y a duplicar la resolucion del
 * perfil de doctor y las reglas de `visibilidad.ts` — el acoplamiento que
 * `FichasClinicasModule` documenta haber evitado con Doctores.
 */
@Controller('documentacion-clinica')
export class DocumentacionClinicaController {
  constructor(
    private readonly transcribir: TranscribirDictadoUseCase,
    private readonly extraer: ExtraerDocumentacionClinicaUseCase,
    private readonly confirmar: ConfirmarDocumentacionClinicaUseCase,
  ) {}

  /**
   * Convierte el audio de un dictado en texto. NO GUARDA NADA.
   *
   * Es el paso CERO del flujo, anterior a `/extraer`, y existe separado de el
   * para que el doctor lea y corrija lo que entendio la maquina antes de que se
   * interprete. Ver la cabecera de `TranscribirDictadoUseCase`.
   *
   * Devuelve **200 y no 201** por lo mismo que `/extraer`: no se crea ningun
   * recurso. La respuesta es solo `{ texto }`, sin modelo ni metadatos: el
   * texto va a un `<textarea>` y no a ninguna tabla.
   *
   * LIMITE DE 5/MIN, LA MITAD QUE `/extraer`. Una llamada con audio cuesta mas
   * que una de texto —el proveedor factura la entrada por segundo de audio— y
   * el flujo normal es una grabacion por consulta, con alguna repeticion. Cinco
   * por minuto no estorban a un doctor y si acotan a quien automatice el
   * endpoint con una sesion robada. Como el resto de frenos del sistema, cuenta
   * por origen y no por cuenta.
   *
   * EL ORDEN DE LA CADENA IMPORTA para el coste de memoria: los guards —freno,
   * JWT, rol, CSRF— se ejecutan ANTES que el interceptor de multer, de modo que
   * una peticion sin rol de odontologo se rechaza sin que el servidor llegue a
   * leer el cuerpo.
   *
   * El nombre del campo —`audio`— es parte del contrato.
   */
  @Post('transcribir')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('audio', OPCIONES_DE_AUDIO))
  async transcribirDictado(
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TranscripcionRespuesta> {
    if (archivo === undefined || archivo.buffer === undefined) {
      throw new BadRequestException(
        'Adjunte la grabacion en el campo «audio» del formulario',
      );
    }

    return this.transcribir.ejecutar(
      new Uint8Array(archivo.buffer),
      this.aSolicitante(usuario),
    );
  }

  /**
   * Estructura un dictado libre en candidatos. NO GUARDA NADA.
   *
   * Devuelve **200 y no 201**, contra la costumbre de los demas POST del
   * sistema, y es intencionado: no se ha creado ningun recurso. Un 201 con su
   * semantica de "recurso creado" seria una afirmacion falsa sobre lo unico que
   * este endpoint promete no hacer. Es un POST y no un GET porque el dictado es
   * un cuerpo largo con datos de salud, que no tiene sitio en una URL.
   *
   * LIMITE DE 10/MIN, muy por debajo del global de 100, por el mismo motivo que
   * en triaje: es de los dos unicos endpoints del sistema cuyo coste marginal es
   * dinero real. El limite global protege CPU, no una factura.
   *
   * Devuelve **503** si no hay proveedor configurado o no responde. El odontologo
   * puede seguir documentando a mano por `POST /fichas-clinicas`: la asistencia
   * ahorra tecleo, no es un requisito para registrar un acto clinico.
   */
  @Post('extraer')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async extraerDictado(
    @Body() dto: ExtraerDocumentacionDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PropuestaDocumentacionRespuesta> {
    const propuesta = await this.extraer.ejecutar(
      { dictado: dto.dictado },
      this.aSolicitante(usuario),
    );

    return aPropuestaRespuesta(propuesta);
  }

  /**
   * Persiste lo que el doctor confirmo como una ficha NUEVA con sus anotaciones.
   *
   * Devuelve **201**: aqui si se crea un recurso.
   *
   * NO ACTUALIZA NINGUNA FICHA EXISTENTE, ni siquiera cuando corrige una. No hay
   * PATCH en este controlador por la misma razon que no lo hay en
   * FichasClinicasController: `trg_bloquear_mutacion_fichas` rechazaria el UPDATE
   * con SQLSTATE 23001, asi que esa ruta seria un endpoint que siempre falla. Una
   * correccion es una entrada nueva, y el odontograma vigente toma la ultima
   * anotacion de cada pieza — de modo que la ficha sucesora corrige sin borrar.
   *
   * Este endpoint NO llama al modelo y no depende de el: un 503 del proveedor no
   * impide confirmar, y confirmar sin haber extraido nunca es una via legitima.
   */
  @Post('confirmar')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async confirmarDocumentacion(
    @Body() dto: ConfirmarDocumentacionDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DocumentacionConfirmadaRespuesta> {
    const resultado = await this.confirmar.ejecutar(
      {
        pacienteId: dto.pacienteId,
        citaId: dto.citaId ?? null,
        diagnostico: dto.diagnostico ?? null,
        notas: dto.notas ?? null,
        hallazgos: dto.hallazgos.map((hallazgo) => ({
          numeroPieza: hallazgo.numeroPieza,
          estado: hallazgo.estado,
          observacion: hallazgo.observacion ?? null,
        })),
      },
      this.aSolicitante(usuario),
    );

    return aDocumentacionConfirmadaRespuesta(resultado);
  }

  /**
   * La identidad del token con la forma que espera la capa de aplicacion.
   *
   * `usuario` nunca es undefined: ningun metodo lleva @Publico, asi que
   * JwtAuthGuard ya lanzo 401 si no pudo resolverla.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
