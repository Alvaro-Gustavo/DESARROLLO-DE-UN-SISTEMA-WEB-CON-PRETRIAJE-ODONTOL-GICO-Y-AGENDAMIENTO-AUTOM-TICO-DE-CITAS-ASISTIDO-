import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien puede ver y operar presupuestos, y por que este conjunto.
 *
 * NO REUTILIZA `esPersonal()` del nucleo compartido, siguiendo la regla que dejo
 * fijada el bug del modulo de Doctores: cada modulo justifica su propio conjunto
 * en vez de heredar el de otro. Que el conjunto resultante COINCIDA con el de
 * `esPersonal()` no invalida la regla; lo que la regla exige es razonarlo, no
 * que salga distinto.
 *
 * Aqui el conjunto amplio es el correcto, y es lo contrario del caso de Fichas
 * Clinicas, donde RECEPCIONISTA quedaba fuera:
 *
 *   - RECEPCIONISTA es quien mas lo necesita. Cobra, hace seguimiento de las
 *     ofertas pendientes y registra la respuesta del paciente. Un presupuesto es
 *     un documento COMERCIAL; el diagnostico que lo motivo no viaja en el.
 *   - ODONTOLOGO emite y consulta lo que ofrecio.
 *   - SUPERADMIN administra.
 *
 * Lo que un presupuesto revela es que se ofrecio tal tratamiento a tal precio,
 * no que se diagnostico. Por eso el criterio de acceso puede ser mas laxo que el
 * del historial clinico sin contradecirlo.
 *
 * PACIENTE queda fuera: ver la nota de alcance al pie.
 */
export const ROLES_CON_ACCESO_COMERCIAL: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
  RolUsuario.ODONTOLOGO,
];

export const tieneAccesoComercial = (solicitante: Solicitante): boolean =>
  ROLES_CON_ACCESO_COMERCIAL.includes(solicitante.rol);

/**
 * Solo un odontologo emite presupuestos.
 *
 * SUPERADMIN queda fuera a proposito, igual que en Fichas Clinicas: emitir un
 * presupuesto es decidir que tratamiento necesita un paciente y cuanto va a
 * costar, y eso es un juicio clinico. Un administrador que pudiera hacerlo
 * generaria ofertas sin responsable profesional detras.
 */
export const puedeEmitir = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.ODONTOLOGO;

/**
 * Quien registra la respuesta del paciente (ACEPTADO / RECHAZADO).
 *
 * Recepcion y administracion, NO el odontologo que lo emitio. La separacion es
 * deliberada y es un control interno clasico: quien fija el precio no deberia
 * ser tambien quien declara que el cliente lo acepto. Ademas refleja como ocurre
 * de verdad — la conversacion de aceptar un presupuesto pasa en mostrador, no en
 * el sillon.
 *
 * El PACIENTE, que es quien realmente decide, no tiene acceso a esta API; su
 * decision la registra el personal. Queda anotado al pie.
 */
export const ROLES_QUE_REGISTRAN_RESPUESTA: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
];

export const puedeRegistrarRespuesta = (solicitante: Solicitante): boolean =>
  ROLES_QUE_REGISTRAN_RESPUESTA.includes(solicitante.rol);

/*
 * NOTA DE ALCANCE — el paciente no ve sus presupuestos por esta API.
 *
 * Es la misma limitacion que arrastran Citas y Fichas Clinicas, y tiene la misma
 * causa tecnica: el token trae `usuarioId` y las tablas referencian
 * `paciente_id`, asi que resolverlo exige acoplar con el repositorio de
 * Pacientes.
 *
 * Aqui la ausencia se nota mas que en los otros modulos, y conviene decirlo sin
 * rodeos: el paciente es la contraparte de la oferta. Que no pueda consultar por
 * si mismo el presupuesto que le hicieron —ni aceptarlo— obliga a que todo pase
 * por mostrador y deja el consentimiento registrado por un tercero. Es
 * defendible en una clinica pequena; no lo es como diseno definitivo.
 *
 * Es trabajo pendiente, no una decision cerrada a favor de negarlo.
 */
