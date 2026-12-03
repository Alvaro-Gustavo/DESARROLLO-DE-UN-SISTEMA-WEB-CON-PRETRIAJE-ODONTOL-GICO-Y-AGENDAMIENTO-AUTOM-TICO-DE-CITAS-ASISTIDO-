import { PaginaDe } from '../../../../shared/domain/pagina';
import { Cita, DatosNuevaCita } from '../entities/cita.entity';
import type { CitaHistorica } from '../riesgo-inasistencia';
import { EstadoCita } from '../value-objects/estado-cita.vo';

/**
 * Puerto de persistencia de Citas. El dominio declara QUE necesita;
 * infraestructura decide COMO.
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest:
 * asi el dominio sigue sin importar el framework.
 */
export const CITA_REPOSITORY = Symbol('CITA_REPOSITORY');

/**
 * Criterios del listado de la agenda.
 *
 * Todos los filtros son opcionales y combinables. `desde`/`hasta` acotan por
 * solapamiento con la ventana, no por igualdad: una cita que empieza antes de
 * `desde` pero termina dentro tiene que aparecer, porque ocupa parte de la
 * ventana consultada. Filtrar solo por `fechaHoraInicio >= desde` haria
 * desaparecer de la agenda del dia las citas que vienen del dia anterior.
 *
 * La paginacion es obligatoria —no opcional con un valor por defecto— para que
 * no exista la posibilidad de llamar a `listar` sin acotar: la agenda de una
 * clinica crece sin techo.
 */
export interface CriteriosListadoCitas {
  readonly doctorId?: string;
  readonly pacienteId?: string;
  readonly estado?: EstadoCita;
  readonly desde?: Date;
  readonly hasta?: Date;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface CitaRepositoryPort {
  /**
   * Agenda la cita y devuelve la entidad ya identificada.
   *
   * Lanza SolapamientoCitasError si el doctor ya tiene una cita cruzada — es la
   * traduccion del SQLSTATE 23P01 que emite
   * `excl_citas_doctor_sin_solapamiento`— y
   * ReferenciaDeCitaNoEncontradaError si alguna de las cuatro claves foraneas
   * no existe (23503 / P2003).
   *
   * El caso de uso NO comprueba el solapamiento por adelantado. Entre ese
   * SELECT y el INSERT cabe otra peticion, asi que la unica garantia sin
   * ventana de carrera es el propio EXCLUDE: el motor evalua el cruce dentro de
   * la escritura.
   */
  crear(datos: DatosNuevaCita): Promise<Cita>;

  buscarPorId(id: string): Promise<Cita | null>;

  listar(criterios: CriteriosListadoCitas): Promise<PaginaDe<Cita>>;

  /**
   * Historial de asistencia de un paciente, para la prediccion de inasistencia.
   *
   * METODO PROPIO Y NO `listar`, por tres motivos concretos:
   *
   *   1. Devuelve solo los tres campos que el modelo necesita —estado, inicio y
   *      fecha de creacion—, no entidades completas. Nada de doctor, tratamiento
   *      ni identificadores ajenos: el calculo de riesgo no los usa y cargarlos
   *      seria exponer de mas para nada.
   *   2. `listar` esta paginado con techo de 100 (ASVS V13.2.2) y el modelo
   *      quiere la serie completa hasta un limite propio. Encadenar paginas
   *      desde el caso de uso mezclaria dos conceptos distintos.
   *   3. Ordena por fecha descendente, que es lo que el factor de recencia pide.
   *
   * `limite` acota la lectura: un paciente de diez años de antiguedad no
   * mejora la prediccion trayendo sus 400 citas.
   */
  historialDeAsistencia(
    pacienteId: string,
    limite: number,
  ): Promise<readonly CitaHistorica[]>;

  /**
   * Persiste UNICAMENTE el estado.
   *
   * La firma recibe la entidad entera por comodidad del llamante, pero el
   * adaptador escribe solo `estado`. Nunca el rango ni las claves foraneas: si
   * volcara la entidad completa, una instancia leida hace rato reescribiria la
   * franja con valores obsoletos y podria reabrir un solapamiento que el
   * EXCLUDE ya habia impedido.
   *
   * Lanza CitaNoEncontradaError si la fila ya no existe.
   */
  actualizarEstado(cita: Cita): Promise<Cita>;

  /**
   * Expira de golpe todas las reservas cuyo plazo venció (RN-05).
   *
   * Devuelve cuantas filas pasaron de RESERVADA a EXPIRADA.
   *
   * NO CARGA LAS ENTIDADES PARA CAMBIARLAS UNA A UNA, a diferencia de
   * `actualizarEstado`, y la diferencia tiene tres causas:
   *
   *   1. ES ATOMICO. Una sola sentencia con el filtro `estado = 'RESERVADA'`
   *      dentro: entre leer y escribir no cabe que recepcion confirme el pago de
   *      una de esas reservas. Con lectura previa sí cabría, y el barrido
   *      expiraría una cita que acababa de pagarse.
   *   2. ES IDEMPOTENTE. Dos barridos solapados —o dos instancias del backend
   *      ejecutando su cron a la vez— no se estorban: el segundo no encuentra
   *      filas porque el primero ya las movió. Esa propiedad es la que permite
   *      programarlo en proceso sin coordinación externa.
   *   3. ES O(1) EN CONSULTAS. Cargar N entidades para validar N transiciones que
   *      ya se sabe que son válidas —RESERVADA -> EXPIRADA lo es siempre, lo
   *      declara `estado-cita.vo`— seria pagar N viajes por una comprobación
   *      constante.
   *
   * El precio de esta decisión es explícito: el barrido NO pasa por
   * `Cita.cambiarEstado`, asi que la maquina de estados no lo vigila. Lo que lo
   * sustituye es el filtro de la propia sentencia, que no puede tocar una fila en
   * otro estado, y una prueba E2E que lo comprueba contra filas reales en los
   * siete estados restantes.
   *
   * @param ahora instante contra el que se compara `reservaExpiraEn`. Entra como
   *   parámetro —no lo lee el adaptador de `now()`— para que el barrido sea
   *   verificable con un reloj controlado.
   */
  expirarReservasVencidas(ahora: Date): Promise<number>;
}

/*
 * AUSENCIA DE BORRADO, deliberada.
 *
 * `citas` es referenciada por `fichas_clinicas` y `transacciones_financieras`,
 * ambas con ON DELETE RESTRICT. Borrar una cita destruiria el vinculo entre un
 * acto clinico y su cobro, que es justo la trazabilidad que el sistema existe
 * para sostener —y en el caso del ledger, la fila ni siquiera puede eliminarse,
 * porque un trigger lo impide.
 *
 * La baja de una cita es un cambio de ESTADO: CANCELADA. Ademas de conservar el
 * historico, es lo que el EXCLUDE parcial reconoce para liberar la franja.
 */
