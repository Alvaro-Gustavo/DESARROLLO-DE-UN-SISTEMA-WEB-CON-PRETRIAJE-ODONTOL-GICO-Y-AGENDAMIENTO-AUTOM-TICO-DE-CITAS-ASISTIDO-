import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

export interface FichaClinicaProps {
  readonly id: string;
  readonly pacienteId: string;
  /** Doctor que firma el acto clinico. Sale del token, nunca del cuerpo. */
  readonly doctorId: string;
  /** Cita que origino la ficha. Null si la atencion no venia agendada. */
  readonly citaId: string | null;
  /**
   * Diagnostico EN CLARO.
   *
   * La entidad de dominio nunca ve bytes cifrados: el cifrado es un detalle de
   * como se guarda, no de que es una ficha, y vive por tanto en el adaptador de
   * persistencia. Si el dominio manejara el sobre cifrado, cualquier regla de
   * negocio sobre el contenido seria imposible de escribir sin descifrar a mano.
   */
  readonly diagnostico: string | null;
  readonly notas: string | null;
  readonly creadoEn: Date;
}

/**
 * Datos para registrar una ficha.
 *
 * Sin `id` ni `creadoEn`: los pone el motor (gen_random_uuid() y DEFAULT now()).
 * `doctorId` SI viaja, porque lo decide la aplicacion resolviendo el token, no
 * el motor.
 */
export interface DatosNuevaFichaClinica {
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly citaId: string | null;
  readonly diagnostico: string | null;
  readonly notas: string | null;
}

/**
 * Entidad de dominio FichaClinica.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * NO TIENE NINGUN METODO QUE DEVUELVA UNA FICHA MODIFICADA, y esa ausencia es la
 * decision central del modulo. Sus hermanas Cita y Doctor son inmutables en el
 * sentido tecnico —`cambiarEstado` devuelve una instancia nueva que despues se
 * persiste con un UPDATE—, pero una ficha clinica es inmutable en un sentido mas
 * fuerte: la FILA tampoco se actualiza. Es el testimonio de un acto medico
 * fechado y firmado por un profesional concreto, y reescribir su diagnostico no
 * corrige un dato, falsifica lo que consta que ese doctor afirmo ese dia.
 *
 * Una correccion clinica es una ficha NUEVA. El historial completo es la
 * secuencia, y el estado vigente es la ultima entrada.
 *
 * La garantia no depende de que esta clase no ofrezca mutadores: los triggers
 * `trg_bloquear_mutacion_fichas` y `trg_bloquear_truncate_fichas` la sostienen
 * en el motor, igual que en el ledger financiero. El dominio y la base dicen lo
 * mismo, y la base tiene la ultima palabra.
 */
export class FichaClinica {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly citaId: string | null;
  readonly diagnostico: string | null;
  readonly notas: string | null;
  readonly creadoEn: Date;

  private constructor(props: FichaClinicaProps) {
    this.id = props.id;
    this.pacienteId = props.pacienteId;
    this.doctorId = props.doctorId;
    this.citaId = props.citaId;
    this.diagnostico = props.diagnostico;
    this.notas = props.notas;
    this.creadoEn = props.creadoEn;
  }

  /**
   * Unica via para construir una FichaClinica validada.
   *
   * Comprueba los identificadores —primitivos sin VO propio— por la misma razon
   * que Cita: un UUID con basura no falla al construir el objeto, falla mucho
   * despues como violacion de FK, con un error opaco del motor y una transaccion
   * ya abierta.
   *
   * Exige ademas que la ficha tenga CONTENIDO. Una ficha con diagnostico y notas
   * ambos vacios no es un acto clinico registrado, es una fila que ocupa sitio
   * en un historial que despues nadie puede borrar — y, al ser append-only, el
   * error no tiene arreglo posterior.
   */
  static crear(props: FichaClinicaProps): FichaClinica {
    const identificadores: ReadonlyArray<[string, string]> = [
      ['identificador de la ficha', props.id],
      ['paciente', props.pacienteId],
      ['doctor', props.doctorId],
    ];

    for (const [nombre, valor] of identificadores) {
      if (!FichaClinica.PATRON_UUID.test(valor)) {
        throw new ValorInvalidoError(`El ${nombre} no es un UUID valido`);
      }
    }

    if (props.citaId !== null && !FichaClinica.PATRON_UUID.test(props.citaId)) {
      throw new ValorInvalidoError('La cita no es un UUID valido');
    }

    if (Number.isNaN(props.creadoEn.getTime())) {
      throw new ValorInvalidoError(
        'La fecha de creacion de la ficha no es valida',
      );
    }

    FichaClinica.exigirContenido(props.diagnostico, props.notas);

    return new FichaClinica(props);
  }

  /**
   * Exige que la ficha tenga contenido, sin necesitar la entidad construida.
   *
   * EXISTE PORQUE `crear` NO ESTA EN LA RUTA DE ESCRITURA, y conviene que se
   * entienda el motivo antes de "simplificarlo". `id` y `creadoEn` los genera el
   * motor, asi que solo se conocen DESPUES del INSERT: cuando habria una entidad
   * que validar, la fila ya esta escrita — y en una tabla append-only, escrita
   * para siempre. El adaptador mapea con `reconstituir`, que no valida a
   * proposito.
   *
   * De modo que la regla tiene que poder comprobarse ANTES, sobre los datos
   * sueltos. El caso de uso la invoca; `crear` tambien, para que ambas vias
   * apliquen exactamente la misma condicion y no puedan divergir.
   *
   * Una ficha con diagnostico y notas vacios no es un acto clinico registrado:
   * es una fila que ocupa sitio en un historial que despues nadie puede borrar.
   */
  static exigirContenido(
    diagnostico: string | null,
    notas: string | null,
  ): void {
    if (!FichaClinica.tieneContenido(diagnostico, notas)) {
      throw new ValorInvalidoError(
        'La ficha clinica debe incluir al menos un diagnostico o unas notas',
      );
    }
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: FichaClinicaProps): FichaClinica {
    return new FichaClinica(props);
  }

  private static tieneContenido(
    diagnostico: string | null,
    notas: string | null,
  ): boolean {
    const conTexto = (valor: string | null): boolean =>
      valor !== null && valor.trim().length > 0;

    return conTexto(diagnostico) || conTexto(notas);
  }

  /**
   * ¿La firma este doctor?
   *
   * Es la pregunta que decide el acceso a los campos cifrados, conforme al
   * COMMENT auditado de la tabla: acceso exclusivo al doctor_id asignado.
   */
  esDelDoctor(doctorId: string): boolean {
    return this.doctorId === doctorId;
  }

  /**
   * ¿Admite todavia anotaciones de odontograma en `ahora`?
   *
   * CERROJO DE 24 HORAS (2026-10-09). Una ficha es el registro de UNA consulta,
   * y su odontograma la radiografia de ese dia. Anotar en ella semanas despues
   * reescribiria lo que consta que se observo en esa fecha: lo que se ve hoy se
   * documenta en una ficha nueva, no en la de la consulta anterior. La ventana
   * de 24 horas cubre completar la ficha al terminar la jornada.
   *
   * El limite es EXCLUSIVO en el extremo: a las 24 h exactas ya no admite. Un
   * `creadoEn` en el futuro —reloj del motor adelantado respecto al de la
   * aplicacion— se trata como recien creada, no como expirada.
   */
  admiteAnotacionesEn(ahora: Date): boolean {
    return (
      ahora.getTime() - this.creadoEn.getTime() <
      FichaClinica.VENTANA_DE_EDICION_MS
    );
  }

  /** 24 horas: el periodo en que una ficha admite anotaciones de odontograma. */
  static readonly VENTANA_DE_EDICION_MS = 24 * 60 * 60 * 1000;

  esDelPaciente(pacienteId: string): boolean {
    return this.pacienteId === pacienteId;
  }
}
