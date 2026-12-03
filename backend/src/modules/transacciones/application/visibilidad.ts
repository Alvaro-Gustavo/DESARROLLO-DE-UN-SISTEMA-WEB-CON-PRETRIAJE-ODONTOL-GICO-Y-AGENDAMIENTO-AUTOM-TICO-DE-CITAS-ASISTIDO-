import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien puede leer y escribir en el ledger financiero, y por que este conjunto.
 *
 * NO REUTILIZA `esPersonal()` ni `tieneAccesoComercial()` de Presupuestos,
 * siguiendo la regla que dejo fijada el bug del modulo de Doctores: cada modulo
 * justifica su propio conjunto. Hasta ahora la regla siempre habia producido el
 * mismo trio; ESTE MODULO ES EL PRIMERO EN EL QUE SALE DISTINTO, y esa es la
 * prueba de que la regla servia para algo.
 *
 * ODONTOLOGO QUEDA FUERA, que es la diferencia con Presupuestos.
 *
 * Un presupuesto es una OFERTA: dice que se propuso y a que precio, y el
 * odontologo que lo emitio necesita verla. El ledger es otra cosa: es el
 * historial de pagos del paciente —quien debe, quien no ha pagado, quien pidio
 * una devolucion—. Eso no le hace falta a quien trata, y sabiendolo puede
 * condicionar la atencion. Separar las dos cosas no es un tramite administrativo:
 * es lo que evita que el estado de cuenta de alguien llegue al sillon.
 */
export const ROLES_CON_ACCESO_FINANCIERO: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
];

export const tieneAccesoFinanciero = (solicitante: Solicitante): boolean =>
  ROLES_CON_ACCESO_FINANCIERO.includes(solicitante.rol);

/**
 * Quien registra cobros, pagos y devoluciones.
 *
 * El mismo conjunto que lee. Es coherente con como ocurre: quien cobra en
 * mostrador es quien anota el cobro.
 *
 * ODONTOLOGO tambien queda fuera aqui, y ademas por un segundo motivo —
 * separacion de funciones—. Quien fija el precio del tratamiento no deberia ser
 * quien declara que el dinero entro; es el mismo control que ya aplica
 * Presupuestos al excluir al emisor de registrar la respuesta del paciente.
 */
export const puedeRegistrarMovimiento = (solicitante: Solicitante): boolean =>
  ROLES_CON_ACCESO_FINANCIERO.includes(solicitante.rol);

/**
 * Quien emite un AJUSTE. SOLO SUPERADMIN, y es el permiso mas estrecho del
 * sistema entero.
 *
 * Un AJUSTE es la unica operacion que rectifica el ledger. Todo lo demas anade
 * hechos; esto reescribe el significado de un hecho anterior, y es exactamente
 * la operacion que usaria quien quisiera tapar un descuadre propio. Que la
 * emita el mismo rol que cobra vaciaria de contenido la inmutabilidad: si
 * recepcion puede cobrar y despues ajustar a voluntad, el ledger deja de ser un
 * control y pasa a ser un registro de intenciones.
 *
 * SE DEJA ANOTADO QUE ESTO PUEDE SER DEMASIADO ESTRECHO en la practica: los
 * errores de tecleo los comete quien teclea, y obligar a un administrador para
 * cada dedazo es friccion real. La alternativa razonable —recepcion propone, un
 * administrador aprueba— exige un flujo de aprobacion que este modulo no tiene.
 * Mientras no exista, el permiso estrecho es el que se puede defender.
 */
export const puedeAjustar = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.SUPERADMIN;

/*
 * NOTA DE ALCANCE — el paciente no consulta su propio estado de cuenta.
 *
 * Es la misma limitacion que arrastran Citas, Fichas Clinicas y Presupuestos, y
 * tiene la misma causa tecnica: el token trae `usuarioId` y la tabla referencia
 * `paciente_id`, asi que resolverlo exige acoplar con el repositorio de
 * Pacientes.
 *
 * Aqui la ausencia tiene un matiz propio. Que un paciente no pueda ver lo que se
 * le ha cobrado es mas dificil de defender que en los otros modulos: es su
 * dinero, y el extracto es el documento que le permite discutir un cargo. En
 * Fichas Clinicas la restriccion al menos seguia el COMMENT auditado de la
 * tabla; aqui no hay nada equivalente que la respalde, solo la deuda tecnica
 * compartida.
 *
 * Es trabajo pendiente, no una decision cerrada a favor de negarlo.
 */
