import { PaginaDe } from '../../../shared/domain/pagina';
import { Paciente } from '../domain/entities/paciente.entity';

/**
 * Forma con la que un paciente sale por HTTP.
 *
 * Existe para que la entidad de dominio NO se serialice directamente. Si se
 * devolviera `paciente` tal cual, cada campo privado o cada value object que se
 * anada manana aparecerian en la respuesta sin que nadie lo decidiera — que es
 * como se filtran datos sin querer. Aqui la superficie publica es explicita.
 */
export interface PacienteRespuesta {
  readonly id: string;
  /**
   * RN-19: nulo en un paciente sin cuenta propia, tipicamente un menor
   * registrado por su tutor. Un cliente que lo asuma presente mostrara
   * "sin cuenta" donde antes habia un identificador, y eso es exactamente lo
   * que ocurre.
   */
  readonly usuarioId: string | null;
  readonly nombreCompleto: string;
  /** `YYYY-MM-DD`, sin hora ni zona: es una fecha de calendario. */
  readonly fechaNacimiento: string;
  readonly telefonoContacto: string | null;
  readonly edad: number;
  readonly esMenorDeEdad: boolean;
  readonly creadoEn: string;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

/**
 * `ahora` se recibe como parametro y no se lee del reloj del sistema: la edad
 * depende de la fecha, y el controlador ya tiene un RelojPort inyectado. Asi
 * un test puede fijar el instante y verificar el calculo de edad.
 */
export const aPacienteRespuesta = (
  paciente: Paciente,
  ahora: Date,
): PacienteRespuesta => ({
  id: paciente.id,
  usuarioId: paciente.usuarioId,
  nombreCompleto: paciente.nombreCompleto.valor,
  fechaNacimiento: paciente.fechaNacimiento.toISO(),
  telefonoContacto: paciente.telefonoContacto?.valor ?? null,
  edad: paciente.edadEnAnios(ahora),
  esMenorDeEdad: paciente.esMenorDeEdad(ahora),
  creadoEn: paciente.creadoEn.toISOString(),
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<Paciente>,
  ahora: Date,
): PaginaRespuesta<PacienteRespuesta> => ({
  items: pagina.items.map((paciente) => aPacienteRespuesta(paciente, ahora)),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
