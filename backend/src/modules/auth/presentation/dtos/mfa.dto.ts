import { IsString, Matches } from 'class-validator';

/**
 * Seis digitos (TOTP) o un codigo de recuperacion `ABCDE-FGHJK`. El formato se
 * valida aqui de forma laxa; que el codigo VALGA lo decide el caso de uso.
 */
export class CodigoMfaDto {
  @IsString()
  @Matches(/^(\d{6}|[A-Za-z0-9]{5}[\s-]?[A-Za-z0-9]{5})$/, {
    message: 'El codigo debe tener 6 digitos o ser un codigo de recuperacion',
  })
  readonly codigo!: string;
}
