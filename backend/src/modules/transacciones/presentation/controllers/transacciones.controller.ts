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
import { ListarTransaccionesUseCase } from '../../application/use-cases/listar-transacciones.use-case';
import { ObtenerTransaccionUseCase } from '../../application/use-cases/obtener-transaccion.use-case';
import { RegistrarAjusteUseCase } from '../../application/use-cases/registrar-ajuste.use-case';
import { RegistrarMovimientoUseCase } from '../../application/use-cases/registrar-movimiento.use-case';
import { ListarTransaccionesQueryDto } from '../dtos/listar-transacciones.query.dto';
import { RegistrarAjusteDto } from '../dtos/registrar-ajuste.dto';
import { RegistrarMovimientoDto } from '../dtos/registrar-movimiento.dto';
import {
  PaginaRespuesta,
  TransaccionRespuesta,
  aPaginaRespuesta,
  aTransaccionRespuesta,
} from '../transaccion.respuesta';

/**
 * API del ledger financiero.
 *
 * Ningun metodo lleva @Publico, asi que JwtAuthGuard —global— exige token valido
 * en todos.
 *
 * NO EXISTE PATCH NI DELETE, Y ESA AUSENCIA ES EL MODULO ENTERO. No es una
 * omision de alcance como la de Presupuestos —donde el DELETE seria tecnicamente
 * posible y se decidio no ofrecerlo—: aqui la tabla lleva dos triggers que
 * rechazan UPDATE, DELETE y TRUNCATE con SQLSTATE 23001. Un endpoint de
 * modificacion devolveria un error en cada llamada.
 *
 * La correccion de un asiento equivocado es POST /transacciones/ajustes, que
 * escribe una fila NUEVA apuntando a la anterior. El historico conserva las dos:
 * el error y su rectificacion. Eso es lo que hace auditable el ledger
 * (ASVS V1.2.2).
 *
 * EL ODONTOLOGO NO ENTRA A NINGUN ENDPOINT, a diferencia de Presupuestos. Un
 * presupuesto es una oferta y su emisor necesita verla; el ledger es el
 * historial de pagos del paciente, que no le hace falta a quien trata y
 * sabiendolo puede condicionar la atencion. Razonado en application/visibilidad.ts.
 *
 * CsrfGuard va solo en los metodos que mutan. El guard ignora GET, HEAD y
 * OPTIONS por su cuenta, asi que ponerlo en las lecturas seria ruido: mismo
 * criterio que en el resto de modulos.
 */
@Controller('transacciones')
export class TransaccionesController {
  constructor(
    private readonly registrarMovimiento: RegistrarMovimientoUseCase,
    private readonly registrarAjuste: RegistrarAjusteUseCase,
    private readonly obtenerTransaccion: ObtenerTransaccionUseCase,
    private readonly listarTransacciones: ListarTransaccionesUseCase,
  ) {}

  /**
   * Registrar un cobro, un pago o una devolucion.
   *
   * SUPERADMIN y RECEPCIONISTA. El odontologo queda fuera por separacion de
   * funciones: quien fija el precio del tratamiento no deberia ser quien declara
   * que el dinero entro. Es el mismo control que ya aplica Presupuestos al
   * excluir al emisor de registrar la respuesta del paciente.
   *
   * `registradoPor` sale del token, nunca del cuerpo: si el cliente pudiera
   * enviarlo, cualquiera con permiso de escritura podria atribuir un asiento a un
   * companero, y en un ledger inmutable esa atribucion falsa se queda escrita.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async registrar(
    @Body() dto: RegistrarMovimientoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransaccionRespuesta> {
    const transaccion = await this.registrarMovimiento.ejecutar(
      {
        pacienteId: dto.pacienteId,
        citaId: dto.citaId ?? null,
        tipoMovimiento: dto.tipoMovimiento,
        monto: dto.monto,
      },
      this.aSolicitante(usuario),
    );

    return aTransaccionRespuesta(transaccion);
  }

  /**
   * Registrar un AJUSTE: la unica via de rectificacion del ledger.
   *
   * SOLO SUPERADMIN, y es el permiso mas estrecho del sistema. Todo lo demas en
   * este modulo anade hechos; esto reescribe el significado de un hecho anterior,
   * y es exactamente la operacion que usaria quien quisiera tapar un descuadre
   * propio. Que la emitiera el mismo rol que cobra vaciaria de contenido la
   * inmutabilidad.
   *
   * Ruta propia y no un tipo mas del POST general, porque exige tres cosas que
   * el otro no: origen obligatorio, que ese origen sea del mismo paciente y un
   * rol distinto. Esconderlas detras de un `if` sobre el tipo las habria hecho
   * invisibles en la superficie de la API.
   */
  @Post('ajustes')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN)
  async ajustar(
    @Body() dto: RegistrarAjusteDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransaccionRespuesta> {
    const transaccion = await this.registrarAjuste.ejecutar(
      {
        transaccionCorregidaId: dto.transaccionCorregidaId,
        monto: dto.monto,
      },
      this.aSolicitante(usuario),
    );

    return aTransaccionRespuesta(transaccion);
  }

  /**
   * Extracto paginado y cronologico, con filtros opcionales.
   *
   * No devuelve saldo: un saldo al pie de una pagina de veinte movimientos
   * invita a leerse como el saldo de la cuenta. Ver la nota de
   * transaccion.respuesta.ts.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async listar(
    @Query() query: ListarTransaccionesQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PaginaRespuesta<TransaccionRespuesta>> {
    const pagina = await this.listarTransacciones.ejecutar(
      {
        pacienteId: query.pacienteId,
        citaId: query.citaId,
        tipoMovimiento: query.tipoMovimiento,
        pagina: query.pagina,
        tamanoPagina: query.tamanoPagina,
      },
      this.aSolicitante(usuario),
    );

    return aPaginaRespuesta(pagina);
  }

  /**
   * Un asiento concreto.
   *
   * La ruta va DESPUES de `/ajustes` a proposito: Nest resuelve por orden de
   * declaracion, y con `:id` declarado antes, `POST /transacciones/ajustes`
   * seguiria funcionando —son verbos distintos— pero un `GET` futuro sobre esa
   * misma ruta caeria aqui e intentaria parsear "ajustes" como UUID. Declararlo
   * en este orden evita tener que acordarse el dia que se anada.
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransaccionRespuesta> {
    const transaccion = await this.obtenerTransaccion.ejecutar(
      id,
      this.aSolicitante(usuario),
    );

    return aTransaccionRespuesta(transaccion);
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
