import { IsString } from 'class-validator';

/**
 * DTO del cambio de estado.
 *
 * Deliberadamente NO usa `@IsEnum`. El enum valido es el del DOMINIO, y
 * referenciarlo aqui ataria la capa de presentacion a el; pero sobre todo, la
 * validacion real no es "¿es un valor del enum?" sino "¿es una transicion legal
 * DESDE el estado actual?", y esa pregunta necesita cargar la cita. La resuelve
 * la entidad, que es donde vive la maquina de estados.
 *
 * Aqui solo se comprueba que llegue una cadena. El caso de uso traduce un valor
 * desconocido a ValorInvalidoError —400, enumerando los validos— y la entidad
 * traduce un salto ilegal a TransicionDeEstadoInvalidaError —409, enumerando
 * los alcanzables desde el estado actual—. Dos errores distintos para dos
 * problemas distintos.
 */
export class CambiarEstadoCitaDto {
  @IsString({ message: 'estado debe ser una cadena' })
  readonly estado!: string;
}
