import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { ActualizarPacienteUseCase } from '../../application/use-cases/actualizar-paciente.use-case';
import { ListarPacientesUseCase } from '../../application/use-cases/listar-pacientes.use-case';
import { ObtenerMiFichaUseCase } from '../../application/use-cases/obtener-mi-ficha.use-case';
import { ObtenerPacienteUseCase } from '../../application/use-cases/obtener-paciente.use-case';
import { RegistrarPacienteUseCase } from '../../application/use-cases/registrar-paciente.use-case';
import { ActualizarPacienteDto } from '../dtos/actualizar-paciente.dto';
import { CompletarMiFichaDto } from '../dtos/completar-mi-ficha.dto';
import { CrearPacienteDto } from '../dtos/crear-paciente.dto';
import { ListarPacientesQueryDto } from '../dtos/listar-pacientes.query.dto';
import {
  PacienteRespuesta,
  PaginaRespuesta,
  aPacienteRespuesta,
  aPaginaRespuesta,
} from '../paciente.respuesta';

/**
 * API de pacientes.
 *
 * No lleva @Publico en ningun metodo, asi que JwtAuthGuard —global— exige token
 * valido en todos. La autorizacion se reparte en dos niveles y es deliberado:
 *
 *   - @Roles decide quien puede LLAMAR al endpoint. Es una decision de rol puro
 *     y se resuelve sin tocar la base.
 *   - El caso de uso decide si ESTE recurso corresponde al solicitante. Eso
 *     exige cargarlo, asi que no puede vivir en un guard (ASVS V4.1.3).
 *
 * Los metodos mutantes llevan CsrfGuard como el resto del sistema: el access
 * token viaja en una cookie que el navegador adjunta sola, incluso en
 * peticiones originadas por terceros.
 */
@Controller('pacientes')
export class PacientesController {
  constructor(
    private readonly registrarPaciente: RegistrarPacienteUseCase,
    private readonly obtenerPaciente: ObtenerPacienteUseCase,
    private readonly obtenerMiFicha: ObtenerMiFichaUseCase,
    private readonly listarPacientes: ListarPacientesUseCase,
    private readonly actualizarPaciente: ActualizarPacienteUseCase,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
  ) {}

  /**
   * Alta de ficha. Solo recepcion y superadmin: un paciente no se da de alta a
   * si mismo, y un odontologo no gestiona el padron.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async crear(@Body() dto: CrearPacienteDto): Promise<PacienteRespuesta> {
    const paciente = await this.registrarPaciente.ejecutar({
      usuarioId: dto.usuarioId,
      registroPresencial: dto.registroPresencial,
      nombreCompleto: dto.nombreCompleto,
      fechaNacimiento: dto.fechaNacimiento,
      // El DTO distingue ausente de null; el comando solo necesita saber si hay
      // telefono o no, porque en un alta no existe un valor previo que dejar
      // intacto.
      telefonoContacto: dto.telefonoContacto ?? null,
    });

    return aPacienteRespuesta(paciente, this.reloj.ahora());
  }

  /** Padron paginado. Restringido al personal: un paciente no lo recorre. */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.ODONTOLOGO)
  async listar(
    @Query() query: ListarPacientesQueryDto,
  ): Promise<PaginaRespuesta<PacienteRespuesta>> {
    const pagina = await this.listarPacientes.ejecutar({
      texto: query.texto,
      pagina: query.pagina,
      tamanoPagina: query.tamanoPagina,
    });

    return aPaginaRespuesta(pagina, this.reloj.ahora());
  }

  /**
   * El paciente completa SU PROPIA ficha (2026-10-11).
   *
   * Existe por el alta con Google: la cuenta PACIENTE se crea al volver de
   * Google, pero la ficha exige fecha de nacimiento y Google no la da. Es el
   * unico alta de ficha que no hace recepcion, y por eso esta tan acotada:
   *
   *   - Solo PACIENTE, y la ficha es SIEMPRE la del titular del token: el cuerpo
   *     no lleva `usuarioId`. Nadie puede crear la ficha de otra cuenta.
   *   - Una sola vez: el UNIQUE de `pacientes.usuario_id` devuelve 409 si ya
   *     existe. Corregir datos despues sigue siendo cosa de recepcion.
   *   - Mismas reglas de dominio que el alta de recepcion (`RegistrarPaciente`):
   *     nombre, fecha no futura, telefono.
   */
  @Post('mi-ficha')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.PACIENTE)
  async completarMiFicha(
    @Body() dto: CompletarMiFichaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PacienteRespuesta> {
    const paciente = await this.registrarPaciente.ejecutar({
      usuarioId: usuario.id,
      nombreCompleto: dto.nombreCompleto,
      fechaNacimiento: dto.fechaNacimiento,
      telefonoContacto: dto.telefonoContacto ?? null,
    });

    return aPacienteRespuesta(paciente, this.reloj.ahora());
  }

  /**
   * "Mis datos" del titular (Habeas Data, Art. 130 CPE Bolivia).
   *
   * DEBE declararse ANTES de @Get(':id'). Nest resuelve las rutas en el orden
   * en que se registran los metodos: si :id fuera primero, capturaria la cadena
   * 'mi-ficha' como identificador y ParseUUIDPipe respondería 400 a un endpoint
   * perfectamente valido.
   *
   * Sin @Roles: cualquiera autenticado puede pedir SU ficha. Quien no tenga
   * —una cuenta del personal— recibe 404, que es la respuesta correcta.
   */
  @Get('mi-ficha')
  @HttpCode(HttpStatus.OK)
  async miFicha(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PacienteRespuesta> {
    const paciente = await this.obtenerMiFicha.ejecutar(
      this.aSolicitante(usuario),
    );

    return aPacienteRespuesta(paciente, this.reloj.ahora());
  }

  /**
   * Ficha concreta. Sin @Roles a proposito: el personal ve cualquiera y un
   * paciente solo la suya, y esa segunda regla necesita cargar el recurso. La
   * decide ObtenerPacienteUseCase, que responde 404 —no 403— cuando la ficha
   * existe pero es de otro.
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PacienteRespuesta> {
    const paciente = await this.obtenerPaciente.ejecutar(
      id,
      this.aSolicitante(usuario),
    );

    return aPacienteRespuesta(paciente, this.reloj.ahora());
  }

  /** Rectificacion de datos personales: la pide el personal o el titular. */
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async actualizar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ActualizarPacienteDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PacienteRespuesta> {
    const paciente = await this.actualizarPaciente.ejecutar(
      id,
      {
        nombreCompleto: dto.nombreCompleto,
        fechaNacimiento: dto.fechaNacimiento,
        telefonoContacto: dto.telefonoContacto,
      },
      this.aSolicitante(usuario),
    );

    return aPacienteRespuesta(paciente, this.reloj.ahora());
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
