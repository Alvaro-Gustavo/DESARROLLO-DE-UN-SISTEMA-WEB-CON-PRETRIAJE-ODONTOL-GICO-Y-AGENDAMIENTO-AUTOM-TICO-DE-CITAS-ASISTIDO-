import { SetMetadata } from '@nestjs/common';

export const ES_PUBLICO = 'es_publico';

/**
 * Marca un endpoint como accesible sin access token.
 *
 * El diseno es opt-OUT y no opt-in: JwtAuthGuard esta registrado como guard
 * global, asi que todo endpoint nace protegido y hay que eximirlo
 * explicitamente. Al reves —proteger endpoint por endpoint— el olvido de un
 * decorador deja una ruta abierta en silencio, que es exactamente el fallo que
 * no puede permitirse una historia clinica.
 *
 * Solo deberian llevarlo los endpoints de autenticacion: emitir el CSRF,
 * iniciar sesion y renovar. Cerrar sesion tambien, porque alguien con el access
 * token caducado tiene que poder cerrar la suya.
 *
 * LA EXCEPCION, anadida el 2026-10-06 y la unica que existe:
 * `GET /servicios-portal`, la vitrina del portal informativo. Es el primer
 * endpoint publico que no pertenece a autenticacion, y rompe la regla de arriba a
 * sabiendas.
 *
 * El motivo: `/inicio` es la portada de la clinica y la ve quien llega desde un
 * buscador, sin cuenta. Exigir sesion para leer la vitrina obligaria a
 * registrarse para saber si la clinica hace endodoncias, y ese contenido es por
 * definicion lo que la clinica quiere que se vea.
 *
 * Lo que lo hace aceptable NO es la conveniencia, son tres propiedades de la
 * tabla que lo respalda:
 *
 *   1. `servicios_portal` NO TIENE NI UNA CLAVE FORANEA. No hay nada que unir,
 *      asi que no hay forma de que la respuesta revele un paciente, un doctor,
 *      una cita ni un importe.
 *   2. El caso de uso devuelve solo `activo = true`, y no acepta parametro para
 *      pedir otra cosa: los borradores de recepcion no son alcanzables.
 *   3. Es de SOLO LECTURA. Las cinco operaciones de escritura del modulo exigen
 *      rol, token y CSRF.
 *
 * Si algun dia hiciera falta un segundo endpoint publico, la pregunta a
 * responder es esa tercera lista, no si resulta comodo.
 */
export const Publico = () => SetMetadata(ES_PUBLICO, true);
