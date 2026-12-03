import { Controller, Get, HttpCode, HttpStatus, Inject } from '@nestjs/common';

import { Publico } from '../../../auth/presentation/decorators/publico.decorator';
import {
  DIRECTORIO_DE_EQUIPO,
  DirectorioDeEquipoPort,
} from '../../domain/ports/directorio-de-equipo.port';
import { Especialidad } from '../../domain/value-objects/especialidad.vo';

/** Un profesional tal como lo ve un visitante sin sesion. */
export interface ProfesionalPublicoRespuesta {
  readonly id: string;
  readonly nombrePublico: string | null;
  readonly especialidad: string;
  /** Etiqueta legible («Endodoncia»), para no replicar el catalogo en el cliente. */
  readonly especialidadEtiqueta: string;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;
  readonly tratamientos: readonly {
    readonly id: string;
    readonly nombre: string;
    readonly duracionMinutos: number;
    readonly imagenUrl: string | null;
  }[];
}

/**
 * Directorio publico «Nuestro equipo» (`GET /portal/equipo`).
 *
 * @Publico, como la vitrina del CMS: lo lee quien llega desde un buscador. Es la
 * segunda lectura anonima del sistema, y por eso la forma de la respuesta se
 * fija en un `select` explicito del adaptador, campo a campo.
 *
 * SIN PRECIOS, a proposito. `tipos-tratamiento/application/visibilidad.ts`
 * documenta por que el catalogo con `precioBase` NO se hizo publico: es
 * informacion comercial y no debe quedar al alcance de un raspador anonimo.
 * Aqui se publica QUE se ofrece y CUANTO dura; el precio lo ve el paciente al
 * reservar, ya identificado.
 *
 * NO SE PAGINA: el directorio es la plantilla de una clinica, unas pocas filas,
 * y el limite global del throttler acota el abuso.
 */
@Controller('portal')
export class EquipoPublicoController {
  constructor(
    @Inject(DIRECTORIO_DE_EQUIPO)
    private readonly directorio: DirectorioDeEquipoPort,
  ) {}

  @Get('equipo')
  @Publico()
  @HttpCode(HttpStatus.OK)
  async equipo(): Promise<readonly ProfesionalPublicoRespuesta[]> {
    const profesionales = await this.directorio.listar();

    return profesionales.map((profesional) => ({
      id: profesional.id,
      nombrePublico: profesional.nombrePublico,
      especialidad: profesional.especialidad,
      especialidadEtiqueta: Especialidad.desdePersistencia(
        profesional.especialidad,
      ).etiqueta,
      descripcionCorta: profesional.descripcionCorta,
      fotoUrl: profesional.fotoUrl,
      tratamientos: profesional.tratamientos.map((tratamiento) => ({
        id: tratamiento.id,
        nombre: tratamiento.nombre,
        duracionMinutos: tratamiento.duracionMinutos,
        imagenUrl: tratamiento.imagenUrl,
      })),
    }));
  }
}
