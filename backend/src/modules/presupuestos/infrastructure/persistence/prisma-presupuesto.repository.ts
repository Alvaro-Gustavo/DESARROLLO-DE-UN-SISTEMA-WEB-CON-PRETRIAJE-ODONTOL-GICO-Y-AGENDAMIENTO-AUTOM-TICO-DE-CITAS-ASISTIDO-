import { Injectable } from '@nestjs/common';
import {
  EstadoPresupuesto as EstadoPresupuestoPrisma,
  Prisma,
  Presupuesto as PresupuestoPrisma,
  PresupuestoItem as PresupuestoItemPrisma,
} from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { PresupuestoItem } from '../../domain/entities/presupuesto-item.entity';
import {
  DatosNuevoPresupuesto,
  Presupuesto,
} from '../../domain/entities/presupuesto.entity';
import {
  PresupuestoNoEncontradoError,
  ReferenciaDePresupuestoNoEncontradaError,
} from '../../domain/errors/presupuestos.errors';
import {
  CriteriosListadoPresupuestos,
  PresupuestoRepositoryPort,
} from '../../domain/ports/presupuesto.repository.port';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { EstadoPresupuesto } from '../../domain/value-objects/estado-presupuesto.vo';

/** La fila a actualizar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';
/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';

/** Fila con sus lineas cargadas, que es la unica forma util de leer un presupuesto. */
type FilaConItems = PresupuestoPrisma & { items: PresupuestoItemPrisma[] };

/**
 * Adaptador de persistencia de Presupuestos con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Ademas del mapeo fila <->
 * entidad carga con dos responsabilidades propias:
 *
 *   1. LA FRONTERA DEL DINERO. El dominio trabaja en centavos enteros (`Dinero`)
 *      y la columna es DECIMAL(10,2). La conversion ocurre aqui y SIEMPRE a
 *      traves de cadenas decimales, nunca de `number`: pasar por un flotante
 *      aunque fuera un instante reintroduciria el error de redondeo que todo el
 *      value object existe para evitar.
 *
 *   2. LA ATOMICIDAD de la creacion. Ver `crear`.
 */
@Injectable()
export class PrismaPresupuestoRepository implements PresupuestoRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Crea la cabecera y sus lineas en UNA SOLA TRANSACCION.
   *
   * Se usa un nested write (`items: { create: [...] }`) y no dos llamadas
   * sueltas. Prisma garantiza por contrato que una escritura anidada se ejecuta
   * dentro de una transaccion implicita: o entran la cabecera y todas las
   * lineas, o no entra ninguna.
   *
   * POR QUE IMPORTA MAS DE LO QUE PARECE. El total de un presupuesto se calcula
   * sumando sus lineas. Si la cabecera se escribiera y las lineas fallaran,
   * quedaria una fila que el motor considera perfectamente valida —cumple todas
   * sus restricciones— y que representa una oferta de importe CERO. Y como
   * `presupuestos` no es un ledger, nada impediria que alguien la enviara al
   * paciente.
   *
   * El caso concreto que esto cierra: un `tipo_tratamiento_id` inexistente en la
   * tercera linea de cinco. Sin atomicidad, las dos primeras ya estarian
   * escritas.
   */
  async crear(datos: DatosNuevoPresupuesto): Promise<Presupuesto> {
    try {
      const fila = await this.prisma.presupuesto.create({
        data: {
          pacienteId: datos.pacienteId,
          doctorId: datos.doctorId,
          // `estado` no se envia: lo pone el DEFAULT 'BORRADOR' de la columna.
          // `fecha_vencimiento` tampoco: se fija al ENVIAR, porque un borrador
          // no se ha ofrecido a nadie y no puede caducar.
          items: {
            create: datos.items.map((item) => ({
              tipoTratamientoId: item.tipoTratamientoId,
              cantidad: item.cantidad,
              precioUnitario: this.aDecimal(item.precioUnitario),
            })),
          },
        },
        include: { items: true },
      });

      return this.aDominio(fila);
    } catch (error) {
      throw this.traducir(error);
    }
  }

  async buscarPorId(id: string): Promise<Presupuesto | null> {
    const fila = await this.prisma.presupuesto.findUnique({
      where: { id },
      include: { items: true },
    });

    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoPresupuestos,
  ): Promise<PaginaDe<Presupuesto>> {
    const where: Prisma.PresupuestoWhereInput = {};

    if (criterios.pacienteId !== undefined) {
      where.pacienteId = criterios.pacienteId;
    }
    if (criterios.doctorId !== undefined) {
      where.doctorId = criterios.doctorId;
    }
    if (criterios.estado !== undefined) {
      // Filtra por el estado ALMACENADO. VENCIDO nunca esta en la columna —se
      // deriva del reloj al leer—, asi que pedirlo devuelve una pagina vacia.
      // La limitacion queda explicada en ListarPresupuestosUseCase.
      where.estado = criterios.estado as EstadoPresupuestoPrisma;
    }

    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, crear un presupuesto entre ambas consultas devolveria un `total`
    // que no corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.presupuesto.count({ where }),
      this.prisma.presupuesto.findMany({
        where,
        include: { items: true },
        skip: saltar,
        take: criterios.tamanoPagina,
        // Cronologico inverso: lo ultimo ofrecido es lo que interesa primero. El
        // id desempata los creados en el mismo instante para que la paginacion
        // sea estable; sin un ORDER BY total, PostgreSQL no garantiza el mismo
        // orden entre paginas y una fila podria repetirse o desaparecer.
        orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async actualizarEstado(presupuesto: Presupuesto): Promise<Presupuesto> {
    try {
      const fila = await this.prisma.presupuesto.update({
        where: { id: presupuesto.id },
        // SOLO el estado y la vigencia. Nunca las lineas ni las claves
        // foraneas: volcar la entidad entera dejaria que una instancia leida
        // hace rato reescribiera los items con precios obsoletos, o borrara
        // lineas anadidas por otra peticion, al cambiar un simple estado.
        data: {
          estado: presupuesto.estado as EstadoPresupuestoPrisma,
          fechaVencimiento: presupuesto.fechaVencimiento,
        },
        include: { items: true },
      });

      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new PresupuestoNoEncontradoError();
      }
      throw this.traducir(error);
    }
  }

  /**
   * Dinero -> DECIMAL(10,2), pasando por cadena.
   *
   * `new Prisma.Decimal(numero)` seria mas corto y estaria mal: convertir los
   * centavos a `number` para construir el Decimal reintroduce exactamente el
   * flotante que el value object evita. La cadena '150.00' no tiene ese problema.
   */
  private aDecimal(dinero: Dinero): Prisma.Decimal {
    return new Prisma.Decimal(dinero.aCadenaDecimal());
  }

  /**
   * DECIMAL(10,2) -> Dinero, tambien por cadena.
   *
   * `toFixed(2)` sobre el Decimal de Prisma devuelve el texto exacto con dos
   * decimales. Usar `.toNumber()` volveria a pasar por un flotante.
   */
  private aDinero(decimal: Prisma.Decimal): Dinero {
    return Dinero.desdePersistencia(decimal.toFixed(2));
  }

  /**
   * Traduce los errores del motor a errores de dominio.
   *
   * Si no reconoce el error lo devuelve tal cual. Un 500 honesto es mejor que un
   * 409 con el mensaje equivocado.
   */
  private traducir(error: unknown): unknown {
    if (this.esCodigoPrisma(error, P2003_FK)) {
      return new ReferenciaDePresupuestoNoEncontradaError();
    }

    // Los CHECK `cantidad > 0` y `precio_unitario >= 0` (SQLSTATE 23514) NO se
    // traducen a un error de negocio, y la omision es deliberada.
    //
    // El dominio ya rechaza ambos casos: Dinero prohibe importes negativos y
    // PresupuestoItem.exigirCantidadValida prohibe cantidades menores que uno.
    // Para que el motor llegue a ver una violacion de esos CHECK, alguna ruta
    // tiene que haber escrito saltandose el dominio — es decir, tiene que haber
    // un bug.
    //
    // Traducirlo daria un 4xx, que le diria al cliente que corrija una peticion
    // que probablemente era correcta, y enterraria el fallo entre los errores de
    // validacion rutinarios. Dejarlo pasar produce un 500 y una entrada de log
    // con su traceId, que es lo que un bug merece. Es el mismo criterio que
    // aplica ContenidoClinicoCorruptoError en Fichas Clinicas.

    return error;
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Usa `reconstituir` y `desdePersistencia`: la lectura NO revalida. Una fila
   * escrita bajo una version anterior de las reglas —un importe por encima del
   * techo que hoy se admite— tiene que poder leerse, o endurecer una regla
   * volveria ilegibles presupuestos ya emitidos.
   *
   * Las lineas se ordenan por id para que el presupuesto se sirva siempre igual:
   * sin ORDER BY, PostgreSQL puede devolverlas en cualquier orden y el cliente
   * veria las mismas lineas barajadas entre peticiones.
   */
  private aDominio(fila: FilaConItems): Presupuesto {
    const items = [...fila.items]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((item) =>
        PresupuestoItem.reconstituir({
          id: item.id,
          presupuestoId: item.presupuestoId,
          tipoTratamientoId: item.tipoTratamientoId,
          cantidad: item.cantidad,
          precioUnitario: this.aDinero(item.precioUnitario),
        }),
      );

    return Presupuesto.reconstituir({
      id: fila.id,
      pacienteId: fila.pacienteId,
      doctorId: fila.doctorId,
      estado: EstadoPresupuesto[fila.estado],
      fechaVencimiento: fila.fechaVencimiento,
      creadoEn: fila.creadoEn,
      items,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
