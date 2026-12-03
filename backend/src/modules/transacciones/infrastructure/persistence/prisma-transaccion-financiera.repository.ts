import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TransaccionFinanciera as TransaccionPrisma,
  TipoMovimientoFinanciero as TipoPrisma,
} from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosNuevaTransaccion,
  TransaccionFinanciera,
} from '../../domain/entities/transaccion-financiera.entity';
import {
  MutacionDeLedgerDenegadaError,
  ReferenciaDeTransaccionNoEncontradaError,
} from '../../domain/errors/transacciones.errors';
import {
  CriteriosListadoTransacciones,
  TransaccionFinancieraRepositoryPort,
} from '../../domain/ports/transaccion-financiera.repository.port';
import { MontoMovimiento } from '../../domain/value-objects/monto-movimiento.vo';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';

/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';

/**
 * SQLSTATE de `restrict_violation`.
 *
 * Lo emiten `trg_bloquear_update_ledger` y `trg_bloquear_truncate_ledger` con
 * ERRCODE explicito. Sin ese ERRCODE, PL/pgSQL emitiria P0001
 * (raise_exception), el mismo codigo generico que cualquier otra excepcion, y
 * esta traduccion seria imposible: el error llegaria como un 500 indistinguible
 * de un fallo de conexion.
 */
const SQLSTATE_RESTRICT = '23001';
const MARCA_LEDGER = 'ledger inmutable';

/**
 * Adaptador de persistencia del ledger financiero con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Ademas del mapeo fila <->
 * entidad carga con dos responsabilidades propias:
 *
 *   1. LA FRONTERA DEL DINERO. El dominio trabaja en centavos enteros con signo
 *      (`MontoMovimiento`) y la columna es DECIMAL(10,2). La conversion ocurre
 *      aqui y SIEMPRE a traves de cadenas decimales, nunca de `number`: pasar
 *      por un flotante aunque fuera un instante reintroduciria el error de
 *      redondeo que el value object existe para evitar. En un ledger inmutable
 *      ese centavo perdido no se puede corregir despues.
 *
 *   2. LA TRADUCCION DEL 23001. Ver `traducir`.
 *
 * NO IMPLEMENTA NI `actualizar` NI `eliminar`, porque el puerto no los declara.
 * Ver la nota al pie de transaccion-financiera.repository.port.ts.
 */
@Injectable()
export class PrismaTransaccionFinancieraRepository
  implements TransaccionFinancieraRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async registrar(
    datos: DatosNuevaTransaccion,
  ): Promise<TransaccionFinanciera> {
    try {
      const fila = await this.prisma.transaccionFinanciera.create({
        data: {
          pacienteId: datos.pacienteId,
          citaId: datos.citaId,
          tipoMovimiento: datos.tipoMovimiento as TipoPrisma,
          monto: this.aDecimal(datos.monto),
          registradoPor: datos.registradoPor,
          transaccionCorregidaId: datos.transaccionCorregidaId,
          // `registrado_en` no se envia: lo pone el DEFAULT now() de la columna.
          // Es deliberado —la marca de tiempo del asiento la fija el motor, no
          // el reloj del proceso que la escribe—, y en un ledger probatorio esa
          // diferencia importa: un servidor con la hora mal configurada no puede
          // fechar movimientos en el pasado.
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      throw this.traducir(error);
    }
  }

  async buscarPorId(id: string): Promise<TransaccionFinanciera | null> {
    const fila = await this.prisma.transaccionFinanciera.findUnique({
      where: { id },
    });

    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoTransacciones,
  ): Promise<PaginaDe<TransaccionFinanciera>> {
    const where: Prisma.TransaccionFinancieraWhereInput = {};

    if (criterios.pacienteId !== undefined) {
      where.pacienteId = criterios.pacienteId;
    }
    if (criterios.citaId !== undefined) {
      where.citaId = { in: await this.cadenaDeReprogramacion(criterios.citaId) };
    }
    if (criterios.tipoMovimiento !== undefined) {
      where.tipoMovimiento = criterios.tipoMovimiento as TipoPrisma;
    }

    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, registrar un asiento entre ambas consultas devolveria un `total`
    // que no corresponde a las filas servidas.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.transaccionFinanciera.count({ where }),
      this.prisma.transaccionFinanciera.findMany({
        where,
        skip: saltar,
        take: criterios.tamanoPagina,
        // Cronologico inverso: lo ultimo movido es lo que interesa primero. El
        // id desempata los registrados en el mismo instante para que la
        // paginacion sea estable; sin un ORDER BY total, PostgreSQL no garantiza
        // el mismo orden entre paginas y una fila podria repetirse o
        // desaparecer. En un extracto contable eso significa un movimiento que
        // se cuenta dos veces o uno que nadie ve.
        orderBy: [{ registradoEn: 'desc' }, { id: 'desc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  /**
   * MontoMovimiento -> DECIMAL(10,2), pasando por cadena.
   *
   * `new Prisma.Decimal(numero)` seria mas corto y estaria mal: convertir los
   * centavos a `number` reintroduce el flotante que el value object evita.
   */
  private aDecimal(monto: MontoMovimiento): Prisma.Decimal {
    return new Prisma.Decimal(monto.aCadenaDecimal());
  }

  /**
   * DECIMAL(10,2) -> MontoMovimiento, tambien por cadena.
   *
   * `toFixed(2)` sobre el Decimal de Prisma devuelve el texto exacto con dos
   * decimales, incluido el signo. Usar `.toNumber()` volveria a pasar por un
   * flotante.
   */
  private aMonto(decimal: Prisma.Decimal): MontoMovimiento {
    return MontoMovimiento.desdePersistencia(decimal.toFixed(2));
  }

  /**
   * Traduce los errores del motor a errores de dominio.
   *
   * Si no reconoce el error lo devuelve tal cual: un 500 honesto es mejor que un
   * 409 con el mensaje equivocado.
   *
   * SOBRE EL 23001. Esta rama no deberia dispararse nunca desde esta clase: el
   * puerto no declara mutaciones y no hay codigo aqui que haga UPDATE o DELETE
   * sobre la tabla. Se traduce igualmente porque el dia que alguien anada una
   * ruta que lo intente, el fallo debe llegar explicado —"el ledger es
   * inmutable, registre un AJUSTE"— y no como un 500 opaco que se investiga
   * durante una hora.
   *
   * Es tambien la unica traduccion del sistema que documenta una garantia que NO
   * depende de este codigo: la da el trigger, y seguiria dandola con esta clase
   * borrada.
   *
   * SOBRE LOS CHECK (23514) —`monto <> 0` y `chk_ajuste_referencia_origen`—, que
   * deliberadamente NO se traducen. El dominio ya rechaza ambos casos antes de
   * llegar al motor: MontoMovimiento prohibe el cero y `exigirCoherencia` exige
   * el origen del AJUSTE. Para que el motor vea una violacion de esos CHECK
   * tiene que haber un bug en alguna ruta que escriba saltandose el dominio.
   * Traducirlo daria un 4xx que le diria al cliente que corrija una peticion
   * probablemente correcta, y enterraria el fallo entre los errores de
   * validacion rutinarios. Es el mismo criterio que aplica Presupuestos, y el
   * mismo error que cometi y corregi alli al mapear 23514 a un 404.
   */
  private traducir(error: unknown): unknown {
    if (this.coincide(error, SQLSTATE_RESTRICT, MARCA_LEDGER)) {
      return new MutacionDeLedgerDenegadaError();
    }

    if (this.esCodigoPrisma(error, P2003_FK)) {
      return new ReferenciaDeTransaccionNoEncontradaError();
    }

    return error;
  }

  /**
   * ¿El texto del error lleva a la vez el SQLSTATE y la marca esperada?
   *
   * Exigir las DOS marcas evita dos falsos positivos distintos, igual que en la
   * deteccion del EXCLUDE en Citas y la del ledger clinico en Fichas: confundirlo
   * con otra restriccion que comparta SQLSTATE, y que una cadena de datos del
   * usuario que contenga '23001' dispare la traduccion.
   */
  private coincide(error: unknown, sqlstate: string, marca: string): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    // Se concatena el mensaje con `meta` porque el conector deja el texto del
    // motor en uno u otro sitio segun la version y el tipo de error.
    const conMeta = error as Error & { meta?: unknown };
    const texto = `${error.message} ${JSON.stringify(conMeta.meta ?? '')}`;

    return texto.includes(sqlstate) && texto.includes(marca);
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Usa `reconstituir` y `desdePersistencia`: la lectura NO revalida. En este
   * modulo la razon es mas fuerte que en los demas —una fila del ledger no se
   * puede reescribir para adaptarla a una regla nueva, asi que validar al leer
   * la volveria inaccesible para siempre—.
   */
  /**
   * La cita y sus antecesoras por reprogramacion, recorriendo `cita_origen_id`
   * hacia atras. Como mucho tres filas: `chk_limite_reprogramaciones` corta la
   * cadena en dos saltos. Una cita inexistente devuelve solo su propio id, y el
   * filtro sale vacio como antes.
   *
   * EL DINERO NO SE MUEVE: no se escribe ningun asiento al reprogramar (ver
   * `reprogramaciones.errors.ts`). Se lee siguiendo la cadena, que es para lo
   * que la fase 1 creo la columna.
   */
  private async cadenaDeReprogramacion(citaId: string): Promise<string[]> {
    const filas = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE cadena AS (
        SELECT id, cita_origen_id FROM citas WHERE id = ${citaId}::uuid
        UNION ALL
        SELECT c.id, c.cita_origen_id
        FROM citas c
        JOIN cadena ON c.id = cadena.cita_origen_id
      )
      SELECT id::text AS id FROM cadena`;

    return filas.length === 0 ? [citaId] : filas.map((fila) => fila.id);
  }

  private aDominio(fila: TransaccionPrisma): TransaccionFinanciera {
    return TransaccionFinanciera.reconstituir({
      id: fila.id,
      pacienteId: fila.pacienteId,
      citaId: fila.citaId,
      tipoMovimiento: TipoMovimientoFinanciero[fila.tipoMovimiento],
      monto: this.aMonto(fila.monto),
      registradoPor: fila.registradoPor,
      registradoEn: fila.registradoEn,
      transaccionCorregidaId: fila.transaccionCorregidaId,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
