import { Injectable } from '@nestjs/common';
import {
  EstadoCita as EstadoCitaPrisma,
  Prisma,
  TipoMovimientoFinanciero,
} from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  CitaNoEncontradaError,
  ClaveDeIdempotenciaDeOtroUsuarioError,
  ConfirmacionDeReservaFueraDeEstadoError,
  ReferenciaDeCitaNoEncontradaError,
} from '../../domain/errors/citas.errors';
import {
  ConfirmacionDePagoPort,
  DatosConfirmacionDePago,
  ResultadoConfirmacion,
} from '../../domain/ports/confirmacion-de-pago.port';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';

/** Violacion de restriccion unica o de clave primaria (SQLSTATE 23505). */
const P2002_UNICO = 'P2002';
/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';

/**
 * La confirmacion de pago, en una sola transaccion (RN-06, RN-07).
 *
 * ES EL ADAPTADOR MAS DELICADO DEL MODULO, porque es el unico que escribe en dos
 * tablas de dominios distintos y porque de su atomicidad depende que un cobro no
 * se duplique.
 *
 * ESCRIBE EN `transacciones_financieras`, QUE ES DE OTRO MODULO. Es un
 * acoplamiento real y conviene nombrarlo en vez de disimularlo. Las alternativas
 * se descartaron por ser peores:
 *
 *   - Importar `TransaccionesModule` y llamar a su caso de uso: dos transacciones
 *     separadas, luego la ventana que RN-07 existe para cerrar.
 *   - Un puerto hacia Transacciones que acepte una transaccion de Prisma como
 *     parametro: filtraria `Prisma.TransactionClient` al dominio, que es
 *     exactamente el tipo que la arquitectura mantiene fuera.
 *
 * Lo que acota el riesgo de escribir ahi directamente es que la tabla se defiende
 * sola: es append-only por trigger —un UPDATE o DELETE sobre ella aborta con
 * 23001— y tiene CHECK de signo y de importe no nulo. No es una tabla que este
 * adaptador pueda corromper con un descuido; es una tabla que solo acepta
 * asientos bien formados.
 *
 * EL NIVEL DE AISLAMIENTO ES EL POR DEFECTO (READ COMMITTED) y basta, porque
 * ninguna de las tres escrituras depende de una lectura que pudiera cambiar: la
 * clave la protege su clave primaria, y el estado de la cita se filtra DENTRO del
 * propio UPDATE con `updateMany`. No hay anomalia de lectura que explotar porque
 * no hay decision tomada sobre una lectura previa.
 */
@Injectable()
export class PrismaConfirmacionDePagoRepository implements ConfirmacionDePagoPort {
  constructor(private readonly prisma: PrismaService) {}

  async buscarResultado(
    operacion: string,
    clave: string,
    usuarioId: string,
  ): Promise<ResultadoConfirmacion | null> {
    return this.buscarClave({ operacion, clave, usuarioId });
  }

  async confirmar(
    datos: DatosConfirmacionDePago,
  ): Promise<ResultadoConfirmacion> {
    /*
      LA REPETICION SE DETECTA FUERA DE LA TRANSACCION, Y ESO NO ES UNA FUGA.

      Es una consulta de atajo para el caso comun —el reintento de un cliente
      minutos despues— y evita abrir una transaccion para nada. Lo importante es
      que NO es la garantia: si dos peticiones simultaneas pasan las dos por aqui
      sin encontrar la clave, la que pierda la carrera chocara contra la clave
      primaria DENTRO de la transaccion y se tratara como repeticion igualmente.
      Esta lectura optimiza; el motor decide.
    */
    const previa = await this.buscarClave(datos);

    if (previa !== null) {
      return previa;
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        /*
          PRIMERA ESCRITURA: LA CLAVE. Y va primera a proposito.

          Si chocara, nada mas se ha escrito todavia: la transaccion aborta sin
          haber tocado el libro ni la cita. Ponerla al final dejaria que el cobro
          se asentara y el conflicto apareciera despues, obligando a confiar en el
          rollback para deshacer un asiento en una tabla que, por trigger, no
          admite que se deshaga nada... salvo precisamente por rollback. Funciona,
          pero depender de eso para la ruta normal seria frágil sin motivo.
        */
        await tx.claveIdempotencia.create({
          data: {
            operacion: datos.operacion,
            clave: datos.clave,
            usuarioId: datos.usuarioId,
            recursoId: datos.citaId,
          },
        });

        /*
          SEGUNDA: EL CAMBIO DE ESTADO, con el estado de origen EN EL `where`.

          `updateMany` y no `update`, y no es por el numero de filas: es para
          poder filtrar por `estado: RESERVADA` dentro de la sentencia. Con
          `update` habria que leer, comparar y escribir, y entre la lectura y la
          escritura cabe el barrido de expiracion. Asi el motor evalua la
          condicion en el momento de escribir, y si devuelve 0 filas es porque
          alguien se adelanto.

          Es el mismo patron que el barrido usa para ser idempotente, aplicado
          aqui para ser seguro frente a el.
        */
        const movidas = await tx.cita.updateMany({
          where: {
            id: datos.citaId,
            estado: EstadoCitaPrisma.RESERVADA,
          },
          data: {
            estado: datos.estadoDestino as EstadoCitaPrisma,
            precioConfirmado: new Prisma.Decimal(datos.precioConfirmado),
            adelantoConfirmado: new Prisma.Decimal(datos.adelantoConfirmado),
            pagoConfirmadoEn: new Date(),
          },
        });

        if (movidas.count === 0) {
          // Cero filas tiene dos causas y hay que distinguirlas, porque una es un
          // 404 y la otra un 409.
          const cita = await tx.cita.findUnique({
            where: { id: datos.citaId },
            select: { estado: true },
          });

          if (cita === null) {
            throw new CitaNoEncontradaError();
          }

          throw new ConfirmacionDeReservaFueraDeEstadoError(
            cita.estado as EstadoCita,
          );
        }

        /*
          TERCERA: EL ASIENTO, si hay importe que asentar.

          `citaId` lo vincula al acto que lo origina, que es lo que hace el ledger
          auditable: un cobro sin cita seria un ingreso sin causa.
        */
        let transaccionId: string | null = null;

        if (datos.montoAdelanto !== null) {
          const asiento = await tx.transaccionFinanciera.create({
            data: {
              pacienteId: datos.pacienteId,
              citaId: datos.citaId,
              tipoMovimiento: TipoMovimientoFinanciero.PAGO,
              monto: new Prisma.Decimal(datos.montoAdelanto),
              registradoPor: datos.usuarioId,
              transaccionCorregidaId: null,
            },
            select: { id: true },
          });

          transaccionId = asiento.id;
        }

        return {
          repetida: false,
          citaId: datos.citaId,
          transaccionId,
        };
      });
    } catch (error) {
      /*
        LA CARRERA PERDIDA SE RESUELVE RELEYENDO.

        Si el choque fue contra la clave primaria de `claves_idempotencia`, otra
        peticion con la misma clave gano. Se vuelve a consultar y se devuelve su
        resultado: desde fuera, las dos peticiones simultaneas ven lo mismo, que
        es lo que RN-07 promete. Si la relectura no encuentra nada —la ganadora
        aborto por otro motivo despues de insertar— se deja subir el error
        original en vez de inventar una respuesta.
      */
      if (this.esCodigoPrisma(error, P2002_UNICO)) {
        const ganadora = await this.buscarClave(datos);

        if (ganadora !== null) {
          return ganadora;
        }
      }

      if (this.esCodigoPrisma(error, P2003_FK)) {
        throw new ReferenciaDeCitaNoEncontradaError();
      }

      throw error;
    }
  }

  /**
   * ¿Esta clave ya se uso?
   *
   * Devuelve el resultado de la ejecucion original, o `null` si nunca se vio.
   *
   * COMPRUEBA EL USUARIO, y esa comprobacion es la que cierra la fuga que deja la
   * forma de la clave primaria. `@@id([operacion, clave])` no incluye
   * `usuario_id`: sin este `if`, quien acertara la clave de otro recibiria el
   * `recurso_id` —el UUID de una cita ajena— como si fuera su propia repeticion.
   * Ver `ClaveDeIdempotenciaDeOtroUsuarioError`.
   */
  private async buscarClave(datos: {
    readonly operacion: string;
    readonly clave: string;
    readonly usuarioId: string;
    readonly citaId?: string;
  }): Promise<ResultadoConfirmacion | null> {
    const fila = await this.prisma.claveIdempotencia.findUnique({
      where: {
        operacion_clave: {
          operacion: datos.operacion,
          clave: datos.clave,
        },
      },
      select: { usuarioId: true, recursoId: true },
    });

    if (fila === null) {
      return null;
    }

    if (fila.usuarioId !== datos.usuarioId) {
      throw new ClaveDeIdempotenciaDeOtroUsuarioError();
    }

    /*
      EL ASIENTO DE LA EJECUCION ORIGINAL SE BUSCA, no se guarda en la clave.

      `claves_idempotencia` tiene un solo `recurso_id`, y aqui hay dos recursos:
      la cita y el asiento. Se guarda la cita —es el recurso que el cliente pidio
      cambiar— y el asiento se recupera por su vinculo con ella. Ensanchar la
      tabla para guardar los dos habria sido una migracion estructural para un
      dato derivable.
    */
    const asiento =
      fila.recursoId === null
        ? null
        : await this.prisma.transaccionFinanciera.findFirst({
            where: {
              citaId: fila.recursoId,
              tipoMovimiento: TipoMovimientoFinanciero.PAGO,
            },
            orderBy: { registradoEn: 'asc' },
            select: { id: true },
          });

    return {
      repetida: true,
      /*
        `recurso_id` es nullable en la tabla, pero esta operacion SIEMPRE lo
        escribe, asi que en la practica nunca es null aqui.

        Si lo fuera —una fila escrita por una version anterior, o por otra
        operacion que reutilizara el nombre— se devuelve cadena vacia en vez de
        inventar un identificador: un UUID fabricado apuntaria a una cita que no
        es, y el cliente actuaria sobre ella.
      */
      citaId: fila.recursoId ?? datos.citaId ?? '',
      transaccionId: asiento?.id ?? null,
    };
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
