import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../../shared/domain/ports/notificador.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { SolicitudDeReprogramacion } from '../../domain/entities/solicitud-de-reprogramacion.entity';
import {
  CitaNoReprogramableError,
  CitaParaReprogramarNoEncontradaError,
  LimiteDeReprogramacionesAlcanzadoError,
  ReprogramacionFueraDePlazoError,
  SolicitanteSinFichaDePacienteError,
} from '../../domain/errors/reprogramaciones.errors';
import {
  ContextoDeCita,
  SOLICITUD_REPROGRAMACION_REPOSITORY,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { MotivoDeReprogramacion } from '../../domain/value-objects/motivo-de-reprogramacion.vo';
import {
  MotivoDeRechazo,
  PoliticaDeReprogramacion,
} from '../../domain/value-objects/politica-de-reprogramacion';
import { puedeSolicitarReprogramacion } from '../visibilidad';

export interface SolicitarReprogramacionComando {
  readonly citaId: string;
  readonly motivo: unknown;
}

/**
 * El paciente pide mover una cita suya (RN-12, RN-13).
 *
 * NO MUEVE NADA. Registra el tramite y responde. La cita sigue en su franja y
 * sigue ocupando la agenda hasta que recepcion resuelva, porque liberarla al
 * solicitar le costaria al paciente el horario que ya tenia a cambio de una
 * alternativa que nadie ha confirmado todavia. Ver la nota de la entidad.
 *
 * EL ORDEN DE LAS COMPROBACIONES ES LA PARTE QUE HAY QUE LEER. No es arbitrario:
 * va de lo que no cuesta una consulta a lo que si, y de lo que no revela nada a lo
 * que podria revelar algo.
 *
 *   1. El rol. Gratis, y el `RolesGuard` ya lo corto antes; esta aqui porque la
 *      segunda capa de ASVS V4.1.3 no debe depender de que el decorador siga
 *      puesto.
 *   2. El motivo. Tambien gratis, y antes de tocar la base: una peticion sin
 *      motivo no merece dos consultas.
 *   3. La ficha del solicitante. Primera consulta.
 *   4. La cita, Y SU PROPIEDAD. Segunda consulta. Aqui esta la defensa contra el
 *      IDOR, y se resuelve ANTES de evaluar la politica — ver abajo.
 *   5. La politica (estado, limite de RN-13, plazo de 24 h).
 *   6. La insercion, cuyo duplicado lo detecta el indice unico parcial del motor.
 */
@Injectable()
export class SolicitarReprogramacionUseCase {
  constructor(
    @Inject(SOLICITUD_REPROGRAMACION_REPOSITORY)
    private readonly solicitudes: SolicitudReprogramacionRepositoryPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(NOTIFICADOR_PORT)
    private readonly notificador: NotificadorPort,
  ) {}

  async ejecutar(
    comando: SolicitarReprogramacionComando,
    solicitante: Solicitante,
  ): Promise<SolicitudDeReprogramacion> {
    if (!puedeSolicitarReprogramacion(solicitante.rol)) {
      throw new CitaParaReprogramarNoEncontradaError();
    }

    const motivo = MotivoDeReprogramacion.crear(comando.motivo);

    const pacienteId =
      await this.perfilesDePaciente.resolverPacienteIdPorUsuario(
        solicitante.usuarioId,
      );

    if (pacienteId === null) {
      throw new SolicitanteSinFichaDePacienteError();
    }

    const cita = await this.solicitudes.buscarContextoDeCita(comando.citaId);

    /*
      NO EXISTE Y NO ES TUYA DAN LA MISMA RESPUESTA, y esto es lo unico de este
      caso de uso que es una decision de seguridad y no de negocio.

      Si una cita ajena diera 403 y una inexistente 404, un paciente podria
      recorrer identificadores y quedarse con los que devuelven 403: tendria una
      lista de citas reales de otras personas. No sabria de quien, pero sabria que
      existen y cuantas hay — y eso ya es un dato de pacientes de una clinica
      dental. Es el IDOR de ASVS V4.1.1, y la unica defensa que funciona es que
      las dos preguntas sean indistinguibles desde fuera.

      Nota sobre el 404 del rol: la comprobacion de arriba lanza este MISMO error
      y no un 403, por lo mismo. A un odontologo que llame a este endpoint no hay
      que confirmarle que el identificador que probo corresponde a una cita.
    */
    if (cita === null || cita.pacienteId !== pacienteId) {
      throw new CitaParaReprogramarNoEncontradaError();
    }

    /*
      EL RELOJ SE LEE UNA SOLA VEZ, y la variable existe por eso.

      La primera version llamaba a `this.reloj.ahora()` dentro de `evaluar` y otra
      vez al construir el error del plazo. Funcionaba, y era la forma de convertir
      esta regla en una prueba intermitente: entre las dos lecturas pasan
      microsegundos, asi que una cita situada exactamente en el borde de las 24 h
      podia ser rechazada por la politica y, al redactar el mensaje, resultar que
      ya faltaban 23 h 59 min 59,999 s. El numero del texto no coincidiria con el
      numero que decidio, y en el borde ni siquiera de forma reproducible.

      Un instante por operacion. Es la razon de que el reloj sea un puerto.
    */
    const ahora = this.reloj.ahora();
    const veredicto = PoliticaDeReprogramacion.evaluar(cita, ahora);

    if (!veredicto.permitida) {
      throw this.errorDe(veredicto.motivo, cita, ahora);
    }

    const solicitud = await this.solicitudes.registrar({
      citaId: comando.citaId,
      // SE FIRMA CON EL USUARIO DEL TOKEN, no con el pacienteId: la columna
      // `solicitado_por` apunta a `usuarios`, y lo que la tabla registra es quien
      // pulso, no de quien es la ficha. La distincion importara el dia que un
      // tutor solicite por un menor (RN-19).
      solicitadoPor: solicitante.usuarioId,
      motivo,
    });

    // Al odontologo titular. El motivo NO viaja en el correo: es texto libre del
    // paciente y puede contener datos de salud; lo ve en el sistema.
    await this.notificador.encolar({
      tipo: TipoDeAviso.REPROGRAMACION_SOLICITADA,
      citaId: solicitud.citaId,
    });

    return solicitud;
  }

  /**
   * Traduce el veredicto del dominio al error que corresponde.
   *
   * ES AQUI Y NO EN LA POLITICA porque la eleccion de categoria decide el codigo
   * HTTP, y con el si el mensaje llega al paciente. Un rechazo por plazo o por
   * limite es un hecho estable sobre su propia cita y el texto es lo unico
   * accionable, asi que va por 403, que es la unica categoria —con 503— cuyo
   * mensaje el filtro global deja pasar. Un estado no reprogramable es casi
   * siempre una carrera contra recepcion, y eso es un 409.
   *
   * El `switch` no lleva `default`: con `noFallthroughCasesInSwitch` y el enum
   * cerrado, anadir un motivo nuevo sin tratarlo aqui es un error de compilacion.
   * Es a proposito — un motivo de rechazo sin error asignado saldria al cliente
   * como 500.
   */
  private errorDe(
    motivo: MotivoDeRechazo,
    cita: ContextoDeCita,
    ahora: Date,
  ): Error {
    switch (motivo) {
      case MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE:
        return new CitaNoReprogramableError(cita.estado);

      case MotivoDeRechazo.LIMITE_ALCANZADO:
        return new LimiteDeReprogramacionesAlcanzadoError(
          cita.vecesReprogramada,
        );

      case MotivoDeRechazo.FUERA_DE_PLAZO:
        return new ReprogramacionFueraDePlazoError(
          PoliticaDeReprogramacion.horasHasta(cita.inicio, ahora),
        );
    }
  }
}
