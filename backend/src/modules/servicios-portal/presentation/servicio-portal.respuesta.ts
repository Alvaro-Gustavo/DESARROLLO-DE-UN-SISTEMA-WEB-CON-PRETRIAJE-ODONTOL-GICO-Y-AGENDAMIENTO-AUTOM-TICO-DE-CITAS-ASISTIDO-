import { ServicioPortal } from '../domain/entities/servicio-portal.entity';

/**
 * Forma con la que un servicio del portal sale por HTTP.
 *
 * Existe para que la entidad NO se serialice directamente: si se devolviera tal
 * cual, cada campo que se anada manana apareceria en la respuesta sin que nadie
 * lo decidiera. Aqui la superficie publica es explicita y plana.
 *
 * ESTA RESPUESTA LA LEE TAMBIEN QUIEN NO TIENE SESION, porque `GET
 * /servicios-portal` es @Publico. Eso cambia el criterio con el que se decide que
 * incluir: no basta con «¿es sensible?», hay que preguntarse «¿me importa que
 * esto sea indexable por un buscador?».
 *
 * Por eso NO salen `creadoEn` ni `actualizadoEn`. No son secretos, pero exponen el
 * ritmo de trabajo interno de la clinica —cuando se toco la vitrina por ultima
 * vez— a cualquiera que mire la respuesta, y el portal no los necesita para
 * pintar una tarjeta. El panel de recepcion tampoco los muestra.
 *
 * `activo` SI sale, y solo tiene valor para el panel: en la vitrina publica
 * siempre es `true`, porque el caso de uso no devuelve otra cosa. Se incluye
 * porque el panel necesita saber que esta despublicado, y mantener dos formas de
 * respuesta para ahorrar un booleano constante seria dos contratos que mantener
 * sincronizados.
 */
export interface ServicioPortalRespuesta {
  readonly id: string;
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  /**
   * Ruta servida por este backend, p. ej. `/uploads/servicios/<uuid>.webp`.
   * `null` si el servicio todavia no tiene foto.
   *
   * ES UNA RUTA RELATIVA, no una URL absoluta. El cliente la compone con su
   * propia base, que es lo correcto cuando el backend se alcanza por distintos
   * origenes —localhost en desarrollo, un dominio en produccion, una IP en la red
   * de la clinica—. Devolver `http://localhost:3000/...` funcionaria hoy y
   * rompería el portal el dia del despliegue.
   */
  readonly imagenUrl: string | null;
  readonly orden: number;
  readonly activo: boolean;
}

export const aServicioRespuesta = (
  servicio: ServicioPortal,
): ServicioPortalRespuesta => ({
  id: servicio.id,
  titulo: servicio.titulo,
  descripcionCorta: servicio.descripcionCorta,
  descripcionLarga: servicio.descripcionLarga,
  imagenUrl: servicio.imagenUrl,
  orden: servicio.orden,
  activo: servicio.activo,
});

export const aVitrinaRespuesta = (
  servicios: readonly ServicioPortal[],
): readonly ServicioPortalRespuesta[] => servicios.map(aServicioRespuesta);
