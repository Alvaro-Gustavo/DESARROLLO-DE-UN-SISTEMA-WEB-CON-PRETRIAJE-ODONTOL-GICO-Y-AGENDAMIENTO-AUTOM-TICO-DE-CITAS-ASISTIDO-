import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ListarMisReprogramacionesUseCase } from '../../application/use-cases/listar-mis-reprogramaciones.use-case';
import { ListarReprogramacionesPendientesUseCase } from '../../application/use-cases/listar-reprogramaciones-pendientes.use-case';
import { ResolverReprogramacionUseCase } from '../../application/use-cases/resolver-reprogramacion.use-case';
import { PoliticaDeReprogramacion } from '../../domain/value-objects/politica-de-reprogramacion';
import {
  ListarReprogramacionesQueryDto,
  ResolverReprogramacionDto,
} from '../dtos/resolver-reprogramacion.dto';
import {
  MiSolicitudRespuesta,
  PaginaRespuesta,
  aMiSolicitudRespuesta,
  ResolucionRespuesta,
  SolicitudPendienteRespuesta,
  aPaginaDePendientes,
  aSolicitudReprogramacionRespuesta,
} from '../solicitud-reprogramacion.respuesta';

/**
 * La mitad de recepcion del tramite de reprogramacion (RN-12, RN-13, RF-12).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * PREFIJO PROPIO `reprogramaciones`, NO SUBRUTA DE `citas`
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La otra mitad —la del paciente— vive bajo `/citas/:id/reprogramaciones`, porque
 * solicitar es una accion SOBRE una cita concreta. Estas dos no lo son:
 *
 *   `GET /reprogramaciones`                 es una coleccion que atraviesa TODAS
 *                                           las citas de la clinica. Colgarla de
 *                                           `/citas/:id` exigiria un identificador
 *                                           de cita que no existe en la pregunta.
 *   `PATCH /reprogramaciones/:id/resolucion` actua sobre el TRAMITE, identificado
 *                                           por su propio id. La cita se deduce
 *                                           de el, no al contrario.
 *
 * AVISO OPERATIVO QUE HAY QUE ATENDER ANTES DE TOCAR EL FRONTEND: `next.config.ts`
 * reenvia al backend una **lista explicita de prefijos**, y `reprogramaciones` no
 * esta en ella. Hasta que se anada, estas dos rutas devolveran el HTML del 404 de
 * Next en vez de JSON, con el sintoma mas desconcertante del proyecto —un error de
 * parseo muy lejos de la causa—. Esta operacion es de backend, asi que el cambio
 * queda pendiente y anotado.
 *
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `@Roles(RECEPCIONISTA, SUPERADMIN)` en los dos metodos. Es la primera capa; la
 * segunda la repiten los casos de uso, y las dos hacen falta: el guard no debe ser
 * la unica cosa que separa los dos actos que RN-12 distingue. Ver `visibilidad.ts`
 * para por que SUPERADMIN si resuelve aunque no pueda solicitar.
 *
 * EL `GET` NO LLEVA `CsrfGuard` y el `PATCH` si, igual que en el resto del
 * sistema: el guard exime los metodos no mutantes.
 */
@Controller('reprogramaciones')
export class BandejaReprogramacionesController {
  constructor(
    private readonly listarPendientes: ListarReprogramacionesPendientesUseCase,
    private readonly resolver: ResolverReprogramacionUseCase,
    private readonly listarMias: ListarMisReprogramacionesUseCase,
  ) {}

  /**
   * Las solicitudes del PACIENTE autenticado (y de los menores a su cargo), con
   * su desenlace. Es lo que el portal pinta junto a cada cita.
   *
   * Vive bajo este prefijo porque `reprogramaciones` ya pasa por el proxy de
   * Next; no choca con `@Get()` (la bandeja) ni con `:id/resolucion`.
   */
  @Get('mias')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.PACIENTE)
  async mias(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<MiSolicitudRespuesta[]> {
    const solicitudes = await this.listarMias.ejecutar(this.aSolicitante(usuario));
    return solicitudes.map(aMiSolicitudRespuesta);
  }

  /**
   * La bandeja: tramites pendientes, mas antiguos primero.
   *
   * EL ORDEN NO ES CONFIGURABLE a proposito. Una bandeja que se pueda ordenar por
   * «mas recientes» invita a atender lo ultimo que llego, y un tramite de
   * reprogramacion que envejece es un paciente esperando una llamada mientras su
   * cita se acerca — hasta que el plazo lo vuelve irresoluble.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN)
  async listar(
    @Query() query: ListarReprogramacionesQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PaginaRespuesta<SolicitudPendienteRespuesta>> {
    const pagina = await this.listarPendientes.ejecutar(
      { pagina: query.pagina, tamanoPagina: query.tamanoPagina },
      this.aSolicitante(usuario),
    );

    return aPaginaDePendientes(
      pagina,
      PoliticaDeReprogramacion.MAXIMO_REPROGRAMACIONES,
    );
  }

  /**
   * Resolver: aprobar moviendo la cita, o rechazar con explicacion.
   *
   * PATCH Y NO POST: modifica un recurso identificado —el tramite— en vez de crear
   * uno nuevo bajo una coleccion. Que la aprobacion cree una cita no lo cambia: la
   * cita es la CONSECUENCIA, no el recurso que el cliente pidio crear. Es el mismo
   * criterio que la confirmacion de pago de la fase 4, cuyo asiento tampoco la
   * convirtio en un 201.
   *
   * 200 Y NO 201 por lo mismo. El `citaNuevaId` viaja en el cuerpo para que la
   * pantalla pueda llevar a recepcion a la agenda del dia nuevo.
   *
   * NO LLEVA CLAVE DE IDEMPOTENCIA, al contrario que el cobro, y la diferencia es
   * real: aqui la repeticion ya es inocua por construccion. El `UPDATE` lleva
   * `estado = 'PENDIENTE'` en su WHERE, asi que un segundo envio del mismo boton
   * no resuelve dos veces — responde 409. En el cobro hacia falta la clave porque
   * la operacion era un INSERT en un libro append-only, donde la repeticion si
   * duplicaba.
   */
  @Patch(':id/resolucion')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN)
  async resolucion(
    @Param('id', new ParseUUIDPipe({ version: '4' })) solicitudId: string,
    @Body() dto: ResolverReprogramacionDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ResolucionRespuesta> {
    const resultado = await this.resolver.ejecutar(
      {
        solicitudId,
        decision: dto.decision,
        fechaHoraInicio: dto.fechaHoraInicio,
        observacion: dto.observacion,
      },
      this.aSolicitante(usuario),
    );

    return {
      solicitud: aSolicitudReprogramacionRespuesta(resultado.solicitud),
      citaNuevaId: resultado.citaNuevaId,
    };
  }

  /** La identidad del token con la forma que espera la capa de aplicacion. */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
