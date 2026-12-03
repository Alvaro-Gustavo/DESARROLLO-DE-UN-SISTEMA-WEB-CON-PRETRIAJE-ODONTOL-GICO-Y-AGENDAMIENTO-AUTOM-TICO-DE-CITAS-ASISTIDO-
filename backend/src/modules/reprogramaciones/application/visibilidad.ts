import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien puede SOLICITAR una reprogramacion (RN-12).
 *
 * SOLO EL PACIENTE, y la lista corta es la regla, no una simplificacion de esta
 * fase. RN-12 dice literalmente «el paciente solicita desde el portal; recepcion
 * coordina con el odontologo y la aplica»: son dos actos distintos y este endpoint
 * es el primero.
 *
 * POR QUE RECEPCION NO ESTA AQUI, aunque en casi todo lo demas pueda actuar en
 * nombre del paciente. Si recepcion pudiera crear la solicitud, la fila dejaria de
 * significar lo que la tabla dice que significa —«el paciente pidio esto»— y
 * pasaria a significar «alguien anoto que alguien pidio algo». Eso vacia la
 * trazabilidad que RN-12 exige: el dia que se discuta quien movio una cita, una
 * fila firmada por recepcion no distingue la peticion del paciente de la
 * iniciativa del consultorio, que es RN-11 y tiene otras consecuencias
 * (reembolso total automatico y prioridad).
 *
 * Y no le hace falta: recepcion ya tiene la via directa. Puede cancelar y agendar,
 * o —cuando exista— resolver el tramite. Un atajo para «solicitar en nombre de»
 * seria comodo y destruiria el unico dato que la tabla aporta.
 *
 * POR QUE TAMPOCO SUPERADMIN. Es la segunda vez que este sistema deja a SUPERADMIN
 * fuera de una escritura, y por el mismo motivo que en el portal: no es una
 * cuestion de confianza sino de autoria. SUPERADMIN es una cuenta de
 * administracion, no una persona con citas; una solicitud firmada por ella
 * tampoco seria la del paciente. Si algun dia hiciera falta que el personal
 * registrara una peticion recibida por telefono, lo correcto es un caso de uso
 * propio que lo diga en su nombre —«registrar solicitud recibida»— y que deje
 * constancia de que la transcribio alguien, no reutilizar este.
 *
 * EL ODONTOLOGO tampoco: es quien tiene que estar de acuerdo con el cambio, no
 * quien lo pide.
 */
export const ROLES_QUE_SOLICITAN_REPROGRAMACION: readonly RolUsuario[] = [
  RolUsuario.PACIENTE,
] as const;

/**
 * Primera capa de autorizacion (ASVS V4.1.3): el rol.
 *
 * LA SEGUNDA CAPA NO ESTA AQUI Y NO PUEDE ESTARLO. Que la cita sea del
 * solicitante se decide en el caso de uso, porque exige resolver su ficha de
 * paciente y leer la cita — dos consultas. Este predicado solo contesta si el rol
 * tiene algo que hacer en este endpoint.
 *
 * Las dos capas son obligatorias: el `RolesGuard` corta por rol antes de llegar al
 * caso de uso, y el caso de uso corta por recurso. Ninguna sustituye a la otra —un
 * paciente con rol correcto pidiendo la cita de otro pasa la primera y tiene que
 * caer en la segunda.
 */
export const puedeSolicitarReprogramacion = (rol: RolUsuario): boolean =>
  ROLES_QUE_SOLICITAN_REPROGRAMACION.includes(rol);

/**
 * Quien puede VER la bandeja y RESOLVER un tramite (RN-12).
 *
 * LA OTRA MITAD DE RN-12: «recepcion coordina con el odontologo y la aplica». El
 * conjunto es el complementario del de arriba, y la simetria no es casual — es la
 * regla partida en sus dos actos.
 *
 * SUPERADMIN SI ESTA AQUI, al contrario que en la solicitud, y la asimetria tiene
 * una causa precisa. Alli lo que se registraba era una AUTORIA: la fila dice «el
 * paciente pidio esto», y una firmada por una cuenta de administracion no seria la
 * del paciente. Aqui lo que se registra es una EJECUCION, y que la ejecute
 * SUPERADMIN es correcto: es la cuenta que tiene que poder desatascar la clinica
 * un sabado si la recepcionista esta de baja. `resuelto_por` deja constancia de
 * quien fue, que es lo que la trazabilidad pide.
 *
 * EL ODONTOLOGO NO, y es la decision discutible de este predicado. Es quien tiene
 * que estar de acuerdo con el cambio —RN-12 dice «recepcion coordina CON el
 * odontologo»— pero coordinar no es ejecutar: si el odontologo pudiera aprobar
 * desde su pantalla, podria moverse una cita a una franja que recepcion ya
 * prometio a otro paciente por telefono, y el mostrador se enteraria despues. La
 * agenda tiene un solo punto de escritura a proposito.
 *
 * EL PACIENTE TAMPOCO, obviamente: aprobar su propia solicitud convertiria el
 * tramite en un formulario de autoservicio y el limite de dos de RN-13 en lo unico
 * que lo contuviera.
 */
export const ROLES_QUE_RESUELVEN_REPROGRAMACION: readonly RolUsuario[] = [
  RolUsuario.RECEPCIONISTA,
  RolUsuario.SUPERADMIN,
] as const;

export const puedeResolverReprogramacion = (rol: RolUsuario): boolean =>
  ROLES_QUE_RESUELVEN_REPROGRAMACION.includes(rol);

/**
 * Los dos conjuntos son DISJUNTOS, y una prueba lo vigila.
 *
 * No es simetria por gusto: si un rol pudiera solicitar y resolver, podria
 * reprogramarse a si mismo sin que nadie coordinara nada, y los dos actos que
 * RN-12 separa volverian a ser uno. La interseccion vacia es la forma comprobable
 * de decir «solicita uno, ejecuta otro» — el mismo criterio que
 * `chk_segregacion_autoriza_ejecuta` impone en el motor para los reembolsos de
 * RN-10.
 */
export const LOS_DOS_ACTOS_SON_DISJUNTOS: boolean =
  !ROLES_QUE_SOLICITAN_REPROGRAMACION.some((rol) =>
    ROLES_QUE_RESUELVEN_REPROGRAMACION.includes(rol),
  );
