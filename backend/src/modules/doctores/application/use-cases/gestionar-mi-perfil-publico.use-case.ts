import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import {
  ALMACEN_DE_IMAGENES,
  AlmacenDeImagenesPort,
} from '../../../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { ImagenDeServicio } from '../../../servicios-portal/domain/value-objects/imagen-de-servicio.vo';
import {
  CambiosPerfilPublico,
  Doctor,
} from '../../domain/entities/doctor.entity';
import {
  DoctorNoEncontradoError,
  PerfilPublicoNoPermitidoError,
} from '../../domain/errors/doctores.errors';
import {
  DOCTOR_REPOSITORY,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';

/**
 * El CMS del perfil publico del odontologo: texto y foto de SU tarjeta en el
 * directorio «Nuestro equipo».
 *
 * EL PERFIL SE RESUELVE DESDE EL TOKEN, nunca desde la URL: las rutas son
 * `/doctores/mi-perfil`, sin `:id`. No hay forma de pedir editar el perfil de un
 * colega, ni siquiera equivocandose de identificador.
 *
 * MISMO FLUJO QUE EL CMS DE RECEPCION y por las mismas razones: el texto viaja
 * por PATCH JSON, la foto por su propio POST multipart, con la misma
 * verificacion por firma (`ImagenDeServicio`) y el mismo almacen en disco con
 * sus barreras contra el recorrido de rutas — en `uploads/doctores`. El orden de
 * la foto es el del portal: verificar, escribir el archivo nuevo, apuntar la
 * fila y, al final, borrar el anterior.
 *
 * SOLO ODONTOLOGO. SUPERADMIN tampoco redacta el perfil de un doctor: es como se
 * presenta un profesional al publico, y lo firma el.
 */
@Injectable()
export class GestionarMiPerfilPublicoUseCase {
  private readonly logger = new Logger(GestionarMiPerfilPublicoUseCase.name);

  constructor(
    @Inject(DOCTOR_REPOSITORY)
    private readonly doctores: DoctorRepositoryPort,
    @Inject(ALMACEN_DE_IMAGENES)
    private readonly imagenes: AlmacenDeImagenesPort,
  ) {}

  async actualizarTexto(
    cambios: CambiosPerfilPublico,
    solicitante: Solicitante,
  ): Promise<Doctor> {
    const actual = await this.cargarPropio(solicitante);
    const nuevo = actual.conPerfilPublico(cambios);

    return this.doctores.actualizarPerfilPublico(nuevo);
  }

  async reemplazarFoto(
    bytes: Uint8Array,
    solicitante: Solicitante,
  ): Promise<Doctor> {
    const actual = await this.cargarPropio(solicitante);

    // 400 si los bytes no son PNG, JPEG ni WebP: antes de tocar el disco.
    const imagen = ImagenDeServicio.crear(bytes);

    const nuevaRuta = await this.imagenes.guardar(
      imagen.nombreDeArchivo(randomUUID()),
      bytes,
    );
    const actualizado = await this.doctores.actualizarFoto(actual.id, nuevaRuta);
    await this.borrarSinFallar(actual.fotoUrl);

    return actualizado;
  }

  async quitarFoto(solicitante: Solicitante): Promise<Doctor> {
    const actual = await this.cargarPropio(solicitante);

    if (actual.fotoUrl === null) {
      return actual;
    }

    const actualizado = await this.doctores.actualizarFoto(actual.id, null);
    await this.borrarSinFallar(actual.fotoUrl);

    return actualizado;
  }

  private async cargarPropio(solicitante: Solicitante): Promise<Doctor> {
    if (solicitante.rol !== RolUsuario.ODONTOLOGO) {
      throw new PerfilPublicoNoPermitidoError();
    }

    const doctor = await this.doctores.buscarPorUsuarioId(
      solicitante.usuarioId,
    );

    // Odontologo sin alta de perfil profesional: no hay tarjeta que editar.
    if (doctor === null) {
      throw new DoctorNoEncontradoError();
    }

    return doctor;
  }

  private async borrarSinFallar(ruta: string | null): Promise<void> {
    try {
      await this.imagenes.borrar(ruta);
    } catch (error) {
      this.logger.warn(
        `La foto del perfil se sustituyo pero la anterior quedo en disco: ${ruta}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
