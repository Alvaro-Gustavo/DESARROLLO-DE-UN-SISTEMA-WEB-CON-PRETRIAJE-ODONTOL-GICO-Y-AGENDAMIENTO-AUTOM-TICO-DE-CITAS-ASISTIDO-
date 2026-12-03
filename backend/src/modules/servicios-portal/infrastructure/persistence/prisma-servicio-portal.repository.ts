import { Injectable } from '@nestjs/common';
import { Prisma, ServicioPortal as ServicioPortalPrisma } from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  CambiosDelServicio,
  DatosNuevoServicio,
  ServicioPortal,
} from '../../domain/entities/servicio-portal.entity';
import { ServicioPortalNoEncontradoError } from '../../domain/errors/servicios-portal.errors';
import {
  CriteriosDeVitrina,
  ServicioPortalRepositoryPort,
} from '../../domain/ports/servicio-portal.repository.port';

/** La fila a actualizar o borrar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';

/**
 * Adaptador de persistencia del contenido del portal.
 *
 * Unica clase del modulo que conoce @prisma/client.
 *
 * NO TRADUCE NINGUN ERROR DE RESTRICCION, a diferencia de los demas adaptadores
 * del sistema, y la ausencia es deliberada: los cinco CHECK de la tabla
 * —titulos no vacios, orden no negativo, imagen local— duplican reglas que la
 * entidad y los DTO ya aplican antes. Si uno de ellos se disparara significaria
 * que una validacion de la aplicacion falla, y eso debe salir como un 500
 * ruidoso, no disfrazado de 400. Un CHECK que se dispara por una ruta normal es
 * un defecto nuestro, no un error del cliente.
 *
 * Lo unico que se traduce es P2025, que si es un caso legitimo: dos
 * recepcionistas con el panel abierto, una borra y la otra edita.
 */
@Injectable()
export class PrismaServicioPortalRepository
  implements ServicioPortalRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  /**
   * La vitrina.
   *
   * `orderBy` CON DOS CLAVES y en este orden exacto: `orden` decide la posicion
   * editorial y `titulo` desempata, porque `orden` no es unico. Sin el segundo
   * criterio, dos tarjetas con el mismo `orden` saldrian en el orden que el motor
   * decidiera en cada consulta — y la vitrina cambiaria de forma al recargar, sin
   * que nadie hubiera tocado nada.
   *
   * El indice `idx_servicios_portal_vitrina (activo, orden, titulo)` esta
   * construido para exactamente esta consulta: filtra y ordena en una pasada, sin
   * ordenacion en memoria.
   */
  async listar(
    criterios: CriteriosDeVitrina,
  ): Promise<readonly ServicioPortal[]> {
    const filas = await this.prisma.servicioPortal.findMany({
      where: criterios.soloActivos === true ? { activo: true } : {},
      orderBy: [{ orden: 'asc' }, { titulo: 'asc' }],
    });

    return filas.map((fila) => this.aDominio(fila));
  }

  async buscarPorId(id: string): Promise<ServicioPortal | null> {
    const fila = await this.prisma.servicioPortal.findUnique({ where: { id } });

    return fila === null ? null : this.aDominio(fila);
  }

  async crear(datos: DatosNuevoServicio): Promise<ServicioPortal> {
    const fila = await this.prisma.servicioPortal.create({
      data: {
        titulo: datos.titulo,
        descripcionCorta: datos.descripcionCorta,
        descripcionLarga: datos.descripcionLarga,
        imagenUrl: datos.imagenUrl ?? null,
        orden: datos.orden ?? 0,
        activo: datos.activo ?? true,
      },
    });

    return this.aDominio(fila);
  }

  /**
   * Escribe SOLO las claves presentes en `cambios`.
   *
   * El objeto se construye con propagacion condicional y no con `??`, y la
   * diferencia es la que hace correcta la edicion concurrente: `{ titulo:
   * cambios.titulo ?? actual.titulo }` reescribiria el titulo con el valor que
   * esta pantalla leyo al abrirse, revirtiendo lo que otra recepcionista acabara
   * de guardar. Omitiendo la clave, el motor no toca esa columna.
   *
   * `imagenUrl` es el unico campo donde `null` es un valor con significado
   * —retirar la foto— y por eso se compara contra `undefined`, no con un
   * booleano.
   */
  async actualizar(
    id: string,
    cambios: CambiosDelServicio,
  ): Promise<ServicioPortal> {
    const datos: Prisma.ServicioPortalUpdateInput = {
      ...(cambios.titulo !== undefined ? { titulo: cambios.titulo } : {}),
      ...(cambios.descripcionCorta !== undefined
        ? { descripcionCorta: cambios.descripcionCorta }
        : {}),
      ...(cambios.descripcionLarga !== undefined
        ? { descripcionLarga: cambios.descripcionLarga }
        : {}),
      ...(cambios.imagenUrl !== undefined ? { imagenUrl: cambios.imagenUrl } : {}),
      ...(cambios.orden !== undefined ? { orden: cambios.orden } : {}),
      ...(cambios.activo !== undefined ? { activo: cambios.activo } : {}),
    };

    try {
      const fila = await this.prisma.servicioPortal.update({
        where: { id },
        data: datos,
      });

      return this.aDominio(fila);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === P2025_NO_ENCONTRADO
      ) {
        throw new ServicioPortalNoEncontradoError();
      }
      throw error;
    }
  }

  /**
   * Borra la fila y devuelve la ruta de su imagen.
   *
   * SE LEE ANTES DE BORRAR, en lugar de usar el `delete` que devuelve la fila
   * eliminada... que es justo lo que hace: `delete` de Prisma SI devuelve la fila.
   * Se aprovecha, y asi no hacen falta dos viajes al motor.
   */
  async eliminar(id: string): Promise<string | null> {
    try {
      const borrada = await this.prisma.servicioPortal.delete({
        where: { id },
        select: { imagenUrl: true },
      });

      return borrada.imagenUrl;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === P2025_NO_ENCONTRADO
      ) {
        throw new ServicioPortalNoEncontradoError();
      }
      throw error;
    }
  }

  /**
   * Fila -> entidad. Usa `reconstituir`: la lectura NO revalida.
   *
   * Una fila escrita cuando el limite de la descripcion larga era otro tiene que
   * poder leerse, o endurecer una regla volveria ilegible —e imposible de
   * corregir— el contenido ya publicado.
   */
  private aDominio(fila: ServicioPortalPrisma): ServicioPortal {
    return ServicioPortal.reconstituir({
      id: fila.id,
      titulo: fila.titulo,
      descripcionCorta: fila.descripcionCorta,
      descripcionLarga: fila.descripcionLarga,
      imagenUrl: fila.imagenUrl,
      orden: fila.orden,
      activo: fila.activo,
      creadoEn: fila.creadoEn,
      actualizadoEn: fila.actualizadoEn,
    });
  }
}
