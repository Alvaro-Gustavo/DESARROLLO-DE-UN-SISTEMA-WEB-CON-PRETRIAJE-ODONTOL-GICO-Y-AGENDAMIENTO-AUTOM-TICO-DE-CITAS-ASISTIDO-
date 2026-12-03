import { PaginaDe } from '../../../../shared/domain/pagina';
import { DatosNuevoPaciente, Paciente } from '../entities/paciente.entity';

/**
 * Puerto de persistencia de Pacientes. El dominio declara QUE necesita;
 * infraestructura decide COMO (Prisma, en memoria para tests, otro ORM manana).
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest:
 * asi el dominio sigue sin importar el framework. El modulo lo ata con
 * { provide: PACIENTE_REPOSITORY, useClass: PrismaPacienteRepository }.
 */
export const PACIENTE_REPOSITORY = Symbol('PACIENTE_REPOSITORY');

/**
 * Criterios del listado.
 *
 * `texto` es una busqueda parcial sobre el nombre; el puerto no dice si se
 * resuelve con ILIKE, con un indice trigram o con full-text, porque eso es
 * decision de infraestructura.
 *
 * La paginacion es obligatoria —no opcional con un valor por defecto— para que
 * no exista la posibilidad de llamar a `listar` sin acotar. Un listado sin
 * limite sobre la tabla de pacientes es una descarga completa de datos
 * personales por accidente.
 */
export interface CriteriosListadoPacientes {
  readonly texto?: string;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface PacienteRepositoryPort {
  /**
   * Da de alta la ficha y devuelve la entidad ya identificada, con el id y la
   * marca de creacion que asigna la base.
   *
   * Lanza PacienteYaRegistradoError si esa cuenta ya tiene ficha: la traduccion
   * del P2002 de Prisma la hace el adaptador, para que el caso de uso nunca vea
   * un error del ORM.
   */
  crear(datos: DatosNuevoPaciente): Promise<Paciente>;

  buscarPorId(id: string): Promise<Paciente | null>;

  /**
   * Ficha asociada a una cuenta. Es la consulta que resuelve "mis datos" para
   * un usuario con rol PACIENTE, que llega identificado por su usuarioId del
   * token y no conoce el id de su propia ficha.
   */
  buscarPorUsuarioId(usuarioId: string): Promise<Paciente | null>;

  listar(criterios: CriteriosListadoPacientes): Promise<PaginaDe<Paciente>>;

  /**
   * Persiste los datos personales de una ficha existente.
   *
   * Solo escribe los campos rectificables —nombre, fecha de nacimiento y
   * telefono—. Nunca usuario_id ni creado_en: si el adaptador volcara la
   * entidad entera, una instancia leida hace rato podria reescribir el vinculo
   * con la cuenta con un valor obsoleto.
   *
   * Lanza PacienteNoEncontradoError si la fila ya no existe.
   */
  actualizar(paciente: Paciente): Promise<Paciente>;
}
