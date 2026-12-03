import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Fecha de nacimiento: una fecha de calendario, SIN hora.
 *
 * El valor interno se guarda a medianoche UTC a proposito. La columna es
 * `@db.Date` y el motor no almacena zona horaria, asi que si se construyera
 * con `new Date('1990-05-20')` interpretado en horario local —Bolivia, UTC-4—
 * el instante resultante seria el 19 a las 20:00 y el paciente aparecerian
 * nacido un dia antes. Ese desfase de un dia es el error mas comun al mapear
 * fechas de calendario, y aqui queda cerrado en el unico sitio que las
 * construye.
 *
 * Duplica en el dominio el CHECK chk_fecha_nacimiento_pasada de la migracion.
 * No es redundancia inutil: la base es la ultima linea y devuelve un error
 * opaco de constraint; el dominio da un mensaje util y falla antes de abrir
 * una transaccion.
 */
export class FechaNacimiento {
  /**
   * Techo de plausibilidad. La persona documentada mas longeva alcanzo los
   * 122 anios; 120 descarta el error de tecleo (1890 por 1990) sin rechazar a
   * un centenario real.
   */
  static readonly EDAD_MAXIMA_ANIOS = 120;

  private static readonly PATRON_ISO = /^\d{4}-\d{2}-\d{2}$/;

  /** Siempre medianoche UTC. */
  private constructor(public readonly valor: Date) {}

  /**
   * Construye desde la entrada del usuario, en formato ISO `YYYY-MM-DD`.
   *
   * `ahora` se recibe como parametro en lugar de llamar a `new Date()`: el
   * dominio no lee el reloj del sistema por su cuenta, para que el caso de uso
   * pueda inyectar el RelojPort y los tests fijar el instante sin parchear
   * Date globalmente.
   */
  static crear(entrada: string, ahora: Date): FechaNacimiento {
    const texto = entrada.trim();

    if (!FechaNacimiento.PATRON_ISO.test(texto)) {
      throw new ValorInvalidoError(
        'La fecha de nacimiento debe tener el formato AAAA-MM-DD',
      );
    }

    const [anio, mes, dia] = texto.split('-').map(Number);
    const fecha = new Date(Date.UTC(anio, mes - 1, dia));

    // Date.UTC desborda en silencio: el 2026-02-30 se convierte en el 2 de
    // marzo y el 2026-13-01 en enero del 2027. Comprobar que las tres
    // componentes sobreviven al viaje de ida y vuelta es lo que descarta las
    // fechas que no existen en el calendario.
    if (
      fecha.getUTCFullYear() !== anio ||
      fecha.getUTCMonth() !== mes - 1 ||
      fecha.getUTCDate() !== dia
    ) {
      throw new ValorInvalidoError('La fecha de nacimiento no existe');
    }

    const hoy = FechaNacimiento.aMedianocheUtc(ahora);

    if (fecha.getTime() >= hoy.getTime()) {
      throw new ValorInvalidoError(
        'La fecha de nacimiento debe ser anterior a hoy',
      );
    }

    const limiteAntiguo = new Date(
      Date.UTC(
        hoy.getUTCFullYear() - FechaNacimiento.EDAD_MAXIMA_ANIOS,
        hoy.getUTCMonth(),
        hoy.getUTCDate(),
      ),
    );
    if (fecha.getTime() < limiteAntiguo.getTime()) {
      throw new ValorInvalidoError(
        `La fecha de nacimiento implica una edad mayor de ${FechaNacimiento.EDAD_MAXIMA_ANIOS} anios`,
      );
    }

    return new FechaNacimiento(fecha);
  }

  /**
   * Reconstruye desde la base. Normaliza, pero NO revalida las reglas de
   * negocio.
   *
   * Es deliberado: una fila ya escrita —por una carga historica, o por una
   * version anterior de estas reglas— tiene que poder LEERSE. Si este metodo
   * validase, endurecer manana la regla de edad convertiria a esos pacientes
   * en registros irrecuperables, ilegibles incluso para corregirlos. La
   * validacion es responsabilidad de la escritura; la lectura solo mapea.
   */
  static desdePersistencia(valor: Date): FechaNacimiento {
    return new FechaNacimiento(FechaNacimiento.aMedianocheUtc(valor));
  }

  /** Edad en anios cumplidos a la fecha indicada. */
  edadEnAnios(ahora: Date): number {
    const hoy = FechaNacimiento.aMedianocheUtc(ahora);
    let edad = hoy.getUTCFullYear() - this.valor.getUTCFullYear();

    // Si aun no ha llegado el cumpleanios de este anio, resta uno. Comparar
    // mes y dia asi evita el error de calcular la edad dividiendo
    // milisegundos, que falla con los anios bisiestos.
    const mesActual = hoy.getUTCMonth();
    const mesNacimiento = this.valor.getUTCMonth();
    if (
      mesActual < mesNacimiento ||
      (mesActual === mesNacimiento &&
        hoy.getUTCDate() < this.valor.getUTCDate())
    ) {
      edad -= 1;
    }

    return edad;
  }

  /** Formato `YYYY-MM-DD`, que es como viaja en el JSON de la API. */
  toISO(): string {
    return this.valor.toISOString().slice(0, 10);
  }

  equals(otra: FechaNacimiento): boolean {
    return this.valor.getTime() === otra.valor.getTime();
  }

  toString(): string {
    return this.toISO();
  }

  private static aMedianocheUtc(fecha: Date): Date {
    return new Date(
      Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()),
    );
  }
}
