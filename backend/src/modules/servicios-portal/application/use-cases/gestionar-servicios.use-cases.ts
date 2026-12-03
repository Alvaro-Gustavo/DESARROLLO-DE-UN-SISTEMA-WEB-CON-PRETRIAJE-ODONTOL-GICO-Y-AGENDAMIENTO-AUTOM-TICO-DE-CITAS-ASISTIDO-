import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Solicitante } from '../../../../shared/domain/solicitante';
import {
  CambiosDelServicio,
  DatosNuevoServicio,
  ServicioPortal,
} from '../../domain/entities/servicio-portal.entity';
import {
  GestionDelPortalNoPermitidaError,
  ServicioPortalNoEncontradoError,
} from '../../domain/errors/servicios-portal.errors';
import {
  ALMACEN_DE_IMAGENES,
  AlmacenDeImagenesPort,
} from '../../domain/ports/almacen-de-imagenes.port';
import {
  SERVICIO_PORTAL_REPOSITORY,
  ServicioPortalRepositoryPort,
} from '../../domain/ports/servicio-portal.repository.port';
import { ImagenDeServicio } from '../../domain/value-objects/imagen-de-servicio.vo';
import { puedeGestionarElPortal } from '../visibilidad';

/**
 * Casos de uso del gestor de contenidos del portal.
 *
 * LOS CINCO EN UN ARCHIVO, a diferencia del resto del proyecto, que usa uno por
 * caso. La razon es que comparten exactamente la misma comprobacion de
 * autorizacion y las mismas dos dependencias, y cuatro de ellos son de tres
 * lineas: cinco archivos con la misma cabecera de 20 lineas de importaciones
 * harian el modulo mas dificil de leer, no mas ordenado. Es un CRUD, y pretender
 * que cada operacion es un concepto independiente seria ceremonia.
 *
 * `ListarServiciosUseCase` SI va aparte, mas abajo, porque es el unico que no
 * exige autorizacion — y esa diferencia merece no estar enterrada en una clase
 * junto a las que si la exigen.
 */
@Injectable()
export class GestionarServiciosDelPortalUseCase {
  private readonly logger = new Logger(GestionarServiciosDelPortalUseCase.name);

  constructor(
    @Inject(SERVICIO_PORTAL_REPOSITORY)
    private readonly servicios: ServicioPortalRepositoryPort,
    @Inject(ALMACEN_DE_IMAGENES)
    private readonly imagenes: AlmacenDeImagenesPort,
  ) {}

  /**
   * Todo el contenido, publicado o no. Para el panel de recepcion.
   *
   * EXIGE ROL aunque el listado publico no lo haga, y es la diferencia que
   * justifica que existan dos metodos en vez de un parametro: el panel ve los
   * servicios DESPUBLICADOS, que son borradores. Un borrador no es contenido
   * publico, aunque viva en la misma tabla.
   */
  async listarTodo(solicitante: Solicitante): Promise<readonly ServicioPortal[]> {
    this.exigirPermiso(solicitante);

    return this.servicios.listar({});
  }

  async crear(
    datos: DatosNuevoServicio,
    solicitante: Solicitante,
  ): Promise<ServicioPortal> {
    this.exigirPermiso(solicitante);

    // Las reglas se aplican sobre los datos SUELTOS: `id` y las fechas las pone
    // el motor, asi que cuando existiria una entidad la fila ya estaria escrita.
    ServicioPortal.exigirTextos(datos);
    ServicioPortal.exigirOrden(datos.orden);

    return this.servicios.crear({
      titulo: datos.titulo.trim(),
      descripcionCorta: datos.descripcionCorta.trim(),
      descripcionLarga: datos.descripcionLarga.trim(),
      imagenUrl: datos.imagenUrl ?? null,
      orden: datos.orden ?? 0,
      activo: datos.activo ?? true,
    });
  }

  async actualizar(
    id: string,
    cambios: CambiosDelServicio,
    solicitante: Solicitante,
  ): Promise<ServicioPortal> {
    this.exigirPermiso(solicitante);

    ServicioPortal.exigirTextos(cambios);
    ServicioPortal.exigirOrden(cambios.orden);

    /*
      SE RECORTA SOLO LO QUE LLEGA, preservando la distincion entre `undefined`
      —no tocar— y un valor. Construir el objeto con `??` sobre todos los campos
      convertiria «no envie titulo» en «pon el titulo a vacio».
    */
    const limpios: CambiosDelServicio = {
      ...(cambios.titulo !== undefined ? { titulo: cambios.titulo.trim() } : {}),
      ...(cambios.descripcionCorta !== undefined
        ? { descripcionCorta: cambios.descripcionCorta.trim() }
        : {}),
      ...(cambios.descripcionLarga !== undefined
        ? { descripcionLarga: cambios.descripcionLarga.trim() }
        : {}),
      ...(cambios.imagenUrl !== undefined ? { imagenUrl: cambios.imagenUrl } : {}),
      ...(cambios.orden !== undefined ? { orden: cambios.orden } : {}),
      ...(cambios.activo !== undefined ? { activo: cambios.activo } : {}),
    };

    return this.servicios.actualizar(id, limpios);
  }

  /**
   * Sustituye la imagen de un servicio.
   *
   * EL ORDEN DE LAS CUATRO OPERACIONES ES LA DECISION DE ESTE METODO:
   *
   *   1. Verificar los bytes. Si no son una imagen, nada se escribe.
   *   2. Escribir el archivo nuevo.
   *   3. Actualizar la fila para que apunte a el.
   *   4. Borrar el archivo VIEJO, y solo entonces.
   *
   * Borrar el viejo antes del paso 3 dejaria, si el UPDATE falla, una fila
   * apuntando a un archivo que ya no existe — una tarjeta roto en el portal
   * publico. Con este orden, un fallo en el paso 3 deja un archivo huerfano:
   * desperdicia unos kilobytes y no se ve desde fuera. Entre perder bytes y
   * romper la portada, se pierden los bytes.
   */
  async reemplazarImagen(
    id: string,
    bytes: Uint8Array,
    solicitante: Solicitante,
  ): Promise<ServicioPortal> {
    this.exigirPermiso(solicitante);

    const actual = await this.servicios.buscarPorId(id);

    if (actual === null) {
      throw new ServicioPortalNoEncontradoError();
    }

    /*
      LA VERIFICACION VA ANTES DE TOCAR EL DISCO. `ImagenDeServicio.crear` lee la
      firma de los bytes; si no es PNG, JPEG ni WebP, lanza y no se ha escrito
      nada. El `fileFilter` de multer ya rechazo lo evidente, pero solo mirando el
      tipo que DECLARA el cliente — ver la cabecera del value object.
    */
    const imagen = ImagenDeServicio.crear(bytes);

    /*
      EL NOMBRE LO GENERA EL SERVIDOR. `randomUUID` y no el nombre recibido: ese
      nombre es texto arbitrario del cliente y concatenarlo a una carpeta es la
      via clasica de escribir fuera de ella.

      Se usa un UUID NUEVO en cada reemplazo, no el del servicio. Asi la ruta
      cambia, y eso invalida la cache del navegador y de cualquier proxy: con
      nombre fijo, el visitante seguiria viendo la foto anterior.
    */
    const nuevaRuta = await this.imagenes.guardar(
      imagen.nombreDeArchivo(randomUUID()),
      bytes,
    );

    const actualizado = await this.servicios.actualizar(id, {
      imagenUrl: nuevaRuta,
    });

    // Paso 4, el ultimo. `borrar` es idempotente y no lanza si ya no estaba.
    await this.imagenes.borrar(actual.imagenUrl);

    return actualizado;
  }

  /**
   * Retira la imagen sin borrar el servicio.
   *
   * Es lo que hace util la distincion `undefined` / `null` de `CambiosDelServicio`:
   * sin ella no habria forma de quitar una foto mala y dejar el texto.
   */
  async quitarImagen(
    id: string,
    solicitante: Solicitante,
  ): Promise<ServicioPortal> {
    this.exigirPermiso(solicitante);

    const actual = await this.servicios.buscarPorId(id);

    if (actual === null) {
      throw new ServicioPortalNoEncontradoError();
    }

    const actualizado = await this.servicios.actualizar(id, { imagenUrl: null });

    await this.imagenes.borrar(actual.imagenUrl);

    return actualizado;
  }

  /**
   * Borra el servicio y, con el, su archivo.
   *
   * EL ARCHIVO SE BORRA DESPUES DE LA FILA. Si se borrara antes y el DELETE
   * fallara, quedaria una fila publicada apuntando a una imagen inexistente. Al
   * reves, lo peor que queda es un archivo sin dueno.
   *
   * Y el borrado del archivo NO hace fallar la operacion: si `borrar` lanzara, el
   * servicio ya esta eliminado y devolver un error haria que recepcion lo
   * intentara otra vez sobre algo que ya no existe —un 404 confuso—. Se registra
   * y se sigue.
   */
  async eliminar(id: string, solicitante: Solicitante): Promise<void> {
    this.exigirPermiso(solicitante);

    const rutaHuerfana = await this.servicios.eliminar(id);

    try {
      await this.imagenes.borrar(rutaHuerfana);
    } catch (error) {
      this.logger.warn(
        `El servicio ${id} se elimino pero su imagen quedo en disco: ${rutaHuerfana}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * Defensa en profundidad: `RolesGuard` ya restringe los endpoints.
   *
   * Se repite porque la autorizacion a nivel de recurso es logica de negocio y
   * debe sostenerse aunque manana alguien reetiquete el controlador (ASVS
   * V4.1.3). No es ceremonia: el cierre de la fase 4 demostro que esta segunda
   * capa se rompe sola cuando dos operaciones comparten predicado, y lo
   * detectaron las pruebas de esta capa, no las del controlador.
   */
  private exigirPermiso(solicitante: Solicitante): void {
    if (!puedeGestionarElPortal(solicitante)) {
      throw new GestionDelPortalNoPermitidaError();
    }
  }
}

/**
 * La vitrina publica (`GET /servicios-portal`).
 *
 * CLASE APARTE, Y NO UN METODO MAS DE LA DE ARRIBA, precisamente porque es el
 * unico caso de uso del modulo que NO comprueba autorizacion. Mezclarlo con los
 * cinco que si la exigen pondria un metodo sin `exigirPermiso` en una clase donde
 * todos los demas lo llaman — y ese es el tipo de asimetria que se lee como un
 * olvido y que alguien «corrige» anadiendo la comprobacion, rompiendo la portada.
 *
 * Aqui la ausencia es visible y esta razonada en `visibilidad.ts`.
 *
 * FILTRA `activo = true` SIN ADMITIR PARAMETRO. No es que el filtro este
 * impuesto: es que no existe forma de pedir otra cosa. Un `?activo=false` en la
 * vitrina publica expondria los borradores de recepcion, y la unica manera de
 * garantizar que no ocurre es que el caso de uso no acepte el dato.
 */
@Injectable()
export class ListarVitrinaUseCase {
  constructor(
    @Inject(SERVICIO_PORTAL_REPOSITORY)
    private readonly servicios: ServicioPortalRepositoryPort,
  ) {}

  async ejecutar(): Promise<readonly ServicioPortal[]> {
    return this.servicios.listar({ soloActivos: true });
  }
}
