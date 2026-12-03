import { PaginaDe } from '../../../shared/domain/pagina';
import { Doctor } from '../domain/entities/doctor.entity';

/**
 * Forma con la que un doctor sale por HTTP.
 *
 * Existe para que la entidad de dominio NO se serialice directamente. Si se
 * devolviera `doctor` tal cual, cada campo o value object que se anada manana
 * aparecerian en la respuesta sin que nadie lo decidiera — que es como se
 * filtran datos sin querer. Aqui la superficie publica es explicita.
 *
 * El nombre de la persona NO esta: vive en su Usuario y no se duplica en el
 * perfil. Cuando la interfaz lo necesite, se resolvera con una consulta que
 * cruce ambos, no anadiendo el campo aqui.
 */
export interface DoctorRespuesta {
  readonly id: string;
  readonly usuarioId: string;
  readonly especialidad: string;
  readonly numeroColegiatura: string;
  readonly creadoEn: string;
  /** Perfil publico. Null mientras el doctor no lo redacte. */
  readonly nombrePublico: string | null;
  readonly descripcionCorta: string | null;
  /** Ruta `/uploads/doctores/<uuid>.<ext>` o null. */
  readonly fotoUrl: string | null;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

export const aDoctorRespuesta = (doctor: Doctor): DoctorRespuesta => ({
  id: doctor.id,
  usuarioId: doctor.usuarioId,
  especialidad: doctor.especialidad.valor,
  numeroColegiatura: doctor.numeroColegiatura.valor,
  creadoEn: doctor.creadoEn.toISOString(),
  nombrePublico: doctor.nombrePublico,
  descripcionCorta: doctor.descripcionCorta,
  fotoUrl: doctor.fotoUrl,
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<Doctor>,
): PaginaRespuesta<DoctorRespuesta> => ({
  items: pagina.items.map(aDoctorRespuesta),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
