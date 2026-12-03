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
import { EliminarExcepcionUseCase } from '../../application/use-cases/eliminar-excepcion.use-case';
import { ListarExcepcionesUseCase } from '../../application/use-cases/listar-excepciones.use-case';
import { RegistrarExcepcionUseCase } from '../../application/use-cases/registrar-excepcion.use-case';
import { ListarExcepcionesQueryDto } from '../dtos/listar-excepciones.query.dto';
import { RegistrarExcepcionDto } from '../dtos/registrar-excepcion.dto';
import { ExcepcionRespuesta, aExcepcionRespuesta } from '../horario.respuesta';

/**
 * API de las excepciones de calendario (RN-02).
 *
 * CONTROLADOR APARTE, con su propio prefijo, y no metodos dentro de
 * `HorariosController`. El motivo es de enrutado y no de estilo: las rutas de la
 * jornada son `/horarios/:doctorId`, de modo que un
 * `DELETE /horarios/excepciones/:id` colisionaria —Nest interpretaria
 * 'excepciones' como el `:doctorId` y ParseUUIDPipe responderia 400—. Un prefijo
 * distinto elimina la ambiguedad en vez de resolverla con un orden de
 * declaracion fragil.
 *
 * MAS ABIERTO QUE LA JORNADA SEMANAL: recepcion tambien puede registrar y
 * retirar excepciones. La asimetria responde a un caso real —el odontologo
 * avisa por telefono de que esta enfermo y alguien tiene que cerrar su agenda
 * antes de que un paciente reserve un hueco que nadie va a atender— y el riesgo
 * es acotado, porque una excepcion afecta a fechas concretas y se puede
 * retirar, mientras que la jornada semanal es permanente. El razonamiento
 * completo esta en `exigirPuedeGestionarExcepciones`.
 */
@Controller('excepciones-horario')
export class ExcepcionesHorarioController {
  constructor(
    private readonly registrarExcepcion: RegistrarExcepcionUseCase,
    private readonly listarExcepciones: ListarExcepcionesUseCase,
    private readonly eliminarExcepcion: EliminarExcepcionUseCase,
  ) {}

  /**
   * Registra un cierre o una apertura extraordinaria.
   *
   * `disponible: false` cierra la fecha; `true` la abre. Sin horas, la excepcion
   * abarca el dia completo — valido solo para cierres, porque una apertura sin
   * tramo abriria de 00:00 a 24:00 y no expresa nada util (CHECK
   * `chk_excepcion_apertura_con_tramo`).
   *
   * @returns la excepcion creada, ya identificada por la base.
   * @throws 404 si el doctor no existe o el solicitante no tiene por que saberlo.
   * @throws 403 si un odontologo intenta gestionar las excepciones de un colega.
   * @throws 400 si abre el dia sin indicar el tramo, o si la fecha u horas son
   *   invalidas.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.ODONTOLOGO)
  async registrar(
    @Body() dto: RegistrarExcepcionDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ExcepcionRespuesta> {
    const excepcion = await this.registrarExcepcion.ejecutar(
      {
        doctorId: dto.doctorId,
        fecha: dto.fecha,
        disponible: dto.disponible,
        horaInicio: dto.horaInicio,
        horaFin: dto.horaFin,
        motivo: dto.motivo,
      },
      this.aSolicitante(usuario),
    );

    return aExcepcionRespuesta(excepcion);
  }

  /**
   * Excepciones de un profesional en una ventana de fechas.
   *
   * Los tres parametros son obligatorios: sin ventana, el listado crecería sin
   * limite con los anos. Ver `ListarExcepcionesQueryDto`.
   *
   * Abierto a todo el personal, como la lectura de la jornada: recepcion
   * necesita ver que dias estan cerrados para gestionar la agenda.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.ODONTOLOGO)
  async listar(
    @Query() query: ListarExcepcionesQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<readonly ExcepcionRespuesta[]> {
    const excepciones = await this.listarExcepciones.ejecutar(
      { doctorId: query.doctorId, desde: query.desde, hasta: query.hasta },
      this.aSolicitante(usuario),
    );

    return excepciones.map((excepcion) => aExcepcionRespuesta(excepcion));
  }

  /**
   * Retira una excepcion.
   *
   * Borrado FISICO, a diferencia del catalogo de tratamientos: nada apunta a una
   * excepcion con `ON DELETE RESTRICT`, porque es configuracion vigente y no un
   * hecho registrado. Retirar un cierre puesto por error debe devolver la agenda
   * a su estado anterior.
   *
   * 204 sin cuerpo: no hay nada que devolver de un recurso que acaba de dejar de
   * existir.
   */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.ODONTOLOGO)
  async eliminar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    await this.eliminarExcepcion.ejecutar(id, this.aSolicitante(usuario));
  }

  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
