import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { CambiarEstadoUsuarioUseCase } from '../../application/use-cases/cambiar-estado-usuario.use-case';
import { CambiarRolUsuarioUseCase } from '../../application/use-cases/cambiar-rol-usuario.use-case';
import { CrearUsuarioUseCase } from '../../application/use-cases/crear-usuario.use-case';
import { ListarUsuariosUseCase } from '../../application/use-cases/listar-usuarios.use-case';
import { ObtenerUsuarioUseCase } from '../../application/use-cases/obtener-usuario.use-case';
import { RestablecerPasswordUsuarioUseCase } from '../../application/use-cases/restablecer-password-usuario.use-case';
import { RolUsuario } from '../../domain/entities/usuario.entity';
import { Roles } from '../decorators/roles.decorator';
import { UsuarioActual } from '../decorators/usuario-actual.decorator';
import {
  CambiarEstadoUsuarioDto,
  CambiarRolUsuarioDto,
  CrearUsuarioDto,
  RestablecerPasswordUsuarioDto,
} from '../dtos/administracion-usuarios.dto';
import { ListarUsuariosQueryDto } from '../dtos/listar-usuarios.query.dto';
import type { UsuarioAutenticado } from '../peticion-autenticada';
import {
  PaginaUsuariosRespuesta,
  UsuarioRespuesta,
  aPaginaUsuariosRespuesta,
  aUsuarioRespuesta,
} from '../usuario.respuesta';

/**
 * Administracion de cuentas: el modulo de identidad que el panel de
 * administracion necesitaba.
 *
 * `@Roles(SUPERADMIN)` va en la CLASE, no en cada metodo: RolesGuard lo lee con
 * getAllAndOverride, asi que cubre todo endpoint presente y futuro de este
 * controlador. Un metodo nuevo no puede nacer abierto por olvido.
 *
 * Los metodos mutantes llevan CsrfGuard, como en el resto del sistema. Las
 * reglas que exigen cargar la cuenta —no tocar la propia, que quede un
 * SUPERADMIN— viven en los casos de uso y en el repositorio, no aqui.
 *
 * No hay DELETE: una cuenta se desactiva, nunca se borra, porque citas, fichas
 * y movimientos la referencian como autora.
 */
@Controller('usuarios')
@Roles(RolUsuario.SUPERADMIN)
export class UsuariosController {
  constructor(
    private readonly listarUsuarios: ListarUsuariosUseCase,
    private readonly obtenerUsuario: ObtenerUsuarioUseCase,
    private readonly crearUsuario: CrearUsuarioUseCase,
    private readonly cambiarRolUsuario: CambiarRolUsuarioUseCase,
    private readonly cambiarEstadoUsuario: CambiarEstadoUsuarioUseCase,
    private readonly restablecerPasswordUsuario: RestablecerPasswordUsuarioUseCase,
  ) {}

  /** Listado paginado con filtros por rol, estado, texto del correo y cuentas sin perfil. */
  @Get()
  @HttpCode(HttpStatus.OK)
  async listar(
    @Query() query: ListarUsuariosQueryDto,
  ): Promise<PaginaUsuariosRespuesta> {
    const pagina = await this.listarUsuarios.ejecutar({
      pagina: query.pagina,
      tamanoPagina: query.tamanoPagina,
      rol: query.rol,
      activo: query.activo,
      texto: query.texto,
      sinPerfil: query.sinPerfil,
    });
    return aPaginaUsuariosRespuesta(pagina);
  }

  /** Detalle de una cuenta. 404 si no existe. */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<UsuarioRespuesta> {
    return aUsuarioRespuesta(await this.obtenerUsuario.ejecutar(id));
  }

  /** Alta de cuenta. 409 si el correo ya existe; 400 si la contrasena no cumple la politica. */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  async crear(
    @Body() dto: CrearUsuarioDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<UsuarioRespuesta> {
    const creado = await this.crearUsuario.ejecutar(
      { email: dto.email, rol: dto.rol, password: dto.password },
      this.aSolicitante(usuario),
    );
    return aUsuarioRespuesta(creado);
  }

  /** Cambio de rol. Cierra las sesiones de la cuenta. 403 sobre la propia o sobre el ultimo SUPERADMIN. */
  @Patch(':id/rol')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async cambiarRol(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CambiarRolUsuarioDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<UsuarioRespuesta> {
    const cambiado = await this.cambiarRolUsuario.ejecutar(
      id,
      dto.rol,
      this.aSolicitante(usuario),
    );
    return aUsuarioRespuesta(cambiado);
  }

  /** Desactivar o reactivar. Desactivar cierra las sesiones. 403 sobre la propia o sobre el ultimo SUPERADMIN. */
  @Patch(':id/estado')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async cambiarEstado(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CambiarEstadoUsuarioDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<UsuarioRespuesta> {
    const cambiado = await this.cambiarEstadoUsuario.ejecutar(
      id,
      dto.activo,
      this.aSolicitante(usuario),
    );
    return aUsuarioRespuesta(cambiado);
  }

  /** Contrasena asignada por administracion. Levanta el bloqueo y cierra las sesiones. 403 sobre la propia. */
  @Patch(':id/password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async restablecerPassword(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RestablecerPasswordUsuarioDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<UsuarioRespuesta> {
    const cambiado = await this.restablecerPasswordUsuario.ejecutar(
      id,
      dto.password,
      this.aSolicitante(usuario),
    );
    return aUsuarioRespuesta(cambiado);
  }

  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
