import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Query,
} from '@nestjs/common';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';

import { ConsultarDisponibilidadUseCase } from '../../application/use-cases/consultar-disponibilidad.use-case';
import { FechaLocal } from '../../domain/value-objects/fecha-local.vo';
import {
  DisponibilidadRespuesta,
  aDisponibilidadRespuesta,
} from '../disponibilidad.respuesta';
import { ConsultarDisponibilidadQueryDto } from '../dtos/consultar-disponibilidad.query.dto';

/**
 * Consulta de huecos ofertables (RF-06, RN-01, RN-03, RN-04).
 *
 * PREFIJO PROPIO, no `horarios/:doctorId/disponibilidad`, y hay dos razones:
 *
 *   1. `HorariosController` ya tiene `@Get(':doctorId')`, y una subruta obligaria
 *      a vigilar el orden de declaracion — el mismo problema que `mi-jornada`
 *      documenta alli.
 *   2. Son recursos distintos para publicos distintos. La jornada es
 *      configuracion laboral interna que solo ve el personal; la disponibilidad es
 *      la oferta del consultorio, y la ve el paciente. Colgarla de `horarios`
 *      sugeriria que comparten politica de acceso, y no la comparten.
 */
@Controller('disponibilidad')
export class DisponibilidadController {
  constructor(
    private readonly consultarDisponibilidad: ConsultarDisponibilidadUseCase,
  ) {}

  /**
   * SIN `@Roles`, deliberadamente: la ve cualquier rol autenticado, incluido
   * PACIENTE.
   *
   * Es el primer endpoint de toda la cadena de reserva al que el paciente llega,
   * y la ausencia del decorador es la decision, no un olvido. `RolesGuard` sin
   * `@Roles` deja pasar a cualquier identidad resuelta, y eso es exactamente lo
   * que se quiere: la disponibilidad de un profesional no es un dato personal de
   * nadie, es la oferta del consultorio — el equivalente al horario pegado en la
   * puerta.
   *
   * Lo que protege la privacidad no es el rol, es la FORMA DE LA RESPUESTA: solo
   * salen minutos libres, y los ocupados se omiten sin decir de quien son.
   * `AgendaOcupadaPort` no puede devolver un paciente porque su tipo no lo
   * contiene (ASVS V8.3.2, minimizacion).
   *
   * NO lleva `@Publico`: hace falta sesion. Un endpoint anonimo que enumera la
   * agenda de tres profesionales identificables es un raspado gratuito del ritmo
   * de trabajo de la clinica, y el throttler global no basta contra eso.
   *
   * SIN CsrfGuard porque es un GET: no muta nada.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  async consultar(
    @Query() query: ConsultarDisponibilidadQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DisponibilidadRespuesta> {
    const pagoEnRecepcion = query.modalidad === 'PRESENCIAL';
    if (
      pagoEnRecepcion &&
      ![RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN].includes(usuario.rol)
    ) {
      throw new ForbiddenException(
        'La disponibilidad presencial es exclusiva de recepción',
      );
    }
    const rejilla = await this.consultarDisponibilidad.ejecutar({
      pagoEnRecepcion,
      doctorId: query.doctorId,
      desde: FechaLocal.desdeIso(query.desde),
      hasta: FechaLocal.desdeIso(query.hasta),
      duracionMinutos:
        query.duracionMinutos ??
        ConsultarDisponibilidadUseCase.DURACION_POR_OMISION_MINUTOS,
    });

    return aDisponibilidadRespuesta(rejilla, FechaLocal.ZONA);
  }
}
