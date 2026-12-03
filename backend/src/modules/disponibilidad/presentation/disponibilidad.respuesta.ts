import { MotivoSinHuecos } from '../domain/servicios/calculadora-de-rejilla';
import { RejillaDeDisponibilidad } from '../application/use-cases/consultar-disponibilidad.use-case';

export interface HuecoRespuesta {
  /** `HH:MM` en la zona del consultorio. Lo que el paciente lee. */
  readonly inicio: string;
  /** `HH:MM`, exclusivo. */
  readonly fin: string;
  /** Instante real del inicio, ISO 8601 con zona. Lo que viajara en la reserva. */
  readonly inicioUtc: string;
  readonly finUtc: string;
}

export interface DiaRespuesta {
  /** `YYYY-MM-DD` natural del consultorio. */
  readonly fecha: string;
  readonly huecos: readonly HuecoRespuesta[];
  readonly motivoSinHuecos: MotivoSinHuecos | null;
}

export interface DisponibilidadRespuesta {
  readonly doctorId: string;
  readonly duracionEfectivaMinutos: number;
  readonly zona: string;
  readonly dias: readonly DiaRespuesta[];
}

/**
 * Forma de salida de la rejilla.
 *
 * SE DEVUELVEN LOS DIAS SIN HUECOS, con su motivo, en vez de omitirlos. Un
 * calendario tiene que pintar el dia cerrado igual que el abierto, y si la
 * respuesta solo trajera los dias con hueco el cliente tendria que reconstruir
 * los que faltan — reimplementando el recorrido del rango que el servidor acaba
 * de hacer.
 *
 * `zona` viaja en la respuesta aunque hoy sea constante. Es lo que permite al
 * frontend formatear sin suponerla, y lo que hara que el dia que exista una
 * segunda sede el cliente no tenga que cambiar.
 *
 * `motivoSinHuecos` es `null`, no ausente, cuando el dia si tiene huecos: un campo
 * que a veces no esta obliga a todo consumidor a comprobar dos cosas.
 */
export const aDisponibilidadRespuesta = (
  rejilla: RejillaDeDisponibilidad,
  zona: string,
): DisponibilidadRespuesta => ({
  doctorId: rejilla.doctorId,
  duracionEfectivaMinutos: rejilla.duracionEfectivaMinutos,
  zona,
  dias: rejilla.dias.map((dia) => ({
    fecha: dia.fecha.toString(),
    huecos: dia.huecos.map((hueco) => ({
      inicio: hueco.banda.inicio.toHHMM(),
      fin: hueco.banda.fin.toHHMM(),
      inicioUtc: hueco.inicioUtc.toISOString(),
      finUtc: hueco.finUtc.toISOString(),
    })),
    motivoSinHuecos: dia.motivoSinHuecos ?? null,
  })),
});
