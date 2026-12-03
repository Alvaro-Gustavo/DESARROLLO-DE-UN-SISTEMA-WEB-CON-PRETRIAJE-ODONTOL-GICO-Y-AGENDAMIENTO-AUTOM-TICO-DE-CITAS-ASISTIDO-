import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';

/**
 * Cuerpo de `POST /pagos`: un abono del paciente.
 *
 * EL IMPORTE VA EN POSITIVO, como lo dice quien cobra («abono 150»). El signo
 * negativo que exige un PAGO en el ledger lo pone el servidor; pedirselo al
 * cliente solo abriria la puerta a abonos que aumentan la deuda.
 */
export class RegistrarPagoDto {
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId!: string;

  @IsOptional()
  @IsUUID('4', { message: 'citaId debe ser un UUID valido' })
  readonly citaId?: string;

  @IsString({ message: 'monto debe ser texto, por ejemplo "150.00"' })
  @Matches(/^(0|[1-9]\d*)(\.\d{1,2})?$/u, {
    message:
      'monto debe ser un importe positivo con dos decimales como maximo y ' +
      'punto como separador, por ejemplo "150.00"',
  })
  readonly monto!: string;
}
