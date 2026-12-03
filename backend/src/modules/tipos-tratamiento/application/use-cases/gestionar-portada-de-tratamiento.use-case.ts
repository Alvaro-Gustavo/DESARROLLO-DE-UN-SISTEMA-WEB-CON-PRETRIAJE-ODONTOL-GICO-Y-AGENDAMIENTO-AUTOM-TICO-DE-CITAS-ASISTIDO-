import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import {
  ALMACEN_DE_IMAGENES,
  AlmacenDeImagenesPort,
} from '../../../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { ImagenDeServicio } from '../../../servicios-portal/domain/value-objects/imagen-de-servicio.vo';
import { TipoTratamiento } from '../../domain/entities/tipo-tratamiento.entity';
import {
  CatalogoAjenoNoPermitidoError,
  GestionDeCatalogoNoPermitidaError,
  TipoTratamientoNoEncontradoError,
} from '../../domain/errors/tipos-tratamiento.errors';
import {
  TIPO_TRATAMIENTO_REPOSITORY,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeGestionarCatalogo } from '../visibilidad';

/**
 * Portada de un tratamiento del catalogo: subirla, sustituirla y quitarla.
 *
 * REUTILIZA LA SUBIDA DEL PORTAL, no la copia. La verificacion por firma
 * (`ImagenDeServicio`) y el almacen en disco con sus dos barreras contra el
 * recorrido de rutas son los mismos; lo unico propio es la carpeta
 * —`uploads/tratamientos`, inyectada por el modulo— y QUIEN puede subir.
 *
 * LA AUTORIZACION ES LA DE CUALQUIER OTRA ESCRITURA DEL CATALOGO: rol
 * ODONTOLOGO y tratamiento de SU catalogo. La portada es lo que el paciente ve
 * al reservar, y cambiarla en el catalogo de un colega es cambiar como se
 * presenta su oferta. Mismo 403 que `ActualizarTipoTratamientoUseCase`.
 *
 * EL ORDEN DE LAS ESCRITURAS ES EL DEL PORTAL: verificar los bytes, escribir el
 * archivo nuevo, apuntar la fila a el y, por ultimo, borrar el anterior. Si algo
 * falla a mitad, lo peor que queda es un archivo sin dueno — nunca una fila que
 * apunte a una imagen que ya no existe.
 */
@Injectable()
export class GestionarPortadaDeTratamientoUseCase {
  private readonly logger = new Logger(
    GestionarPortadaDeTratamientoUseCase.name,
  );

  constructor(
    @Inject(TIPO_TRATAMIENTO_REPOSITORY)
    private readonly tipos: TipoTratamientoRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
    @Inject(ALMACEN_DE_IMAGENES)
    private readonly imagenes: AlmacenDeImagenesPort,
  ) {}

  async reemplazar(
    id: string,
    bytes: Uint8Array,
    solicitante: Solicitante,
  ): Promise<TipoTratamiento> {
    const actual = await this.cargarPropio(id, solicitante);

    // Lanza ValorInvalidoError (400) si no es PNG, JPEG ni WebP por su FIRMA,
    // antes de que un solo byte toque el disco.
    const imagen = ImagenDeServicio.crear(bytes);

    // UUID nuevo en cada subida: la ruta cambia y la cache inmutable de un ano
    // con la que se sirve `/uploads` no puede mostrar la portada anterior.
    const nuevaRuta = await this.imagenes.guardar(
      imagen.nombreDeArchivo(randomUUID()),
      bytes,
    );

    const actualizado = await this.tipos.actualizarImagen(id, nuevaRuta);
    await this.borrarSinFallar(actual.imagenUrl, id);

    return actualizado;
  }

  async quitar(id: string, solicitante: Solicitante): Promise<TipoTratamiento> {
    const actual = await this.cargarPropio(id, solicitante);

    if (actual.imagenUrl === null) {
      return actual;
    }

    const actualizado = await this.tipos.actualizarImagen(id, null);
    await this.borrarSinFallar(actual.imagenUrl, id);

    return actualizado;
  }

  /** Las dos comprobaciones de toda escritura del catalogo (ASVS V4.1.3). */
  private async cargarPropio(
    id: string,
    solicitante: Solicitante,
  ): Promise<TipoTratamiento> {
    if (!puedeGestionarCatalogo(solicitante)) {
      throw new GestionDeCatalogoNoPermitidaError();
    }

    const tipo = await this.tipos.buscarPorId(id);

    if (tipo === null) {
      throw new TipoTratamientoNoEncontradoError();
    }

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    if (!tipo.esDelDoctor(doctorId)) {
      throw new CatalogoAjenoNoPermitidoError();
    }

    return tipo;
  }

  /**
   * El archivo anterior se borra DESPUES de que la fila deje de apuntarle, y su
   * fallo no tumba la operacion: la portada nueva ya esta puesta, y devolver un
   * error haria que el odontologo repitiera una subida que funciono.
   */
  private async borrarSinFallar(
    ruta: string | null,
    id: string,
  ): Promise<void> {
    try {
      await this.imagenes.borrar(ruta);
    } catch (error) {
      this.logger.warn(
        `La portada del tratamiento ${id} se sustituyo pero la anterior quedo en disco: ${ruta}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
