import { Injectable } from '@nestjs/common';
import { Prisma, TipoTratamiento as TipoTratamientoPrisma } from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosNuevoTipoTratamiento,
  TipoTratamiento,
} from '../../domain/entities/tipo-tratamiento.entity';
import {
  DoctorDelCatalogoNoEncontradoError,
  NombreDeTratamientoDuplicadoError,
  TipoTratamientoNoEncontradoError,
} from '../../domain/errors/tipos-tratamiento.errors';
import {
  CriteriosListadoTiposTratamiento,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import { DuracionTratamiento } from '../../domain/value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from '../../domain/value-objects/nombre-tratamiento.vo';

/** Violacion de restriccion UNIQUE (SQLSTATE 23505). */
const P2002_UNIQUE = 'P2002';
/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';
/** La fila a actualizar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';

/**
 * Adaptador de persistencia del catalogo con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Ademas del mapeo fila <->
 * entidad carga con dos responsabilidades propias:
 *
 *   1. LA FRONTERA DEL DINERO. El dominio trabaja en centavos enteros (`Dinero`)
 *      y la columna es DECIMAL(10,2). La conversion ocurre aqui y SIEMPRE a
 *      traves de cadenas decimales, nunca de `number`: pasar por un flotante
 *      aunque fuera un instante reintroduciria el error de redondeo que todo el
 *      value object existe para evitar. Es la misma frontera que cruza
 *      Presupuestos, y tiene que comportarse igual porque el precio de aqui se
 *      copia alli.
 *
 *   2. LA TRADUCCION DE LA CLAVE UNICA. `@@unique([doctorId, nombre])` es la
 *      regla de negocio del modulo expresada en el motor, y su violacion tiene
 *      que llegar al cliente como un 409 con sentido, no como un 500.
 */
@Injectable()
export class PrismaTipoTratamientoRepository
  implements TipoTratamientoRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async crear(datos: DatosNuevoTipoTratamiento): Promise<TipoTratamiento> {
    try {
      const fila = await this.prisma.tipoTratamiento.create({
        data: {
          doctorId: datos.doctorId,
          nombre: datos.nombre.valor,
          precioBase: this.aDecimal(datos.precioBase),
          duracionMinutos: datos.duracion.minutos,
          descripcion: datos.descripcion,
          // `activo` no se envia: lo pone el DEFAULT true de la columna. Un
          // tratamiento nace ofertable; retirarlo es una operacion posterior.
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      throw this.traducir(error, datos.nombre.valor);
    }
  }

  async buscarPorId(id: string): Promise<TipoTratamiento | null> {
    const fila = await this.prisma.tipoTratamiento.findUnique({
      where: { id },
    });

    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoTiposTratamiento,
  ): Promise<PaginaDe<TipoTratamiento>> {
    const where: Prisma.TipoTratamientoWhereInput = {};

    if (criterios.doctorId !== undefined) {
      where.doctorId = criterios.doctorId;
    }
    // Se compara contra `undefined` y no con un `if (criterios.activo)`: este
    // filtro tiene TRES estados y `false` es uno de ellos. Una comprobacion de
    // veracidad trataria "solo los retirados" como "sin filtro" y devolveria el
    // catalogo entero, que es justo lo contrario de lo que se pidio.
    if (criterios.activo !== undefined) {
      where.activo = criterios.activo;
    }

    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, dar de alta un tratamiento entre ambas consultas devolveria un
    // `total` que no corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.tipoTratamiento.count({ where }),
      this.prisma.tipoTratamiento.findMany({
        where,
        skip: saltar,
        take: criterios.tamanoPagina,
        // Alfabetico por nombre: un catalogo se lee buscando un tratamiento
        // concreto, no viendo cual se creo antes. Es la diferencia con los
        // listados cronologicos de Citas y Presupuestos, donde lo ultimo es lo
        // que interesa.
        //
        // El id desempata para que la paginacion sea estable: dos doctores
        // pueden tener el mismo nombre en su catalogo —la clave unica es por
        // doctor— y sin un ORDER BY total PostgreSQL no garantiza el mismo orden
        // entre paginas, de modo que una fila podria repetirse o desaparecer.
        orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async actualizar(tipo: TipoTratamiento): Promise<TipoTratamiento> {
    try {
      const fila = await this.prisma.tipoTratamiento.update({
        where: { id: tipo.id },
        // SOLO los cuatro campos mutables. NUNCA `doctorId`: volcarlo permitiria
        // mover una linea del catalogo —con sus citas y presupuestos colgando—
        // de un odontologo a otro. La entidad ya lo impide al no aceptarlo en
        // `actualizar`; aqui se vuelve a impedir porque es la ultima frontera
        // antes del SQL.
        data: {
          nombre: tipo.nombre.valor,
          precioBase: this.aDecimal(tipo.precioBase),
          duracionMinutos: tipo.duracion.minutos,
          activo: tipo.activo,
          descripcion: tipo.descripcion,
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new TipoTratamientoNoEncontradoError();
      }
      throw this.traducir(error, tipo.nombre.valor);
    }
  }

  async actualizarImagen(
    id: string,
    imagenUrl: string | null,
  ): Promise<TipoTratamiento> {
    try {
      const fila = await this.prisma.tipoTratamiento.update({
        where: { id },
        data: { imagenUrl },
      });

      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new TipoTratamientoNoEncontradoError();
      }
      throw error;
    }
  }

  /**
   * Dinero -> DECIMAL(10,2), pasando por cadena.
   *
   * `new Prisma.Decimal(numero)` seria mas corto y estaria mal: convertir los
   * centavos a `number` para construir el Decimal reintroduce exactamente el
   * flotante que el value object evita.
   */
  private aDecimal(dinero: Dinero): Prisma.Decimal {
    return new Prisma.Decimal(dinero.aCadenaDecimal());
  }

  /**
   * Traduce los errores del motor a errores de dominio.
   *
   * Si no reconoce el error lo devuelve tal cual. Un 500 honesto es mejor que un
   * 409 con el mensaje equivocado.
   */
  private traducir(error: unknown, nombre: string): unknown {
    if (this.esCodigoPrisma(error, P2002_UNIQUE)) {
      // Es la regla de negocio del modulo hablando por boca del motor: ese
      // doctor ya tiene un tratamiento con ese nombre.
      return new NombreDeTratamientoDuplicadoError(nombre);
    }

    if (this.esCodigoPrisma(error, P2003_FK)) {
      return new DoctorDelCatalogoNoEncontradoError();
    }

    return error;
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Usa `reconstituir` y los constructores `desdePersistencia`: la lectura NO
   * revalida. Una fila escrita bajo una version anterior de las reglas —una
   * duracion por encima del techo que hoy se admite, un nombre mas largo que el
   * minimo actual— tiene que poder leerse. Si no, endurecer una regla dejaria
   * ilegibles no solo el catalogo, sino las citas y presupuestos que lo
   * referencian.
   */
  private aDominio(fila: TipoTratamientoPrisma): TipoTratamiento {
    return TipoTratamiento.reconstituir({
      id: fila.id,
      doctorId: fila.doctorId,
      nombre: NombreTratamiento.desdePersistencia(fila.nombre),
      // `toFixed(2)` sobre el Decimal de Prisma devuelve el texto exacto con dos
      // decimales. `.toNumber()` volveria a pasar por un flotante.
      precioBase: Dinero.desdePersistencia(fila.precioBase.toFixed(2)),
      duracion: DuracionTratamiento.desdePersistencia(fila.duracionMinutos),
      activo: fila.activo,
      imagenUrl: fila.imagenUrl,
      descripcion: fila.descripcion,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
