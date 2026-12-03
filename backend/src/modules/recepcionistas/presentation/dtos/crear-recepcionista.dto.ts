import { IsUUID } from 'class-validator';

/**
 * DTO del alta de recepcionista.
 *
 * Un unico campo, porque el modelo solo tiene uno que no genere la base. El
 * ValidationPipe global descarta y rechaza cualquier propiedad no declarada
 * aqui (whitelist + forbidNonWhitelisted), asi que un cliente no puede colar
 * `id` ni `creadoEn` para forzar valores que decide PostgreSQL.
 */
export class CrearRecepcionistaDto {
  @IsUUID('4', { message: 'usuarioId debe ser un UUID valido' })
  readonly usuarioId!: string;
}
