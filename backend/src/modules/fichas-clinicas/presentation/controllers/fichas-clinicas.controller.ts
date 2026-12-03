import {
  Body,
  Controller,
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
import { ListarHistorialClinicoUseCase } from '../../application/use-cases/listar-historial-clinico.use-case';
import { ObtenerFichaClinicaUseCase } from '../../application/use-cases/obtener-ficha-clinica.use-case';
import { RegistrarEstadoPiezaUseCase } from '../../application/use-cases/registrar-estado-pieza.use-case';
import { RegistrarFichaClinicaUseCase } from '../../application/use-cases/registrar-ficha-clinica.use-case';
import { ListarHistorialQueryDto } from '../dtos/listar-historial.query.dto';
import { RegistrarEstadoPiezaDto } from '../dtos/registrar-estado-pieza.dto';
import { RegistrarFichaClinicaDto } from '../dtos/registrar-ficha-clinica.dto';
import {
  FichaClinicaRespuesta,
  FichaDelHistorialRespuesta,
  OdontogramaPiezaRespuesta,
  PaginaRespuesta,
  aFichaClinicaRespuesta,
  aPaginaRespuesta,
  aPiezaRespuesta,
} from '../ficha-clinica.respuesta';

/**
 * API del historial clinico.
 *
 * Ningun metodo lleva @Publico, asi que JwtAuthGuard —global— exige token valido
 * en todos. Es la superficie mas restringida del sistema: RECEPCIONISTA y
 * PACIENTE no acceden a ningun endpoint de este controlador. La justificacion
 * del conjunto esta en application/visibilidad.ts.
 *
 * NO EXISTE PATCH, PUT NI DELETE, y no es un olvido. `fichas_clinicas` y
 * `odontograma_piezas` son un ledger clinico append-only: una correccion se
 * registra como una entrada NUEVA, nunca modificando la anterior. Los triggers
 * trg_bloquear_mutacion_fichas y trg_bloquear_mutacion_odontograma lo sostienen
 * en el motor, asi que anadir esas rutas produciria endpoints que siempre
 * fallan.
 *
 * CsrfGuard va solo en los metodos que mutan. El guard ignora GET, HEAD y
 * OPTIONS por su cuenta, asi que ponerlo en las lecturas seria ruido: mismo
 * criterio que en Citas, Pacientes y Doctores.
 */
@Controller('fichas-clinicas')
export class FichasClinicasController {
  constructor(
    private readonly registrarFicha: RegistrarFichaClinicaUseCase,
    private readonly obtenerFicha: ObtenerFichaClinicaUseCase,
    private readonly listarHistorial: ListarHistorialClinicoUseCase,
    private readonly registrarPieza: RegistrarEstadoPiezaUseCase,
  ) {}

  /**
   * Registrar un acto clinico.
   *
   * Solo ODONTOLOGO. SUPERADMIN queda FUERA a proposito, rompiendo la costumbre
   * de los demas modulos donde el administrador puede todo lo que puede el
   * personal: el administrador audita, no firma. Una ficha firmada por quien no
   * ejecuto el acto seria un registro sin responsable clinico real, y la tabla
   * no admite correccion posterior.
   *
   * El doctor firmante NO viaja en el cuerpo: sale del token.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async crear(
    @Body() dto: RegistrarFichaClinicaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<FichaClinicaRespuesta> {
    const ficha = await this.registrarFicha.ejecutar(
      {
        pacienteId: dto.pacienteId,
        citaId: dto.citaId ?? null,
        diagnostico: dto.diagnostico ?? null,
        notas: dto.notas ?? null,
      },
      this.aSolicitante(usuario),
    );

    return aFichaClinicaRespuesta(ficha);
  }

  /**
   * Historial clinico de un paciente, paginado.
   *
   * `pacienteId` es obligatorio en la query: no existe forma de pedir "todas las
   * fichas". El filtro por doctor autor lo impone el caso de uso segun quien
   * pregunta, no el cliente.
   *
   * Cada ficha lleva `odontograma`: las piezas anotadas EN ESA CONSULTA, como
   * quedaron al cerrarla. El consolidado sigue en `GET /odontogramas/:id`.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.ODONTOLOGO)
  async listar(
    @Query() query: ListarHistorialQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PaginaRespuesta<FichaDelHistorialRespuesta>> {
    const pagina = await this.listarHistorial.ejecutar(
      {
        pacienteId: query.pacienteId,
        pagina: query.pagina,
        tamanoPagina: query.tamanoPagina,
      },
      this.aSolicitante(usuario),
    );

    return aPaginaRespuesta(pagina);
  }

  /**
   * Ficha concreta, con diagnostico y notas descifrados.
   *
   * @Roles deja pasar a SUPERADMIN y ODONTOLOGO; quien de los dos puede ver ESTA
   * ficha lo decide ObtenerFichaClinicaUseCase, que responde 404 —nunca 403— a
   * un odontologo que pregunta por la ficha de un colega. Un 403 confirmaria que
   * ese identificador corresponde a una ficha real, y con ello que ese paciente
   * fue atendido.
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.ODONTOLOGO)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<FichaClinicaRespuesta> {
    const ficha = await this.obtenerFicha.ejecutar(
      id,
      this.aSolicitante(usuario),
    );

    return aFichaClinicaRespuesta(ficha);
  }

  /**
   * Anadir una anotacion del odontograma a una ficha.
   *
   * Es un POST y no un PUT porque no sustituye nada: cada llamada anade una
   * observacion nueva. Registrar dos veces la misma pieza en la misma ficha es
   * legitimo —al abrir y al cerrar la consulta, por ejemplo—, no un duplicado a
   * rechazar. El estado vigente de la pieza es la ultima anotacion.
   *
   * Solo el odontologo que firmo la ficha puede anotar en ella.
   */
  @Post(':id/piezas')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async agregarPieza(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: RegistrarEstadoPiezaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<OdontogramaPiezaRespuesta> {
    const pieza = await this.registrarPieza.ejecutar(
      {
        fichaClinicaId: id,
        numeroPieza: dto.numeroPieza,
        estado: dto.estado,
        observacion: dto.observacion ?? null,
      },
      this.aSolicitante(usuario),
    );

    return aPiezaRespuesta(pieza);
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
