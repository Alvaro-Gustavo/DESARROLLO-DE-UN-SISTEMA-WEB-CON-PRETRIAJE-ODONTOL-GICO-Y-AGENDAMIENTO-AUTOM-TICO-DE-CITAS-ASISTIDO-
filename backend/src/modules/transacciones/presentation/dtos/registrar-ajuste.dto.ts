import { IsString, IsUUID, Matches } from 'class-validator';

import { PATRON_MONTO } from './registrar-movimiento.dto';

/**
 * Cuerpo de un AJUSTE.
 *
 * NO LLEVA `pacienteId`, Y ESA AUSENCIA ES LA DEFENSA PRINCIPAL DEL MODULO. El
 * paciente se toma de la transaccion corregida.
 *
 * Si el cuerpo trajera ambos, un cliente podria descontar de la cuenta de un
 * paciente citando como origen el cargo de otro: la clave foranea garantiza que
 * el id existe, no que sea del mismo paciente. Derivarlo hace esa combinacion
 * IMPOSIBLE DE EXPRESAR, que es mejor que detectarla y rechazarla.
 *
 * Tampoco lleva `tipoMovimiento`: este endpoint solo registra AJUSTE. Aceptarlo
 * permitiria colar un CARGO por una ruta cuyo control de acceso esta pensado
 * para otra cosa.
 */
export class RegistrarAjusteDto {
  @IsUUID('4', {
    message: 'transaccionCorregidaId debe ser un UUID valido',
  })
  readonly transaccionCorregidaId!: string;

  /**
   * Cadena decimal CON SIGNO. Un ajuste corrige en cualquier direccion, y es el
   * unico tipo de movimiento que no tiene signo obligatorio: si solo pudiera
   * corregir en un sentido, rectificar en el otro exigiria un UPDATE, que es
   * justo lo que los triggers del ledger prohiben.
   */
  @IsString({ message: 'monto debe enviarse como cadena, no como numero' })
  @Matches(PATRON_MONTO, {
    message:
      'monto debe ser un decimal con hasta dos decimales y punto como ' +
      'separador, opcionalmente negativo: 500.00, -500.00',
  })
  readonly monto!: string;
}
