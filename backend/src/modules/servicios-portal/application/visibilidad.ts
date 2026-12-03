import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien administra el contenido del portal, y por que.
 *
 * NO REUTILIZA `esPersonal()` ni el conjunto de otro modulo, siguiendo la regla
 * que dejo fijada el bug de Doctores y que el cierre de la fase 4 volvio a
 * confirmar por las malas: la FAQ con LLM compartia predicado con el catalogo, y
 * abrir el catalogo al paciente la abrio tambien. Cada modulo justifica su propio
 * conjunto, aunque el resultado coincida con otro.
 */

/**
 * ESCRITURA — SUPERADMIN y RECEPCIONISTA.
 *
 *   - RECEPCIONISTA es el rol para el que esto existe. Mantener el texto de la
 *     vitrina es trabajo de mostrador: lo mismo que atender el telefono y
 *     explicar que se ofrece, escrito una vez.
 *   - SUPERADMIN administra, como en todo lo demas.
 *
 * EL ODONTOLOGO QUEDA FUERA, y es la decision que mas merece explicacion, porque
 * es quien sabe de ortodoncia. Dos razones:
 *
 *   1. Esto NO es informacion clinica, es material de captacion. El texto de la
 *      vitrina decide como se presenta la clinica entera, no como se trata a un
 *      paciente. Es una decision de la organizacion, con una sola voz.
 *   2. Hay TRES odontologos. Darles escritura sobre una vitrina compartida —sin
 *      ninguna nocion de «mi» servicio, porque la tabla no tiene `doctorId`—
 *      produciria ediciones cruzadas sin dueno ni arbitro. Es justo lo contrario
 *      del catalogo de `tipos_tratamiento`, donde cada uno gestiona lo suyo y el
 *      aislamiento esta impuesto por `doctorId`.
 *
 * Si algun dia el odontologo tuviera que redactar su especialidad, lo coherente
 * seria un campo `redactadoPor` y una revision de recepcion, no abrir el rol.
 */
export const ROLES_QUE_GESTIONAN_EL_PORTAL: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
];

export const puedeGestionarElPortal = (solicitante: Solicitante): boolean =>
  ROLES_QUE_GESTIONAN_EL_PORTAL.includes(solicitante.rol);

/*
 * LECTURA — NO HAY PREDICADO, Y LA AUSENCIA ES LA DECISION.
 *
 * `GET /servicios-portal` es el PRIMER endpoint @Publico del sistema que no
 * pertenece a autenticacion, y rompe deliberadamente la nota del decorador
 * `@Publico`, que decia: «solo deberian llevarlo los endpoints de
 * autenticacion».
 *
 * POR QUE SE ROMPE: la pagina `/inicio` es la portada de la clinica. La ve quien
 * llega desde un buscador, sin cuenta y sin intencion de crearse una. Exigir
 * sesion para leer la vitrina obligaria a registrarse para saber si la clinica
 * hace endodoncias — y el contenido es, por definicion, lo que la clinica
 * quiere que se vea.
 *
 * POR QUE ES SEGURO, y no solo conveniente:
 *
 *   - La tabla NO TIENE NI UNA CLAVE FORANEA. No hay forma de que una respuesta
 *     de aqui revele nada de un paciente, un doctor, una cita o un importe: no
 *     hay nada que unir.
 *   - Solo devuelve `activo = true`. Lo despublicado no sale, asi que recepcion
 *     puede redactar un servicio sin publicarlo.
 *   - Es de SOLO LECTURA. Las cuatro operaciones de escritura y la subida de
 *     imagenes siguen exigiendo rol, token y CSRF.
 *
 * Lo que se pierde al abrirlo es la capacidad de medir quien consulta la
 * vitrina, y no se necesita.
 */
