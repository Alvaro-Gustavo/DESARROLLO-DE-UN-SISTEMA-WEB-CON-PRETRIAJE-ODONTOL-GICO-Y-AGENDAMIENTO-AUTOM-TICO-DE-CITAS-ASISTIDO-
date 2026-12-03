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
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ActualizarTipoTratamientoUseCase } from '../../application/use-cases/actualizar-tipo-tratamiento.use-case';
import { CrearTipoTratamientoUseCase } from '../../application/use-cases/crear-tipo-tratamiento.use-case';
import { GestionarPortadaDeTratamientoUseCase } from '../../application/use-cases/gestionar-portada-de-tratamiento.use-case';
import { ListarTiposTratamientoUseCase } from '../../application/use-cases/listar-tipos-tratamiento.use-case';
import { ObtenerTipoTratamientoUseCase } from '../../application/use-cases/obtener-tipo-tratamiento.use-case';
import { ActualizarTipoTratamientoDto } from '../dtos/actualizar-tipo-tratamiento.dto';
import { CrearTipoTratamientoDto } from '../dtos/crear-tipo-tratamiento.dto';
import { ListarTiposTratamientoQueryDto } from '../dtos/listar-tipos-tratamiento.query.dto';
import {
  PaginaRespuesta,
  TipoTratamientoRespuesta,
  aPaginaRespuesta,
  aTipoTratamientoRespuesta,
} from '../tipo-tratamiento.respuesta';
import { OPCIONES_DE_SUBIDA } from '../../../servicios-portal/presentation/opciones-de-subida';

/**
 * API del catalogo de tratamientos.
 *
 * Ningun metodo lleva @Publico, asi que JwtAuthGuard —global— exige token valido
 * en todos. Un PACIENTE no accede a ninguno; la limitacion, que aqui es la menos
 * justificable de todo el sistema, esta razonada en application/visibilidad.ts.
 *
 * LA ASIMETRIA LECTURA / ESCRITURA ES EL DISEÑO DEL MODULO:
 *
 *   LEER    -> todo el personal (SUPERADMIN, RECEPCIONISTA, ODONTOLOGO), sin
 *              acotar por doctor. Recepcion agenda con los tres odontologos y
 *              necesita el catalogo completo.
 *   ESCRIBIR-> solo ODONTOLOGO, y solo sobre SU catalogo. SUPERADMIN queda fuera
 *              igual que en la emision de presupuestos: fijar que se ofrece,
 *              cuanto dura y cuanto cuesta es un juicio profesional, y sin
 *              odontologo detras seria oferta sin responsable.
 *
 * El decorador @Roles resuelve la primera mitad de la escritura ("¿este rol
 * gestiona catalogos?"). La segunda —"¿gestiona ESTE?"— exige cargar el recurso
 * y compararlo con el perfil del token, y eso es logica de negocio que vive en
 * ActualizarTipoTratamientoUseCase (ASVS V4.1.3).
 *
 * NO EXISTE DELETE DEL TRATAMIENTO, y su ausencia es estructural, no un
 * pendiente. (`DELETE /:id/imagen` retira solo la portada.) Citas y
 * lineas de presupuesto referencian el tratamiento con ON DELETE RESTRICT: un
 * DELETE fallaria para los tratamientos ya usados y funcionaria para los recien
 * creados, es decir, funcionaria A VECES. La baja es logica, con
 * `PATCH /:id { "activo": false }`, y asi la regla es una sola y el historico
 * conserva que se ofrecio, a que precio y durante cuanto tiempo.
 *
 * CsrfGuard va solo en los metodos que mutan. El guard ignora GET, HEAD y
 * OPTIONS por su cuenta, asi que ponerlo en las lecturas seria ruido: mismo
 * criterio que en Citas, Pacientes, Doctores, Fichas Clinicas y Presupuestos.
 */
@Controller('tipos-tratamiento')
export class TiposTratamientoController {
  constructor(
    private readonly crearTipo: CrearTipoTratamientoUseCase,
    private readonly listarTipos: ListarTiposTratamientoUseCase,
    private readonly obtenerTipo: ObtenerTipoTratamientoUseCase,
    private readonly actualizarTipo: ActualizarTipoTratamientoUseCase,
    private readonly portada: GestionarPortadaDeTratamientoUseCase,
  ) {}

  /**
   * Alta de un tratamiento en el catalogo PROPIO.
   *
   * El catalogo de destino no se elige: es el del odontologo del token. No hay
   * forma de dar de alta en el catalogo de otro, ni siquiera siendo SUPERADMIN,
   * porque el endpoint no acepta `doctorId` en ningun sitio.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async crear(
    @Body() dto: CrearTipoTratamientoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TipoTratamientoRespuesta> {
    const tipo = await this.crearTipo.ejecutar(
      {
        nombre: dto.nombre,
        precioBase: dto.precioBase,
        duracionMinutos: dto.duracionMinutos,
        descripcion: dto.descripcion,
      },
      this.aSolicitante(usuario),
    );

    return aTipoTratamientoRespuesta(tipo);
  }

  /**
   * Listado paginado del catalogo, filtrable por doctor y por estado de oferta.
   *
   * Abierto a todo el personal y sin acotar por doctor: quien agenda necesita
   * saber que ofrece cada uno de los tres odontologos, cuanto dura y cuanto
   * cuesta. `?activo=true` devuelve solo lo ofertable, que es lo que quiere una
   * pantalla de agendamiento.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
    /*
      PACIENTE entra aqui en el cierre de la fase 4, por la misma razon que en
      Doctores: sin catalogo no hay nada que reservar.

      Y AQUI EL PRECIO ES EL ARGUMENTO, no el riesgo. `precioBase` es lo que
      permite al paciente saber cuanto sera el adelanto del 30% ANTES de
      comprometer una franja. Ocultarselo le pediria reservar a ciegas y pagar
      despues una cifra que no eligio — justo lo contrario de lo que RN-06
      pretende, que es una decision economica informada.

      `activo` tambien viaja, y la pantalla debe filtrar por el: ofertar un
      tratamiento retirado produciria una reserva que recepcion no podria cobrar.
    */
    RolUsuario.PACIENTE,
  )
  async listar(
    @Query() query: ListarTiposTratamientoQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PaginaRespuesta<TipoTratamientoRespuesta>> {
    const pagina = await this.listarTipos.ejecutar(
      {
        doctorId: query.doctorId,
        activo: query.activo,
        pagina: query.pagina,
        tamanoPagina: query.tamanoPagina,
      },
      this.aSolicitante(usuario),
    );

    return aPaginaRespuesta(pagina);
  }

  /** Tratamiento concreto. Mismo criterio de lectura que el listado. */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
  )
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TipoTratamientoRespuesta> {
    const tipo = await this.obtenerTipo.ejecutar(id, this.aSolicitante(usuario));

    return aTipoTratamientoRespuesta(tipo);
  }

  /**
   * Actualizacion y baja logica. ESTE ENDPOINT SUSTITUYE AL DELETE.
   *
   * Un unico PATCH para editar y para retirar, y no dos rutas, porque `activo`
   * no es un estado aparte con su propia maquina: es un campo mas de la fila,
   * con la misma regla de autorizacion —solo su dueño— y la misma forma de
   * persistirse que el precio o la duracion. Tener un `DELETE /:id` al lado
   * habria sugerido que desactivar es borrar, que es justo la confusion que el
   * modulo evita.
   *
   * Retirar un tratamiento:  `{ "activo": false }`
   * Devolverlo a la oferta:  `{ "activo": true }`
   *
   * @Roles solo deja pasar a ODONTOLOGO; que sea SU tratamiento lo comprueba el
   * caso de uso, que devuelve 403 —y no 404— porque el solicitante ya podia ver
   * ese tratamiento en el listado.
   */
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async actualizar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ActualizarTipoTratamientoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TipoTratamientoRespuesta> {
    const tipo = await this.actualizarTipo.ejecutar(
      id,
      {
        nombre: dto.nombre,
        precioBase: dto.precioBase,
        duracionMinutos: dto.duracionMinutos,
        activo: dto.activo,
        descripcion: dto.descripcion,
      },
      this.aSolicitante(usuario),
    );

    return aTipoTratamientoRespuesta(tipo);
  }

  /**
   * Sube o sustituye la portada de un tratamiento PROPIO.
   *
   * Multipart con un unico campo `imagen`, con los mismos limites que el portal
   * (`OPCIONES_DE_SUBIDA`: 2 MiB, PNG/JPEG/WebP declarado, y la firma real
   * verificada en el caso de uso). Endpoint propio y no parte del PATCH por las
   * razones del portal: otro formato de cuerpo, otro limite y otro modo de
   * fallar — una imagen rechazada no debe perder un cambio de precio.
   */
  @Post(':id/imagen')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  @UseInterceptors(FileInterceptor('imagen', OPCIONES_DE_SUBIDA))
  async subirImagen(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TipoTratamientoRespuesta> {
    if (archivo === undefined || archivo.buffer === undefined) {
      throw new BadRequestException(
        'Adjunte la imagen en el campo «imagen» del formulario',
      );
    }

    const tipo = await this.portada.reemplazar(
      id,
      archivo.buffer,
      this.aSolicitante(usuario),
    );

    return aTipoTratamientoRespuesta(tipo);
  }

  /** Retira la portada conservando el tratamiento. */
  @Delete(':id/imagen')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async quitarImagen(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TipoTratamientoRespuesta> {
    const tipo = await this.portada.quitar(id, this.aSolicitante(usuario));

    return aTipoTratamientoRespuesta(tipo);
  }

  /**
   * La identidad del token, con la forma que espera la capa de aplicacion.
   *
   * `usuario` nunca es undefined aqui: ningun metodo lleva @Publico, asi que
   * JwtAuthGuard ya lanzo 401 si no pudo resolverla.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
