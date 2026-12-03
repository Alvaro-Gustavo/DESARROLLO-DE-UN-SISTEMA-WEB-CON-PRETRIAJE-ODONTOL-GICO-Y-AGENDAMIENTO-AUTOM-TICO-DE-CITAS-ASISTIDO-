import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  DatosNuevaFichaClinica,
  FichaClinica,
} from '../entities/ficha-clinica.entity';
import {
  DatosNuevaPieza,
  OdontogramaPieza,
  PiezaVigente,
} from '../entities/odontograma-pieza.entity';

/**
 * Puerto de persistencia del historial clinico. El dominio declara QUE necesita;
 * infraestructura decide COMO.
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest: asi
 * el dominio sigue sin importar el framework.
 */
export const FICHA_CLINICA_REPOSITORY = Symbol('FICHA_CLINICA_REPOSITORY');

/**
 * Criterios del historial clinico de un paciente.
 *
 * `pacienteId` es OBLIGATORIO, a diferencia de los filtros de la agenda de
 * Citas, que eran todos opcionales. No hay ningun caso de uso legitimo que
 * consista en listar fichas clinicas de toda la clinica sin acotar por paciente:
 * seria un volcado del historial medico completo, y la forma mas rapida de que
 * un fallo de autorizacion se convierta en una fuga masiva. La firma del puerto
 * hace que esa consulta ni siquiera sea expresable.
 *
 * `doctorId` acota ADEMAS por autor. Lo rellena el caso de uso segun quien
 * pregunta, no el cliente.
 */
export interface CriteriosHistorialClinico {
  readonly pacienteId: string;
  /** Si viene, solo fichas firmadas por este doctor. */
  readonly doctorId?: string;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Anotacion a escribir junto a una ficha que todavia no existe.
 *
 * Es `DatosNuevaPieza` SIN `fichaClinicaId`, y esa ausencia es el motivo de que
 * el tipo exista: cuando se confirma una documentacion, el identificador de la
 * ficha aun no se ha generado —lo pone `gen_random_uuid()` en el mismo INSERT—,
 * asi que no hay nada que poner en ese campo. Lo rellena el adaptador dentro de
 * la transaccion.
 */
export type DatosPiezaDeFichaNueva = Omit<DatosNuevaPieza, 'fichaClinicaId'>;

/** Una ficha recien escrita junto a las anotaciones que se guardaron con ella. */
export interface FichaConPiezas {
  readonly ficha: FichaClinica;
  readonly piezas: readonly OdontogramaPieza[];
}

export interface FichaClinicaRepositoryPort {
  /**
   * Registra la ficha y devuelve la entidad ya identificada.
   *
   * Recibe y devuelve el diagnostico y las notas EN CLARO. El cifrado
   * AES-256-GCM ocurre dentro del adaptador, que es quien conoce el formato de
   * almacenamiento; ni el caso de uso ni la entidad ven nunca el sobre cifrado.
   *
   * Lanza ReferenciaClinicaNoEncontradaError si el paciente, el doctor o la cita
   * no existen (23503 / P2003).
   */
  crear(datos: DatosNuevaFichaClinica): Promise<FichaClinica>;

  /**
   * Registra una ficha Y sus anotaciones de odontograma EN UNA SOLA
   * TRANSACCION.
   *
   * POR QUE NO BASTA CON ENCADENAR `crear` + N `agregarPieza`, que es lo que
   * parece equivalente: entre ambas llamadas cabe un fallo. Si la ficha se
   * escribe y las piezas no, queda una ficha sin los hallazgos que la
   * justifican, y en un ledger append-only esa fila huerfana no se puede
   * completar —no admite UPDATE— ni retirar —no admite DELETE—. El historial
   * clinico se quedaria con un acto medico incompleto y permanente.
   *
   * Por eso la atomicidad es parte del CONTRATO y no un detalle del adaptador:
   * un adaptador que la resolviera en dos escrituras estaria incumpliendo esto,
   * no optimizando.
   *
   * `piezas` puede venir vacia: una consulta sin hallazgos por pieza —una
   * revision sin novedades, un control postoperatorio— es un acto clinico
   * legitimo. Lo que no puede faltar es el contenido de la ficha, y de eso
   * responde FichaClinica.exigirContenido antes de llegar aqui.
   *
   * Lanza los mismos errores que sus dos partes por separado.
   */
  crearConPiezas(
    datos: DatosNuevaFichaClinica,
    piezas: readonly DatosPiezaDeFichaNueva[],
  ): Promise<FichaConPiezas>;

  buscarPorId(id: string): Promise<FichaClinica | null>;

  /**
   * Una pagina del historial, CADA FICHA CON SUS PROPIAS ANOTACIONES.
   *
   * Las piezas viajan con la ficha a la que pertenecen —la clave foranea
   * `ficha_clinica_id`, NOT NULL— y no con el paciente: es lo que permite pintar
   * el odontograma de cada consulta tal como quedo ese dia, en vez del acumulado.
   * Se traen en la MISMA consulta que la pagina (un `include`), no en una por
   * ficha.
   */
  listarHistorial(
    criterios: CriteriosHistorialClinico,
  ): Promise<PaginaDe<FichaConPiezas>>;

  /**
   * Anade una anotacion al odontograma.
   *
   * Lanza NumeroPiezaFdiInvalidoError si el CHECK `chk_numero_pieza_fdi`
   * rechaza el numero (23514) y ReferenciaClinicaNoEncontradaError si la ficha
   * no existe.
   */
  agregarPieza(datos: DatosNuevaPieza): Promise<OdontogramaPieza>;

  /**
   * Odontograma VIGENTE del paciente: la ultima anotacion de cada pieza,
   * considerando todas sus fichas.
   *
   * Devuelve como mucho 32 filas —una por pieza permanente—, asi que no se
   * pagina: el resultado esta acotado por la anatomia, no por el volumen de
   * datos. Es la unica lectura del sistema que puede permitirselo.
   */
  odontogramaVigente(pacienteId: string): Promise<readonly PiezaVigente[]>;
}

/*
 * AUSENCIA DE ACTUALIZACION Y DE BORRADO, deliberada.
 *
 * No hay `actualizar` ni `eliminar` en este puerto porque no existe forma
 * legitima de invocarlos: ambas tablas son un ledger clinico append-only,
 * sostenido por los triggers trg_bloquear_mutacion_fichas y
 * trg_bloquear_mutacion_odontograma. Declarar los metodos y dejar que el motor
 * los rechazara seria ofrecer una operacion que siempre falla.
 *
 * Contrasta con Recepcionistas, donde el DELETE si se admitio tras verificar
 * sobre schema.prisma que ninguna tabla clinica referenciaba esa fila. Aqui la
 * verificacion da el resultado contrario: `fichas_clinicas` es referenciada por
 * `odontograma_piezas`, y ambas son el registro probatorio del acto medico.
 */
