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

import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { CambiarEstadoPresupuestoUseCase } from '../../application/use-cases/cambiar-estado-presupuesto.use-case';
import { CrearPresupuestoUseCase } from '../../application/use-cases/crear-presupuesto.use-case';
import { ListarPresupuestosUseCase } from '../../application/use-cases/listar-presupuestos.use-case';
import { ObtenerPresupuestoUseCase } from '../../application/use-cases/obtener-presupuesto.use-case';
import { CambiarEstadoPresupuestoDto } from '../dtos/cambiar-estado-presupuesto.dto';
import { CrearPresupuestoDto } from '../dtos/crear-presupuesto.dto';
import { ListarPresupuestosQueryDto } from '../dtos/listar-presupuestos.query.dto';
import {
  PaginaRespuesta,
  PresupuestoRespuesta,
  aPaginaRespuesta,
  aPresupuestoRespuesta,
} from '../presupuesto.respuesta';

/**
 * API de presupuestos.
 *
 * Ningun metodo lleva @Publico, asi que JwtAuthGuard —global— exige token valido
 * en todos. Todos los endpoints estan abiertos al personal (SUPERADMIN,
 * RECEPCIONISTA, ODONTOLOGO) salvo la emision, que es solo del odontologo. Un
 * PACIENTE no accede a ninguno; la limitacion esta razonada en
 * application/visibilidad.ts.
 *
 * NO EXISTE DELETE, ni edicion de lineas. `presupuestos` no es un ledger —no
 * tiene triggers de inmutabilidad, a diferencia de fichas_clinicas— asi que
 * tecnicamente serian posibles. Se omiten por una razon de negocio: un
 * presupuesto ENVIADO es una oferta que el paciente ya vio, y cambiarle las
 * lineas dejaria al sistema sin constancia de lo que realmente se ofrecio. La
 * correccion es emitir uno nuevo y RECHAZAR el anterior, de modo que el
 * historico conserve las dos ofertas.
 *
 * El RELOJ se inyecta aqui porque el estado vigente de un presupuesto depende de
 * la hora: se toma UNA sola lectura por peticion y se pasa al mapeador, para que
 * todas las filas de una pagina se evaluen contra el mismo instante.
 *
 * CsrfGuard va solo en los metodos que mutan. El guard ignora GET, HEAD y
 * OPTIONS por su cuenta, asi que ponerlo en las lecturas seria ruido: mismo
 * criterio que en Citas, Pacientes, Doctores y Fichas Clinicas.
 */
@Controller('presupuestos')
export class PresupuestosController {
  constructor(
    private readonly crearPresupuesto: CrearPresupuestoUseCase,
    private readonly obtenerPresupuesto: ObtenerPresupuestoUseCase,
    private readonly listarPresupuestos: ListarPresupuestosUseCase,
    private readonly cambiarEstado: CambiarEstadoPresupuestoUseCase,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /**
   * Emitir un presupuesto con sus lineas.
   *
   * Solo ODONTOLOGO: emitir es decidir que tratamiento necesita un paciente y
   * cuanto cuesta, y eso es un juicio clinico. SUPERADMIN queda FUERA, igual que
   * en Fichas Clinicas, porque una oferta sin responsable profesional detras no
   * tiene a quien reclamarle.
   *
   * Nace en BORRADOR por el DEFAULT de la columna. Emitir no es ofrecer: el
   * envio al paciente es una transicion aparte, y es la que arranca la vigencia.
   *
   * Cabecera y lineas se escriben en una sola transaccion.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async crear(
    @Body() dto: CrearPresupuestoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PresupuestoRespuesta> {
    const presupuesto = await this.crearPresupuesto.ejecutar(
      {
        pacienteId: dto.pacienteId,
        items: dto.items.map((item) => ({
          tipoTratamientoId: item.tipoTratamientoId,
          cantidad: item.cantidad,
          precioUnitario: item.precioUnitario,
        })),
      },
      this.aSolicitante(usuario),
    );

    return aPresupuestoRespuesta(presupuesto, this.reloj.ahora());
  }

  /**
   * Listado paginado, con filtros opcionales por paciente y estado almacenado.
   *
   * Abierto a todo el personal: recepcion necesita ver las ofertas pendientes
   * para hacerles seguimiento, y el odontologo lo que ofrecio.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
    /*
      PACIENTE, desde el 2026-09-25. El decorador solo abre la puerta; QUE
      presupuestos se devuelven lo decide el caso de uso, que para este rol
      impone `pacienteId` desde el token. Abrir el rol sin esa segunda mitad
      habria expuesto las ofertas economicas de todos los pacientes.

      Solo el LISTADO. `GET /:id` y las transiciones de estado siguen siendo del
      personal: leer lo que se le ofrecio a uno no es lo mismo que operar sobre
      la oferta.
    */
    RolUsuario.PACIENTE,
  )
  async listar(
    @Query() query: ListarPresupuestosQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PaginaRespuesta<PresupuestoRespuesta>> {
    const pagina = await this.listarPresupuestos.ejecutar(
      {
        pacienteId: query.pacienteId,
        estado: query.estado,
        pagina: query.pagina,
        tamanoPagina: query.tamanoPagina,
      },
      this.aSolicitante(usuario),
    );

    return aPaginaRespuesta(pagina, this.reloj.ahora());
  }

  /** Presupuesto concreto, con sus lineas, su total y su estado vigente. */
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
  ): Promise<PresupuestoRespuesta> {
    const presupuesto = await this.obtenerPresupuesto.ejecutar(
      id,
      this.aSolicitante(usuario),
    );

    return aPresupuestoRespuesta(presupuesto, this.reloj.ahora());
  }

  /**
   * Avance por la maquina de estados: enviar, aceptar o rechazar.
   *
   * Un unico endpoint para las tres transiciones, igual que en Citas: la regla
   * que decide que es legal depende del par (origen, destino) y esa tabla vive
   * entera en el dominio.
   *
   * @Roles deja pasar a todo el personal porque cada transicion tiene un
   * autorizado distinto y la decision fina no cabe en el decorador:
   *
   *   ENVIADO              -> solo el odontologo que lo emitio
   *   ACEPTADO / RECHAZADO -> recepcion o administracion, nunca el emisor
   *
   * Esa separacion es un control interno: quien fija el precio no deberia ser
   * tambien quien declara que el paciente lo acepto. La impone
   * CambiarEstadoPresupuestoUseCase.
   */
  @Patch(':id/estado')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
  )
  async cambiarEstadoDe(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CambiarEstadoPresupuestoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PresupuestoRespuesta> {
    const presupuesto = await this.cambiarEstado.ejecutar(
      id,
      { estado: dto.estado },
      this.aSolicitante(usuario),
    );

    return aPresupuestoRespuesta(presupuesto, this.reloj.ahora());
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
