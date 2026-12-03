import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  DatosNuevoRecepcionista,
  Recepcionista,
} from '../entities/recepcionista.entity';

/**
 * Puerto de persistencia de Recepcionistas. El dominio declara QUE necesita;
 * infraestructura decide COMO (Prisma, en memoria para tests, otro ORM manana).
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest:
 * asi el dominio sigue sin importar el framework. El modulo lo ata con
 * { provide: RECEPCIONISTA_REPOSITORY, useClass: PrismaRecepcionistaRepository }.
 */
export const RECEPCIONISTA_REPOSITORY = Symbol('RECEPCIONISTA_REPOSITORY');

/**
 * Criterios del listado.
 *
 * Sin `texto`, a diferencia de Pacientes y Doctores: no hay ningun campo por el
 * que buscar. El modelo no guarda nombre —vive en el Usuario— ni ningun dato
 * descriptivo. Anadir un filtro de texto aqui obligaria a cruzar con `usuarios`,
 * y esa consulta pertenece a una proyeccion de lectura, no a este puerto.
 *
 * La paginacion es obligatoria —no opcional con un valor por defecto— para que
 * no exista la posibilidad de llamar a `listar` sin acotar.
 */
export interface CriteriosListadoRecepcionistas {
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface RecepcionistaRepositoryPort {
  /**
   * Da de alta el perfil y devuelve la entidad ya identificada, con el id y la
   * marca de creacion que asigna la base.
   *
   * Lanza RecepcionistaYaExisteError si esa cuenta ya tiene perfil: la
   * traduccion del P2002 de Prisma la hace el adaptador, para que el caso de
   * uso nunca vea un error del ORM.
   */
  crear(datos: DatosNuevoRecepcionista): Promise<Recepcionista>;

  buscarPorId(id: string): Promise<Recepcionista | null>;

  /**
   * Perfil asociado a una cuenta. Es la consulta que resuelve "mi perfil" para
   * un usuario con rol RECEPCIONISTA, que llega identificado por su usuarioId
   * del token y no conoce el id de su propio perfil.
   */
  buscarPorUsuarioId(usuarioId: string): Promise<Recepcionista | null>;

  listar(
    criterios: CriteriosListadoRecepcionistas,
  ): Promise<PaginaDe<Recepcionista>>;

  /**
   * Revoca el perfil, borrando la fila.
   *
   * Lanza RecepcionistaNoEncontradoError si ya no existe.
   */
  eliminar(id: string): Promise<void>;
}

/*
 * DOS AUSENCIAS Y UNA PRESENCIA, todas deliberadas y verificadas contra el
 * esquema.
 *
 * 1. NO hay `actualizar`. El modelo tiene tres columnas: `id` y `creado_en` las
 *    asigna el motor, y `usuario_id` es la identidad del perfil —reasignarlo a
 *    otra cuenta no es una rectificacion, es crear otro perfil—. No queda ni un
 *    campo modificable, asi que un metodo de actualizacion recibiria siempre un
 *    objeto vacio. Es codigo muerto, no simetria.
 *
 * 2. SI hay `eliminar`, a diferencia de Pacientes y Doctores. La prohibicion en
 *    aquellos modulos tenia dos fundamentos concretos: integridad referencial
 *    —sus tablas son referenciadas por citas, fichas_clinicas y presupuestos— y
 *    valor probatorio, porque borrar al profesional que firmo una ficha destruye
 *    la cadena de responsabilidad.
 *
 *    Aqui NINGUNO de los dos aplica. Se verifico sobre schema.prisma que la
 *    unica referencia a `recepcionistas` es la relacion inversa de `Usuario`:
 *    ninguna tabla clinica apunta a ella. Y el perfil no documenta ningun acto
 *    medico: solo registra que una cuenta ejerce en recepcion. Revocarlo es la
 *    operacion natural cuando el perfil se asigno por error o la persona cambia
 *    de puesto.
 *
 *    CONDICION DE REVISION: si algun dia una tabla —turnos, cajas, arqueos—
 *    referencia `recepcionista_id`, este metodo debe desaparecer y la baja pasa
 *    a ser un cambio de estado, como en los otros modulos.
 *
 * 3. Borrar el perfil NO desactiva la cuenta. Son cosas distintas: `usuarios.rol`
 *    y `usuarios.activo` siguen donde estaban, y gestionarlos es competencia del
 *    modulo de identidad. Quien quiera impedir el acceso de esa persona tiene que
 *    desactivar su Usuario, no borrar esta fila.
 */
