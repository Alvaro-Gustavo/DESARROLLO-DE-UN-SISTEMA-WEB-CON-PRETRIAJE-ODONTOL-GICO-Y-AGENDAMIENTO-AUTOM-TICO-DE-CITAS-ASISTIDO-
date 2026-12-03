import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

import { MotivoDeReprogramacion } from '../../domain/value-objects/motivo-de-reprogramacion.vo';

/**
 * Cuerpo de `POST /citas/:id/reprogramaciones`.
 *
 * UN SOLO CAMPO, Y LO QUE NO ESTA ES LO QUE IMPORTA:
 *
 * `citaId` NO VIAJA EN EL CUERPO. Va en la ruta, donde `ParseUUIDPipe` lo valida.
 * Tenerlo en los dos sitios permitiria enviarlos distintos, y entonces habria que
 * decidir cual gana — una decision que no hace falta tomar si el dato solo existe
 * una vez.
 *
 * `solicitadoPor` TAMPOCO. Sale del token. Si el cliente pudiera enviarlo, un
 * paciente firmaria una solicitud con el identificador de otro: la fila diria que
 * la pidio alguien que no la pidio, y como la tabla existe precisamente para ser
 * trazable, eso vaciaria su unico proposito.
 *
 * `estado` TAMPOCO. Lo pone el DEFAULT de la columna. Aceptarlo permitiria crear
 * una solicitud ya APROBADA, saltandose el tramite entero — el mismo riesgo que
 * `AgendarCitaDto` cierra al no aceptar el estado de la cita.
 *
 * Con `forbidNonWhitelisted` activo en el pipe global, enviar cualquiera de los
 * tres no se ignora: se rechaza con un 400.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SE RECORTA ANTES DE MEDIR, Y ESO ES LO QUE EVITA UNA INCOHERENCIA REAL
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El limite se toma de `MotivoDeReprogramacion.LONGITUD_MAXIMA` y no de un numero
 * escrito a mano, para que el DTO y el value object no puedan separarse. Pero con
 * eso solo no bastaba: `class-validator` mide la cadena **cruda** y el VO mide la
 * **recortada**, asi que un motivo de 500 caracteres seguido de tres espacios
 * mediria 503 aqui y 500 alli. El DTO habria sido mas estricto que el dominio —una
 * validacion de borde que rechaza algo que la regla permite—, y el usuario se
 * habria quedado mirando un mensaje que dice «maximo 500» sobre un texto de 500.
 *
 * El `@Transform` hace que las dos capas midan lo mismo. Y de paso el caso de uso
 * recibe ya el texto limpio, asi que el VO vuelve a recortar sobre algo recortado:
 * idempotente, y sigue siendo necesario porque el VO es quien garantiza la
 * invariante para cualquier via que no pase por HTTP.
 */
export class SolicitarReprogramacionDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'El motivo debe ser texto' })
  @Length(1, MotivoDeReprogramacion.LONGITUD_MAXIMA, {
    message: `El motivo debe tener entre 1 y ${MotivoDeReprogramacion.LONGITUD_MAXIMA} caracteres`,
  })
  motivo!: string;
}
