import { IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

import {
  TIPOS_DE_REGISTRO_DIRECTO,
  TipoMovimientoFinanciero,
} from '../../domain/value-objects/tipo-movimiento.vo';

/**
 * Patron del monto con signo: hasta dos decimales, punto como separador.
 *
 * NO acepta el cero en ninguna de sus formas —'0', '0.00', '-0'—, que es lo que
 * impone `transacciones_financieras_monto_check`. Excluirlo con una expresion
 * regular es enrevesado, asi que el patron solo valida la FORMA y el cero lo
 * rechaza `MontoMovimiento` en el dominio.
 */
export const PATRON_MONTO = /^-?(0|[1-9]\d*)(\.\d{1,2})?$/u;

export class RegistrarMovimientoDto {
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId!: string;

  /**
   * Cita que origino el movimiento. Opcional: hay movimientos que no nacen de
   * una cita —un abono a cuenta, la devolucion de un deposito— y forzar una
   * cita ficticia para encajarlos falsearia el dato clinico.
   */
  @IsOptional()
  @IsUUID('4', { message: 'citaId debe ser un UUID valido' })
  readonly citaId?: string;

  /**
   * CARGO, PAGO o REEMBOLSO. AJUSTE tiene endpoint propio.
   *
   * SE USA @IsIn Y NO @IsEnum, y la diferencia es exactamente la leccion que
   * dejo el hallazgo H-07 en Fichas Clinicas: `@IsEnum` admitiria AJUSTE, que
   * es un valor legitimo del enum pero no de ESTE endpoint, y el rechazo
   * llegaria despues como un DomainError que el filtro global convierte en un
   * "Solicitud invalida" sin explicacion. Con @IsIn el mensaje del ValidationPipe
   * pasa intacto y dice que hacer.
   *
   * La lista NO se reescribe a mano: se deriva del enum en
   * TIPOS_DE_REGISTRO_DIRECTO, asi que anadir un tipo nuevo no puede dejar el
   * DTO y el dominio diciendo cosas distintas.
   */
  @IsIn([...TIPOS_DE_REGISTRO_DIRECTO], {
    message:
      `tipoMovimiento debe ser uno de: ${TIPOS_DE_REGISTRO_DIRECTO.join(', ')}. ` +
      'Un AJUSTE se registra en POST /transacciones/ajustes, porque debe ' +
      'referenciar la transaccion que corrige.',
  })
  readonly tipoMovimiento!: TipoMovimientoFinanciero;

  /**
   * Monto como CADENA, nunca como numero.
   *
   * Si llegara como numero JSON, el parser ya lo habria convertido a flotante
   * antes de que ninguna validacion pudiera opinar, y con el los errores de
   * redondeo. Recibirlo como texto conserva exactamente los digitos que escribio
   * el cliente — y en un ledger inmutable, lo que se escribe mal se queda.
   *
   * El signo lo exige la convencion del modulo: un PAGO es negativo porque
   * reduce lo que el paciente debe. La coherencia entre signo y tipo la valida
   * el dominio.
   */
  @IsString({ message: 'monto debe enviarse como cadena, no como numero' })
  @Matches(PATRON_MONTO, {
    message:
      'monto debe ser un decimal con hasta dos decimales y punto como ' +
      'separador, opcionalmente negativo: 500.00, -500.00',
  })
  readonly monto!: string;
}
