import type { SesionTriaje } from '../domain/ports/triaje.repository.port';

/**
 * Forma de la sesion de triaje hacia el cliente.
 *
 * `esOrientativo: true` viaja SIEMPRE y es un valor fijo, no un campo que pueda
 * variar. Parece redundante y no lo es: el cliente que consuma esto tiene que
 * poder rotular la sugerencia sin depender de que quien programe la pantalla se
 * acuerde de escribir el aviso a mano. El limite de ASVS V13.2.1 —esto orienta,
 * no diagnostica— viaja con el dato, no en la documentacion.
 *
 * NO se devuelve el recuento de redacciones de PII. Se persiste para auditoria
 * interna, pero a recepcion no le sirve de nada saber que se redactaron dos
 * telefonos, y exponerlo revelaria que el texto llevaba datos personales.
 */
export interface TriajeRespuesta {
  readonly id: string;
  readonly pacienteId: string | null;
  readonly urgencia: string;
  readonly especialidadSugerida: string;
  readonly razonamientoOrientativo: string;
  readonly esOrientativo: true;
  readonly creadoEn: string;
}

export function aTriajeRespuesta(sesion: SesionTriaje): TriajeRespuesta {
  return {
    id: sesion.id,
    pacienteId: sesion.pacienteId,
    urgencia: sesion.clasificacion.urgencia,
    especialidadSugerida: sesion.clasificacion.especialidadSugerida,
    razonamientoOrientativo: sesion.clasificacion.razonamientoOrientativo,
    esOrientativo: true,
    creadoEn: sesion.creadoEn.toISOString(),
  };
}
