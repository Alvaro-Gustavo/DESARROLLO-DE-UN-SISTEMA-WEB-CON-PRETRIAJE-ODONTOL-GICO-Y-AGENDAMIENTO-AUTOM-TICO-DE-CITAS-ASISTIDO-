import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ResolverReprogramacionUseCase } from '../../application/use-cases/resolver-reprogramacion.use-case';
import { SolicitarReprogramacionUseCase } from '../../application/use-cases/solicitar-reprogramacion.use-case';
import { ResolverReprogramacionDto } from '../dtos/resolver-reprogramacion.dto';
import { SolicitarReprogramacionDto } from '../dtos/solicitar-reprogramacion.dto';
import {
  ResolucionRespuesta,
  SolicitudReprogramacionRespuesta,
  aSolicitudReprogramacionRespuesta,
} from '../solicitud-reprogramacion.respuesta';

/**
 * Tramite de reprogramacion solicitado por el paciente (RN-12, RF-11).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE ESTE CONTROLADOR USA EL PREFIJO `citas` SIENDO DE OTRO MODULO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La solicitud es un **subrecurso de una cita**: no se puede pedir una
 * reprogramacion sin una cita que reprogramar, y el identificador de la cita es
 * parte de la direccion, no del cuerpo. `POST /citas/:id/reprogramaciones` dice
 * eso; `POST /solicitudes-reprogramacion` con la cita dentro del cuerpo lo
 * oculta.
 *
 * Hay ademas una razon practica que conviene no descubrir mas tarde: el frontend
 * no llama al backend directamente, pasa por el proxy de `next.config.ts`, que
 * reenvia una **lista explicita de prefijos**. `citas` ya esta en esa lista; un
 * prefijo nuevo exigiria tocar el frontend, y hasta que alguien lo hiciera el
 * endpoint responderia el HTML del 404 de Next en vez de JSON — el sintoma mas
 * desconcertante del proyecto, ya documentado en ese archivo.
 *
 * Dos controladores sobre el mismo prefijo es correcto en Nest y no hay colision:
 * las rutas son distintas. Lo que NO se hizo es poner este endpoint dentro de
 * `CitasController`, que habria sido el atajo: eso obligaria al modulo de Citas a
 * inyectar un caso de uso de Reprogramaciones y a conocer sus errores. El limite
 * del modulo se mantiene; lo compartido es una ruta, no una dependencia.
 *
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `@Roles(PACIENTE)` Y SOLO PACIENTE. Es la primera capa de ASVS V4.1.3; la
 * segunda —que la cita sea suya— la aplica el caso de uso, porque exige resolver
 * su ficha y leer la cita. Ver `visibilidad.ts` para por que recepcion y
 * SUPERADMIN quedan fuera de una escritura por primera vez en el sistema.
 *
 * `CsrfGuard` porque es un metodo mutante con cookie de sesion, igual que el resto
 * de escrituras.
 *
 * 201 Y NO 200: esto CREA un recurso —la fila del tramite— y devuelve su
 * identificador. Es la diferencia con la confirmacion de pago, que es 200 porque
 * lo que cambia es el estado de una cita que ya existia.
 */
@Controller('citas')
export class ReprogramacionesController {
  constructor(
    private readonly solicitarReprogramacion: SolicitarReprogramacionUseCase,
    private readonly resolverReprogramacion: ResolverReprogramacionUseCase,
  ) {}

  /*
    DOS RUTAS, UN METODO. `/citas/:id/reprogramaciones` es la original y la que
    usa el portal; `/citas/:id/reprogramar/solicitar` es el nombre que fijo el
    documento de la tesis (2026-10-12). Mismo caso de uso, mismas guardas: un
    alias no puede tener reglas distintas.
  */
  @Post([':id/reprogramaciones', ':id/reprogramar/solicitar'])
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.PACIENTE)
  async solicitar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) citaId: string,
    @Body() dto: SolicitarReprogramacionDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<SolicitudReprogramacionRespuesta> {
    const solicitud = await this.solicitarReprogramacion.ejecutar(
      { citaId, motivo: dto.motivo },
      this.aSolicitante(usuario),
    );

    return aSolicitudReprogramacionRespuesta(solicitud);
  }

  /**
   * Recepcion resuelve el tramite de UNA CITA: aprobar con la franja nueva o
   * rechazar con explicacion. Equivale a `PATCH /reprogramaciones/:id/resolucion`
   * (la bandeja, que identifica el tramite por su id) y delega en el mismo caso
   * de uso, que localiza la solicitud pendiente de la cita.
   *
   * 200 y no 201 por el mismo motivo que la bandeja: el recurso que cambia es
   * el tramite; la cita nueva es su consecuencia y viaja en `citaNuevaId`.
   */
  @Post(':id/reprogramar/resolver')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN)
  async resolver(
    @Param('id', new ParseUUIDPipe({ version: '4' })) citaId: string,
    @Body() dto: ResolverReprogramacionDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ResolucionRespuesta> {
    const resultado = await this.resolverReprogramacion.ejecutarPorCita(
      citaId,
      {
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
