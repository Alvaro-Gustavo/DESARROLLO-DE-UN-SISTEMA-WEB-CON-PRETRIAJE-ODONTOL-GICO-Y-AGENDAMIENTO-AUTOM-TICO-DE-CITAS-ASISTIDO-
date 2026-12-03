import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { EliminarRecepcionistaUseCase } from '../../application/use-cases/eliminar-recepcionista.use-case';
import { ListarRecepcionistasUseCase } from '../../application/use-cases/listar-recepcionistas.use-case';
import { ObtenerMiPerfilUseCase } from '../../application/use-cases/obtener-mi-perfil.use-case';
import { ObtenerRecepcionistaUseCase } from '../../application/use-cases/obtener-recepcionista.use-case';
import { RegistrarRecepcionistaUseCase } from '../../application/use-cases/registrar-recepcionista.use-case';
import { CrearRecepcionistaDto } from '../dtos/crear-recepcionista.dto';
import { ListarRecepcionistasQueryDto } from '../dtos/listar-recepcionistas.query.dto';
import {
  PaginaRespuesta,
  RecepcionistaRespuesta,
  aPaginaRespuesta,
  aRecepcionistaRespuesta,
} from '../recepcionista.respuesta';

/**
 * API del personal de recepcion.
 *
 * No lleva @Publico en ningun metodo, asi que JwtAuthGuard —global— exige token
 * valido en todos. La autorizacion se reparte en dos niveles, como en los otros
 * modulos:
 *
 *   - @Roles decide quien puede LLAMAR al endpoint. Decision de rol puro.
 *   - El caso de uso decide si ESE recurso corresponde al solicitante, lo que
 *     exige cargarlo y por tanto no cabe en un guard (ASVS V4.1.3).
 *
 * NO existe PATCH: el modelo tiene tres columnas y ninguna es modificable —dos
 * las genera la base y `usuario_id` es la identidad del perfil—. Un endpoint de
 * actualizacion recibiria siempre un cuerpo vacio.
 */
@Controller('recepcionistas')
export class RecepcionistasController {
  constructor(
    private readonly registrarRecepcionista: RegistrarRecepcionistaUseCase,
    private readonly obtenerRecepcionista: ObtenerRecepcionistaUseCase,
    private readonly obtenerMiPerfil: ObtenerMiPerfilUseCase,
    private readonly listarRecepcionistas: ListarRecepcionistasUseCase,
    private readonly eliminarRecepcionista: EliminarRecepcionistaUseCase,
  ) {}

  /** Alta de perfil. Solo SUPERADMIN: asignar personal es un acto administrativo. */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN)
  async crear(
    @Body() dto: CrearRecepcionistaDto,
  ): Promise<RecepcionistaRespuesta> {
    const recepcionista = await this.registrarRecepcionista.ejecutar({
      usuarioId: dto.usuarioId,
    });

    return aRecepcionistaRespuesta(recepcionista);
  }

  /**
   * Directorio interno del equipo de recepcion.
   *
   * Sin ODONTOLOGO, a diferencia del listado de doctores. Un odontologo
   * necesita el cuadro de doctores para derivar a un paciente; no tiene ningun
   * motivo clinico ni administrativo para enumerar al personal de recepcion
   * (minimo privilegio). Ver `application/visibilidad.ts`.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async listar(
    @Query() query: ListarRecepcionistasQueryDto,
  ): Promise<PaginaRespuesta<RecepcionistaRespuesta>> {
    const pagina = await this.listarRecepcionistas.ejecutar({
      pagina: query.pagina,
      tamanoPagina: query.tamanoPagina,
    });

    return aPaginaRespuesta(pagina);
  }

  /**
   * "Mi perfil" del titular.
   *
   * DEBE declararse ANTES de @Get(':id'). Nest resuelve las rutas en el orden en
   * que se registran los metodos: si :id fuera primero, capturaria la cadena
   * 'mi-perfil' como identificador y ParseUUIDPipe responderia 400 a un endpoint
   * perfectamente valido.
   *
   * Sin @Roles: cualquiera autenticado puede pedir SU perfil. Quien no tenga
   * —un odontologo, un paciente— recibe 404, que es la respuesta correcta.
   */
  @Get('mi-perfil')
  @HttpCode(HttpStatus.OK)
  async miPerfil(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RecepcionistaRespuesta> {
    const recepcionista = await this.obtenerMiPerfil.ejecutar(
      this.aSolicitante(usuario),
    );

    return aRecepcionistaRespuesta(recepcionista);
  }

  /**
   * Perfil concreto. Sin @Roles a proposito: quien tiene visibilidad ve
   * cualquiera y el titular el suyo, y esa segunda regla necesita cargar el
   * recurso. La decide ObtenerRecepcionistaUseCase, que responde 404 —no 403—
   * cuando el perfil existe pero el solicitante no puede verlo.
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RecepcionistaRespuesta> {
    const recepcionista = await this.obtenerRecepcionista.ejecutar(
      id,
      this.aSolicitante(usuario),
    );

    return aRecepcionistaRespuesta(recepcionista);
  }

  /**
   * Revocacion del perfil. Solo SUPERADMIN.
   *
   * Es la unica operacion de borrado del sistema. Se permite aqui —y no en
   * Pacientes ni Doctores— porque ninguna tabla referencia `recepcionistas` y
   * el perfil no documenta ningun acto medico. La justificacion completa y su
   * condicion de revision estan en el puerto del repositorio.
   *
   * Borrar el perfil NO desactiva la cuenta: `usuarios.rol` y `usuarios.activo`
   * siguen donde estaban. Impedir el acceso de esa persona es competencia del
   * modulo de identidad.
   */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN)
  async eliminar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    await this.eliminarRecepcionista.ejecutar(id, this.aSolicitante(usuario));
  }

  /**
   * La identidad del token, con la forma que espera la capa de aplicacion.
   *
   * `usuario` nunca es undefined aqui: ningun metodo de este controlador lleva
   * @Publico, asi que JwtAuthGuard ya lanzo 401 si no pudo resolverla.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
