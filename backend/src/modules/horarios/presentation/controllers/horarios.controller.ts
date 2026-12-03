import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { DefinirJornadaUseCase } from '../../application/use-cases/definir-jornada.use-case';
import { ObtenerJornadaUseCase } from '../../application/use-cases/obtener-jornada.use-case';
import { DefinirJornadaDto } from '../dtos/definir-jornada.dto';
import { JornadaRespuesta, aJornadaRespuesta } from '../horario.respuesta';

/**
 * API de la jornada laboral semanal (RN-02, RF-18).
 *
 * Ningun metodo lleva @Publico, asi que JwtAuthGuard —global— exige token
 * valido en todos. La autorizacion se reparte en dos niveles, como en el resto
 * del sistema:
 *
 *   - @Roles decide quien puede LLAMAR al endpoint. Decision de rol puro.
 *   - El caso de uso decide si ESA jornada corresponde al solicitante, lo que
 *     exige resolver su perfil de doctor y por tanto no cabe en un guard
 *     (ASVS V4.1.3). Las reglas viven en `autorizacion-de-jornada.ts`.
 *
 * POR QUE `PUT` Y NO `POST` NI `PATCH`. El cuerpo describe el ESTADO FINAL de
 * la semana, no un cambio incremental: lo que no viene deja de existir. Eso es
 * exactamente la semantica de PUT, y lo hace idempotente — enviar dos veces la
 * misma jornada deja el mismo estado—. Un PATCH prometeria modificacion parcial,
 * que es justo lo que este recurso no ofrece y por los motivos que documenta
 * `JornadaSemanal`.
 *
 * NO HAY ENDPOINT DE DISPONIBILIDAD AQUI, y es una frontera deliberada. Este
 * controlador expone la CONFIGURACION LABORAL del profesional, que es asunto
 * interno de la clinica. Los huecos ofertables al paciente son otra cosa: se
 * calculan cruzando esta jornada con las excepciones y las citas ya ocupadas, y
 * viven en el modulo de disponibilidad. Mezclarlos obligaria a abrir este
 * recurso al rol PACIENTE y le expondria la agenda laboral completa de cada
 * odontologo.
 */
@Controller('horarios')
export class HorariosController {
  constructor(
    private readonly definirJornada: DefinirJornadaUseCase,
    private readonly obtenerJornada: ObtenerJornadaUseCase,
  ) {}

  /**
   * Jornada del propio odontologo, resuelta desde el token.
   *
   * DEBE declararse ANTES de `@Get(':doctorId')`. Nest resuelve las rutas en el
   * orden en que se registran los metodos: si `:doctorId` fuera primero,
   * capturaria la cadena 'mi-jornada' como identificador y ParseUUIDPipe
   * responderia 400 a un endpoint perfectamente valido.
   *
   * El doctor NUNCA viaja en la ruta. Es la misma garantia que saco `creadoPor`
   * del cuerpo en Citas: si el cliente pudiera enviarlo, bastaria cambiar el
   * identificador de la URL para leer la jornada de un colega.
   *
   * @returns la jornada del titular, vacia si no tiene tramos definidos.
   * @throws 409 si la cuenta no tiene perfil de doctor dado de alta.
   */
  @Get('mi-jornada')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.ODONTOLOGO)
  async miJornada(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<JornadaRespuesta> {
    const { doctorId, jornada } = await this.obtenerJornada.ejecutarParaPropio(
      this.aSolicitante(usuario),
    );

    return aJornadaRespuesta(doctorId, jornada);
  }

  /**
   * Jornada de un profesional concreto.
   *
   * Abierto a todo el personal: recepcion necesita ver las tres agendas para
   * gestionar la ocupacion, y un odontologo ve la de un colega igual que ve su
   * perfil en el listado.
   *
   * Un paciente recibe 403 de RolesGuard, no el 404 del caso de uso: el rol no
   * esta en `@Roles` y el guard corta antes de tocar la base. Ese 403 no filtra
   * nada, porque se emite sin haber comprobado si el doctor existe. El 404 del
   * caso de uso queda como segunda linea para los consumidores internos; ver
   * `exigirPuedeLeerJornada`.
   */
  @Get(':doctorId')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.ODONTOLOGO)
  async obtener(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<JornadaRespuesta> {
    const jornada = await this.obtenerJornada.ejecutar(
      doctorId,
      this.aSolicitante(usuario),
    );

    return aJornadaRespuesta(doctorId, jornada);
  }

  /**
   * Define o reemplaza la jornada semanal completa.
   *
   * SOLO el titular o un SUPERADMIN. Recepcion queda fuera a proposito: la
   * jornada es la disponibilidad laboral del profesional, no un dato operativo
   * del dia, y que recepcion pudiera reescribirla permitiria asignarle turnos
   * sin su consentimiento. Para el caso en que recepcion necesita intervenir
   * —el doctor avisa de que esta enfermo— existen las excepciones. El
   * razonamiento completo esta en `exigirPuedeModificarJornada`.
   *
   * Un ODONTOLOGO que no es el titular recibe 403, no 404: acaba de poder leer
   * esa jornada por el endpoint de arriba, asi que ocultarsela no ocultaria
   * nada.
   *
   * @returns la jornada tal y como quedo persistida.
   */
  @Put(':doctorId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.ODONTOLOGO)
  async definir(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Body() dto: DefinirJornadaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<JornadaRespuesta> {
    const jornada = await this.definirJornada.ejecutar(
      {
        doctorId,
        bandas: dto.bandas.map((banda) => ({
          dia: banda.dia,
          horaInicio: banda.horaInicio,
          horaFin: banda.horaFin,
        })),
      },
      this.aSolicitante(usuario),
    );

    return aJornadaRespuesta(doctorId, jornada);
  }

  /**
   * Traduce el usuario del token al `Solicitante` que esperan los casos de uso.
   *
   * La capa de aplicacion no conoce la forma del JWT: recibe solo el
   * identificador y el rol. Ver la nota de `Solicitante`.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
