import { PaginaDe } from '../../../../shared/domain/pagina';
import { DatosNuevoDoctor, Doctor } from '../entities/doctor.entity';

/**
 * Puerto de persistencia de Doctores. El dominio declara QUE necesita;
 * infraestructura decide COMO (Prisma, en memoria para tests, otro ORM manana).
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest:
 * asi el dominio sigue sin importar el framework. El modulo lo ata con
 * { provide: DOCTOR_REPOSITORY, useClass: PrismaDoctorRepository }.
 */
export const DOCTOR_REPOSITORY = Symbol('DOCTOR_REPOSITORY');

/**
 * Criterios del listado.
 *
 * `texto` es una busqueda parcial sobre la especialidad y el numero de
 * colegiatura; el puerto no dice si se resuelve con ILIKE, con un indice
 * trigram o con full-text, porque eso es decision de infraestructura.
 *
 * La paginacion es obligatoria —no opcional con un valor por defecto— para que
 * no exista la posibilidad de llamar a `listar` sin acotar.
 */
export interface CriteriosListadoDoctores {
  readonly texto?: string;
  /** Filtra por especialidad exacta, ya normalizada por su value object. */
  readonly especialidad?: string;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface DoctorRepositoryPort {
  /**
   * Da de alta el perfil y devuelve la entidad ya identificada, con el id y la
   * marca de creacion que asigna la base.
   *
   * Lanza DoctorYaExisteError si esa cuenta ya tiene perfil, y
   * NumeroColegiaturaDuplicadoError si la matricula ya esta tomada. Son DOS
   * restricciones UNIQUE distintas y Prisma devuelve el mismo P2002 para ambas:
   * el adaptador debera mirar `error.meta.target` para distinguirlas. Colapsar
   * las dos en un solo error le diria a recepcion "esa cuenta ya tiene perfil"
   * cuando lo que ocurre es que tecleo la matricula de otro colega.
   */
  crear(datos: DatosNuevoDoctor): Promise<Doctor>;

  buscarPorId(id: string): Promise<Doctor | null>;

  /**
   * Perfil asociado a una cuenta. Es la consulta que resuelve "mi perfil" para
   * un usuario con rol ODONTOLOGO, que llega identificado por su usuarioId del
   * token y no conoce el id de su propio perfil.
   */
  buscarPorUsuarioId(usuarioId: string): Promise<Doctor | null>;

  /**
   * Perfil por numero de colegiatura.
   *
   * No lo tenia Pacientes: aqui existe porque la matricula es un identificador
   * de negocio UNIQUE, y recepcion busca al colega por ella antes que por un
   * UUID que nadie memoriza.
   */
  buscarPorNumeroColegiatura(numeroColegiatura: string): Promise<Doctor | null>;

  listar(criterios: CriteriosListadoDoctores): Promise<PaginaDe<Doctor>>;

  /**
   * Persiste los datos profesionales de un perfil existente.
   *
   * Solo escribe los campos rectificables —especialidad y numero de
   * colegiatura—. Nunca usuario_id ni creado_en: si el adaptador volcara la
   * entidad entera, una instancia leida hace rato podria reescribir el vinculo
   * con la cuenta con un valor obsoleto.
   *
   * Lanza DoctorNoEncontradoError si la fila ya no existe, y
   * NumeroColegiaturaDuplicadoError si la matricula nueva choca con otra.
   */
  actualizar(doctor: Doctor): Promise<Doctor>;

  /**
   * Escribe SOLO el nombre publico y la descripcion. Separado de `actualizar`
   * para que corregir la especialidad no pise un texto guardado a la vez, y al
   * reves. Mismo criterio que la portada de los tratamientos.
   */
  actualizarPerfilPublico(doctor: Doctor): Promise<Doctor>;

  /** Fija (o retira, con `null`) la foto. SOLO esa columna. */
  actualizarFoto(id: string, fotoUrl: string | null): Promise<Doctor>;
}

/*
 * NOTA SOBRE LA BAJA — ausencia deliberada, no olvido.
 *
 * El molde de Pacientes NO declara ninguna operacion de borrado, y esa ausencia
 * se hereda aqui reforzada por dos motivos:
 *
 *   1. Integridad referencial. `doctores` es referenciada por citas,
 *      fichas_clinicas, presupuestos y tipos_tratamiento. La FK hacia usuarios
 *      es onDelete: Restrict, y las que apuntan a doctores tendrian que serlo
 *      tambien: un DELETE dejaria huerfano el historial clinico que documenta
 *      quien atendio a cada paciente.
 *
 *   2. Valor probatorio. Una ficha clinica es un documento con efectos legales.
 *      Borrar al profesional que la firmo destruye la cadena de responsabilidad
 *      que el sistema existe para sostener.
 *
 * La baja de un odontologo que deja la clinica es un cambio de ESTADO, no una
 * eliminacion: se desactiva su Usuario (`usuarios.activo = false`, que ya
 * impide autenticarse) y el perfil permanece para que el historico siga
 * siendo legible. Ese flujo pertenece al modulo de identidad, no a este.
 *
 * Si en el futuro hiciera falta ocultar doctores inactivos del listado, la via
 * correcta es un filtro en CriteriosListadoDoctores sobre el estado de la
 * cuenta, nunca un DELETE.
 */
