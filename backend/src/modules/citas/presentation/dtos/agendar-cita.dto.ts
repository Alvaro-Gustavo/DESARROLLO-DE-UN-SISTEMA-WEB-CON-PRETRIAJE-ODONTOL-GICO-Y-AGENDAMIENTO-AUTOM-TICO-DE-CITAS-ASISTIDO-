import { IsISO8601, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PresencialDto } from './presencial.dto';

/**
 * DTO del alta de cita.
 *
 * `creadoPor` NO esta a proposito, y es la omision mas importante del archivo:
 * lo decide el caso de uso a partir del token. Si el cliente pudiera enviarlo,
 * cualquiera con permiso para agendar podria atribuir la cita a otro empleado y
 * falsear el rastro de quien ocupo la franja. `forbidNonWhitelisted` lo rechaza
 * de plano si llega.
 *
 * Tampoco esta `estado`, y desde la fase 4 la omision importa el doble: el estado
 * inicial lo decide el CASO DE USO segun el rol —AGENDADA si agenda recepcion,
 * RESERVADA con retencion si reserva el paciente—. Dejar que el cliente lo fijara
 * permitiria a un paciente crear su cita ya AGENDADA y saltarse el adelanto del
 * 30% entero, que es precisamente la barrera de RN-06.
 */
export class AgendarCitaDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => PresencialDto)
  readonly presencial?: PresencialDto;
  /**
   * OPCIONAL desde la fase 4, y la opcionalidad tiene un unico beneficiario: el
   * paciente, que no deberia tener que enviar su propio identificador porque el
   * token ya lo dice.
   *
   * Que sea opcional NO lo vuelve inofensivo. Si llega y no es el suyo, el caso de
   * uso responde 403: ver `ReservaParaOtroPacienteError`. Y recepcion sigue
   * obligada a declararlo, porque su token no identifica a ningun paciente — esa
   * obligacion la impone el caso de uso, no este DTO, porque depende del rol y un
   * DTO no conoce la identidad.
   */
  @IsOptional()
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId?: string;

  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId!: string;

  @IsUUID('4', { message: 'tipoTratamientoId debe ser un UUID valido' })
  readonly tipoTratamientoId!: string;

  /**
   * Sesion de triaje que origino esta cita, si la hubo (Modulo 6, funcion 1).
   *
   * OPCIONAL, y esa opcionalidad es lo que hace evaluable al clasificador: una
   * cita agendada SIN triaje es informacion tan valida como una agendada con el.
   * Si fuera obligatorio, toda cita quedaria enlazada por construccion y la tasa
   * de aceptacion seria del 100% por definicion.
   *
   * Hay que declararlo aqui aunque el dominio no lo interprete: el
   * ValidationPipe global corre con `forbidNonWhitelisted: true`, asi que un
   * campo no declarado no se ignora — la peticion entera se rechaza con 400.
   */
  @IsOptional()
  @IsUUID('4', { message: 'triajeSesionId debe ser un UUID valido' })
  readonly triajeSesionId?: string;

  /**
   * ISO 8601. La exigencia de ZONA explicita la impone RangoHorario, no este
   * decorador: `IsISO8601` acepta '2026-10-01T09:00:00' sin sufijo, y esa
   * cadena la interpretaria JavaScript en la zona del servidor. La columna es
   * timestamptz y guarda un instante absoluto, asi que el cliente debe decir
   * cual.
   */
  @IsISO8601(
    { strict: true },
    { message: 'fechaHoraInicio debe ser una fecha ISO 8601 valida' },
  )
  readonly fechaHoraInicio!: string;

  @IsISO8601(
    { strict: true },
    { message: 'fechaHoraFin debe ser una fecha ISO 8601 valida' },
  )
  readonly fechaHoraFin!: string;
}
