import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Publico } from '../../../auth/presentation/decorators/publico.decorator';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import {
  GestionarServiciosDelPortalUseCase,
  ListarVitrinaUseCase,
} from '../../application/use-cases/gestionar-servicios.use-cases';
import {
  ActualizarServicioPortalDto,
  CrearServicioPortalDto,
} from '../dtos/servicio-portal.dtos';
import {
  ServicioPortalRespuesta,
  aServicioRespuesta,
  aVitrinaRespuesta,
} from '../servicio-portal.respuesta';
import { OPCIONES_DE_SUBIDA } from '../opciones-de-subida';

/**
 * API del gestor de contenidos del portal (mini-CMS).
 *
 * ES EL PRIMER CONTROLADOR DEL SISTEMA CON UN ENDPOINT @Publico QUE NO ES DE
 * AUTENTICACION, y esa excepcion esta razonada en `visibilidad.ts`: la portada de
 * la clinica la lee quien llega de un buscador, sin cuenta. El resto del
 * controlador es lo contrario de publico — las cinco operaciones de escritura
 * exigen rol, token y CSRF.
 *
 * LA ASIMETRIA ENTRE LECTURA Y ESCRITURA ES EL DISENO ENTERO DE ESTE MODULO:
 *
 *   GET  /servicios-portal        @Publico, solo lo activo, solo lectura
 *   GET  /servicios-portal/admin  SUPERADMIN + RECEPCIONISTA, incluye borradores
 *   POST /servicios-portal        SUPERADMIN + RECEPCIONISTA + CSRF
 *   PATCH, DELETE, imagen         idem
 */
@Controller('servicios-portal')
export class ServiciosPortalController {
  constructor(
    private readonly vitrina: ListarVitrinaUseCase,
    private readonly gestion: GestionarServiciosDelPortalUseCase,
  ) {}

  /**
   * La vitrina publica (RF del portal informativo).
   *
   * @Publico: lo lee el visitante sin sesion. Devuelve SOLO los servicios
   * activos, y no porque se filtre un parametro —no hay parametro—: el caso de
   * uso no acepta otra cosa. Un `?activo=false` aqui no haria nada, porque no
   * existe.
   *
   * NO LLEVA @Roles, que seria contradictorio con @Publico: `RolesGuard` nunca
   * llega a evaluarlo porque `JwtAuthGuard` deja pasar sin identidad, y poner
   * ambos daria a entender una proteccion que no hay.
   */
  @Get()
  @Publico()
  @HttpCode(HttpStatus.OK)
  async listarVitrina(): Promise<readonly ServicioPortalRespuesta[]> {
    return aVitrinaRespuesta(await this.vitrina.ejecutar());
  }

  /**
   * Todo el contenido, incluidos los borradores. Para el panel de recepcion.
   *
   * DEBE DECLARARSE ANTES DE CUALQUIER `@Get(':id')` si alguno se anade: Nest
   * resuelve por orden de declaracion y 'admin' encajaria en `:id`, que lo
   * rechazaria con un 400 de UUID invalido — un sintoma que no apunta a la causa.
   * Es la misma razon por la que `mi-perfil` va antes de `:id` en Doctores.
   *
   * RUTA SEPARADA Y NO UN PARAMETRO en el GET publico. Con `?incluirInactivos=1`
   * la diferencia entre la vitrina y el panel seria un valor de query string, y
   * un olvido de comprobacion expondria los borradores en la portada. Siendo dos
   * rutas, la publica no tiene forma de devolverlos.
   */
  @Get('admin')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async listarParaAdministrar(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<readonly ServicioPortalRespuesta[]> {
    return aVitrinaRespuesta(
      await this.gestion.listarTodo(this.aSolicitante(usuario)),
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async crear(
    @Body() dto: CrearServicioPortalDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ServicioPortalRespuesta> {
    const servicio = await this.gestion.crear(
      {
        titulo: dto.titulo,
        descripcionCorta: dto.descripcionCorta,
        descripcionLarga: dto.descripcionLarga,
        orden: dto.orden,
        activo: dto.activo,
      },
      this.aSolicitante(usuario),
    );

    return aServicioRespuesta(servicio);
  }

  /**
   * Modificacion parcial del texto, el orden o la publicacion.
   *
   * PATCH y no PUT: se envian solo los campos que cambian. Con PUT habria que
   * mandar el objeto completo, y dos recepcionistas editando a la vez se
   * sobrescribirian el texto mutuamente con el valor que cada una leyo al abrir
   * la pantalla.
   */
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async actualizar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ActualizarServicioPortalDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ServicioPortalRespuesta> {
    const servicio = await this.gestion.actualizar(
      id,
      {
        titulo: dto.titulo,
        descripcionCorta: dto.descripcionCorta,
        descripcionLarga: dto.descripcionLarga,
        orden: dto.orden,
        activo: dto.activo,
      },
      this.aSolicitante(usuario),
    );

    return aServicioRespuesta(servicio);
  }

  /**
   * Sustituye la imagen del servicio.
   *
   * ENDPOINT PROPIO Y NO PARTE DEL PATCH, por tres razones concretas:
   *
   *   1. El cuerpo es `multipart/form-data`, no JSON. Mezclarlo con el PATCH
   *      obligaria a que TODA edicion de texto viajara como multipart, donde cada
   *      valor es una cadena y `activo` llega como `'false'`.
   *   2. La subida tiene su propio limite de tamano y su propio filtro, que no
   *      tienen sentido en una edicion de texto.
   *   3. Falla distinto. Una imagen rechazada no debe perder los cambios de texto
   *      que el usuario hiciera en el mismo formulario.
   *
   * El nombre del campo —`imagen`— es parte del contrato: multer busca
   * exactamente esa parte en el multipart.
   */
  @Post(':id/imagen')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  @UseInterceptors(FileInterceptor('imagen', OPCIONES_DE_SUBIDA))
  async subirImagen(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ServicioPortalRespuesta> {
    /*
      `archivo` PUEDE SER `undefined` y hay que comprobarlo: ocurre cuando la
      peticion no trae ninguna parte llamada `imagen`. El tipo lo refleja en vez
      de mentir con un non-null assertion, que es el mismo criterio del decorador
      `@UsuarioActual`.
    */
    if (archivo === undefined || archivo.buffer === undefined) {
      throw new BadRequestException(
        'Adjunte la imagen en el campo «imagen» del formulario',
      );
    }

    const servicio = await this.gestion.reemplazarImagen(
      id,
      archivo.buffer,
      this.aSolicitante(usuario),
    );

    return aServicioRespuesta(servicio);
  }

  /** Retira la imagen conservando el servicio y su texto. */
  @Delete(':id/imagen')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async quitarImagen(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ServicioPortalRespuesta> {
    const servicio = await this.gestion.quitarImagen(
      id,
      this.aSolicitante(usuario),
    );

    return aServicioRespuesta(servicio);
  }

  /**
   * Borrado real, y es la unica tabla del sistema que lo admite.
   *
   * Se justifica en el puerto: `servicios_portal` no es referenciada por nada y no
   * documenta ningun hecho ocurrido. Aun asi el panel ofrece ANTES despublicar
   * (`activo = false`), porque eso conserva el texto para volver a usarlo.
   *
   * 204 y sin cuerpo: no hay nada que devolver de un recurso que ya no existe.
   */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async eliminar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    await this.gestion.eliminar(id, this.aSolicitante(usuario));
  }

  /**
   * La identidad del token, con la forma que espera la capa de aplicacion.
   *
   * A diferencia de los otros controladores, aqui `usuario` SI puede ser
   * undefined —el GET de la vitrina es @Publico— pero este metodo solo lo llaman
   * los endpoints protegidos, donde `JwtAuthGuard` ya lanzo 401. El `as` lo
   * refleja: es una afirmacion sobre el contexto de llamada, no sobre el tipo.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
