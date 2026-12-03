import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../../shared/domain/ports/notificador.port';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Cita } from '../../domain/entities/cita.entity';
import {
  CitaNoEncontradaError,
  ConfirmacionDePagoNoPermitidaError,
  ConfirmacionDeReservaFueraDeEstadoError,
  PrecioDeTratamientoNoDisponibleError,
} from '../../domain/errors/citas.errors';
import {
  CONFIRMACION_DE_PAGO_REPOSITORY,
  ConfirmacionDePagoPort,
  ResultadoConfirmacion,
} from '../../domain/ports/confirmacion-de-pago.port';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import {
  PRECIO_DE_TRATAMIENTO_PORT,
  PrecioDeTratamientoPort,
} from '../../domain/ports/precio-de-tratamiento.port';
import { AdelantoDeReserva } from '../../domain/value-objects/adelanto-de-reserva.vo';
import {
  ClaveIdempotencia,
  OPERACION_CONFIRMAR_PAGO_RESERVA,
} from '../../domain/value-objects/clave-idempotencia.vo';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';

export interface ConfirmarPagoComando {
  readonly citaId: string;
  /** La clave cruda tal como llego en la cabecera. El VO la valida. */
  readonly claveIdempotencia: unknown;
}

export interface ConfirmacionDePago {
  readonly cita: Cita;
  readonly adelanto: AdelantoDeReserva;
  readonly resultado: ResultadoConfirmacion;
}

/**
 * Recepcion verifico el pago por QR: la reserva pasa a cita firme (RN-06, RN-07).
 *
 * ES LA SEGUNDA MITAD DE RN-05. La primera mitad —la fase 4 inicial— dio a la
 * reserva una de sus tres salidas: EXPIRADA, por abandono. Esta da la que
 * importa: AGENDADA, por pago. Sin ella, el unico final posible de una reserva
 * era perderla.
 *
 * TRES COSAS OCURREN, Y O OCURREN LAS TRES O NINGUNA:
 *
 *   1. Se registra la clave de idempotencia (RN-07).
 *   2. Se asienta el adelanto en el ledger como PAGO negativo (RN-06).
 *   3. La cita pasa de RESERVADA a AGENDADA.
 *
 * El orden en que se escriben no lo decide este caso de uso: las tres van en una
 * sola transaccion del puerto, y el motivo esta razonado en
 * `confirmacion-de-pago.port.ts`. Lo que SI decide aqui es todo lo demas: quien
 * puede, si el estado lo admite, y cuanto es el 30%.
 *
 * POR QUE AGENDADA Y NO CONFIRMADA. Son dos confirmaciones distintas y el
 * dominio ya las distinguia: esta dice que el DINERO existe; CONFIRMADA sigue
 * significando que el paciente avisa que vendra, normalmente al responder al
 * recordatorio de 48 h de RN-15. Fusionarlas daria por avisado a quien solo pago.
 *
 * EL PLAZO DE RETENCION NO SE LIMPIA al confirmar, y es intencionado: queda como
 * constancia de hasta cuando estuvo retenida la franja, que es el dato con el que
 * se calibra el plazo de RN-05. Que eso funcione depende de que
 * `Cita.cambiarEstado` lo arrastre — lo hace desde esta fase, y antes no.
 */
@Injectable()
export class ConfirmarPagoDeReservaUseCase {
  private readonly logger = new Logger(ConfirmarPagoDeReservaUseCase.name);

  /**
   * Quien puede confirmar un cobro.
   *
   * EL ODONTOLOGO QUEDA FUERA, igual que en el alta de citas: no maneja la caja.
   * Y el PACIENTE tambien, por la razon economica de RN-06 que explica
   * `ConfirmacionDePagoNoPermitidaError` — una barrera que el interesado puede
   * declarar satisfecha no es una barrera.
   */
  private static readonly ROLES_AUTORIZADOS: readonly RolUsuario[] = [
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
  ];

  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(PRECIO_DE_TRATAMIENTO_PORT)
    private readonly precios: PrecioDeTratamientoPort,
    @Inject(CONFIRMACION_DE_PAGO_REPOSITORY)
    private readonly confirmaciones: ConfirmacionDePagoPort,
    @Inject(NOTIFICADOR_PORT)
    private readonly notificador: NotificadorPort,
  ) {}

  async ejecutar(
    comando: ConfirmarPagoComando,
    solicitante: Solicitante,
  ): Promise<ConfirmacionDePago> {
    /*
      LA CLAVE SE VALIDA PRIMERO, antes incluso de leer la cita.

      Es lo mas barato de rechazar y no depende de nada: una clave malformada es
      un 400 que no necesita haber tocado la base. Hacerlo despues significaria
      que una peticion sin cabecera consume una lectura.
    */
    const clave = ClaveIdempotencia.crear(comando.claveIdempotencia);

    /*
      AUTORIZACION POR ROL, REPETIDA AQUI A PROPOSITO.

      `RolesGuard` ya restringe el endpoint. Se comprueba otra vez porque la
      autorizacion a nivel de recurso es logica de negocio y debe sostenerse
      aunque manana alguien reetiquete el controlador (ASVS V4.1.3, el mismo
      criterio de `RegistrarMovimientoUseCase`). En una operacion que mueve
      dinero y es irreversible, esa defensa en profundidad no es ceremonia.
    */
    if (
      !ConfirmarPagoDeReservaUseCase.ROLES_AUTORIZADOS.includes(solicitante.rol)
    ) {
      throw new ConfirmacionDePagoNoPermitidaError();
    }

    /*
      LA REPETICION SE ATIENDE ANTES QUE CUALQUIER OTRA COSA, Y EL ORDEN ES LA
      CORRECCION DE UN FALLO REAL.

      La primera version comprobaba el estado antes de mirar la clave, y el doble
      clic fallaba: al llegar el segundo intento la cita ya estaba AGENDADA, asi
      que respondia 409 «la cita no esta pendiente de pago». Tecnicamente cierto y
      completamente inutil — el cliente no puede distinguir «ya estaba cobrado,
      todo bien» de «no se pudo cobrar», que es LA ambiguedad que RN-07 existe
      para eliminar. Un reintento tras un timeout habria dejado a recepcion
      creyendo que el cobro fallo.

      Asi que la clave se consulta primero y, si ya se uso, se devuelve el
      resultado del intento original sin volver a evaluar nada: ni rol, ni estado,
      ni precio. La peticion repetida no es una operacion nueva que haya que
      autorizar otra vez; es la misma, cuyo resultado ya se decidio.
    */
    const repeticion = await this.confirmaciones.buscarResultado(
      OPERACION_CONFIRMAR_PAGO_RESERVA,
      clave.valor,
      solicitante.usuarioId,
    );

    if (repeticion !== null) {
      return this.armarRespuestaDeRepeticion(repeticion);
    }

    const cita = await this.citas.buscarPorId(comando.citaId);

    if (cita === null) {
      throw new CitaNoEncontradaError();
    }

    /*
      EL ESTADO SE COMPRUEBA DOS VECES, aqui y dentro de la transaccion.

      Aqui para dar un error claro sin abrir una transaccion ni calcular nada.
      Alli porque entre esta lectura y la escritura cabe el barrido de expiracion:
      es la carrera real entre recepcion verificando un QR y un plazo que vence.
      Solo la comprobacion de dentro es una garantia; esta es cortesia.
    */
    if (cita.estado !== EstadoCita.RESERVADA) {
      /*
        ANTES DE DAR 409, SE VUELVE A MIRAR LA CLAVE. Y esta relectura cierra una
        carrera que la prueba de cinco peticiones simultaneas encontro.

        La secuencia que falla sin esto: la peticion consulta la clave y no la
        encuentra (el ganador aun no habia confirmado), el ganador confirma, y
        entonces esta peticion lee la cita y la ve AGENDADA. Concluir 409 seria
        exactamente el error que el cortocircuito de arriba evita, solo que en una
        ventana de milisegundos: el cliente recibiria «conflicto» por un cobro que
        SI se hizo con su propia clave.

        Es la misma leccion aplicada dos veces: una comprobacion de estado nunca
        debe poder convertir una repeticion en un error.
      */
      const tardia = await this.confirmaciones.buscarResultado(
        OPERACION_CONFIRMAR_PAGO_RESERVA,
        clave.valor,
        solicitante.usuarioId,
      );

      if (tardia !== null) {
        return this.armarRespuestaDeRepeticion(tardia);
      }

      throw new ConfirmacionDeReservaFueraDeEstadoError(cita.estado);
    }

    /*
      LA TRANSICION LA VALIDA EL DOMINIO, no un `if` de este caso de uso.

      `cambiarEstado` consulta la maquina de estados y lanza si el salto no
      existe. Llamarlo aqui —aunque el estado ya se haya comprobado arriba— es lo
      que mantiene una sola fuente de verdad sobre que transiciones son legales:
      si algun dia RESERVADA -> AGENDADA dejara de serlo, esto fallaria en vez de
      seguir escribiendo.
    */
    const confirmada = cita.cambiarEstado(EstadoCita.AGENDADA);

    const precioBase = await this.precios.precioBaseDe(cita.tipoTratamientoId);

    if (precioBase === null) {
      throw new PrecioDeTratamientoNoDisponibleError();
    }

    const adelanto = AdelantoDeReserva.desdePrecioBase(precioBase);

    const resultado = await this.confirmaciones.confirmar({
      operacion: OPERACION_CONFIRMAR_PAGO_RESERVA,
      clave: clave.valor,
      usuarioId: solicitante.usuarioId,
      citaId: cita.id,
      pacienteId: cita.pacienteId,
      estadoDestino: confirmada.estado,
      precioConfirmado: adelanto.precioBase.aCadenaDecimal(),
      adelantoConfirmado: adelanto.importe.aCadenaDecimal(),
      /*
        UN TRATAMIENTO GRATUITO NO PRODUCE ASIENTO.

        `transacciones_financieras_monto_check` prohibe el importe cero, asi que
        asentar un adelanto de 0.00 reventaria con un 23514. La alternativa
        —rechazar la confirmacion— seria peor: dejaria sin via de confirmacion a
        una primera consulta de valoracion gratuita, que es un caso real de la
        clinica. Asi que la cita avanza de estado y el libro no se toca.
      */
      montoAdelanto: adelanto.exigeAsiento() ? adelanto.aMontoDeLedger() : null,
    });

    /*
      AQUI `repetida` SOLO PUEDE SER CIERTO POR LA CARRERA.

      La repeticion normal ya salio arriba. Si el puerto la reporta en este punto
      es porque dos peticiones simultaneas con la misma clave llegaron a la
      transaccion a la vez y esta perdio contra la clave primaria. Se registra
      —un cobro duplicado evitado merece una linea— y se devuelve el resultado de
      la ganadora, que es lo mismo que vera la otra peticion.
    */
    if (resultado.repetida) {
      this.logger.log(
        `Confirmacion de pago simultanea para la cita ${resultado.citaId}: ` +
          'otra peticion con la misma clave gano la carrera, no se cobro dos veces',
      );

      return this.armarRespuestaDeRepeticion(resultado);
    }

    /*
      «Cita Confirmada», solo en la confirmacion REAL. Las repeticiones de la
      misma clave salen antes por `armarRespuestaDeRepeticion` y no avisan: un
      doble clic de recepcion no debe mandar dos correos al paciente.
    */
    await this.notificador.encolar({
      tipo: TipoDeAviso.PAGO_CONFIRMADO,
      citaId: confirmada.id,
    });

    return {
      cita: confirmada,
      adelanto,
      resultado,
    };
  }

  /**
   * Respuesta de una repeticion: se relee todo, no se recalcula nada.
   *
   * SE DEVUELVE EL ESTADO REAL y no el que este intento habria producido. La cita
   * puede haber avanzado mas desde el intento original —a CONFIRMADA, por
   * ejemplo—, y mostrar AGENDADA haria que la pantalla de recepcion pintara
   * botones que ya no son legales.
   *
   * El adelanto se RECALCULA desde el precio actual del tratamiento, y eso tiene
   * un limite que conviene nombrar: si el precio del catalogo cambio entre el
   * cobro y el reintento, el importe informado no sera el asentado. El asiento
   * —que es el dato que vale, y es inmutable— si es el original, y viaja en
   * `transaccionId`. Guardar el importe cobrado en la clave de idempotencia lo
   * resolveria, pero exigiria ensanchar la tabla para un caso que solo ocurre si
   * alguien edita un precio en el intervalo entre un clic y su reintento.
   */
  private async armarRespuestaDeRepeticion(
    resultado: ResultadoConfirmacion,
  ): Promise<ConfirmacionDePago> {
    const cita = await this.citas.buscarPorId(resultado.citaId);

    if (cita === null) {
      // La clave apunta a una cita que ya no existe. No se puede responder con
      // el recurso original porque no hay recurso.
      throw new CitaNoEncontradaError();
    }

    const precioBase = await this.precios.precioBaseDe(cita.tipoTratamientoId);

    if (precioBase === null) {
      throw new PrecioDeTratamientoNoDisponibleError();
    }

    return {
      cita,
      adelanto: AdelantoDeReserva.desdePrecioBase(precioBase),
      resultado,
    };
  }
}
