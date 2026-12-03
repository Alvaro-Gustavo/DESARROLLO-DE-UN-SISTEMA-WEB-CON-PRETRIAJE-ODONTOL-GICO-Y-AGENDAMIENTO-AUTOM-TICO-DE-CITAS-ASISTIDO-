import { Inject, Injectable } from '@nestjs/common';
import {
  EstadoPiezaDental as EstadoPiezaPrisma,
  FichaClinica as FichaClinicaPrisma,
  OdontogramaPieza as OdontogramaPiezaPrisma,
  Prisma,
} from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosNuevaFichaClinica,
  FichaClinica,
} from '../../domain/entities/ficha-clinica.entity';
import {
  DatosNuevaPieza,
  OdontogramaPieza,
  PiezaVigente,
} from '../../domain/entities/odontograma-pieza.entity';
import {
  LedgerClinicoInmutableError,
  NumeroPiezaFdiInvalidoError,
  ReferenciaClinicaNoEncontradaError,
} from '../../domain/errors/fichas-clinicas.errors';
import { CIFRADOR, CifradorPort } from '../../domain/ports/cifrador.port';
import {
  CriteriosHistorialClinico,
  DatosPiezaDeFichaNueva,
  FichaClinicaRepositoryPort,
  FichaConPiezas,
} from '../../domain/ports/ficha-clinica.repository.port';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { NumeroPieza } from '../../domain/value-objects/numero-pieza.vo';

/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';

/**
 * SQLSTATE de `check_violation`.
 *
 * Es el codigo que emite PostgreSQL cuando `chk_numero_pieza_fdi` rechaza un
 * numero de pieza. Prisma no le asigna un codigo Pxxxx propio y estable para los
 * CHECK definidos en SQL crudo, asi que —igual que con el EXCLUDE de Citas— la
 * deteccion se hace sobre el SQLSTATE y el nombre del constraint.
 */
const SQLSTATE_CHECK = '23514';
const NOMBRE_CHECK_FDI = 'chk_numero_pieza_fdi';

/**
 * SQLSTATE de `restrict_violation`.
 *
 * Lo emiten los triggers del ledger clinico —trg_bloquear_mutacion_fichas y
 * trg_bloquear_mutacion_odontograma— con ERRCODE explicito. Sin ese ERRCODE,
 * PL/pgSQL emitiria P0001 (raise_exception), indistinguible de cualquier otra
 * excepcion, y esta traduccion seria imposible.
 */
const SQLSTATE_RESTRICT = '23001';
const MARCA_LEDGER_CLINICO = 'ledger clinico inmutable';

/**
 * Fila cruda de la consulta del odontograma vigente.
 *
 * $queryRaw no pasa por el mapeador de Prisma, asi que los nombres llegan tal
 * cual estan en SQL (snake_case) y los tipos son los del driver.
 */
interface FilaPiezaVigente {
  numero_pieza: number;
  estado_pieza: EstadoPiezaPrisma;
  observacion: string | null;
  registrado_en: Date;
  ficha_clinica_id: string;
  doctor_id: string;
}

/**
 * Adaptador de persistencia del historial clinico con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Carga con dos
 * responsabilidades que no son simple mapeo:
 *
 *   1. EL CIFRADO. `diagnostico` y `notas` entran y salen de aqui en claro; en
 *      la base son BYTEA con un sobre AES-256-GCM. Se hace en este punto, y no
 *      en el caso de uso, porque como se guarda un dato es una decision de
 *      persistencia: el dia que la clave se mueva a un KMS, o que se cambie de
 *      algoritmo, nada fuera de esta capa se entera.
 *
 *   2. LA TRADUCCION DE ERRORES DEL MOTOR. Tres restricciones que Prisma no
 *      tipa —el CHECK de la notacion FDI y los dos triggers del ledger— se
 *      convierten aqui en errores de negocio. Sin esa traduccion, el filtro
 *      global las clasificaria como desconocidas y saldrian al cliente como 500
 *      "Error interno del servidor": un numero de pieza mal tecleado, que es un
 *      fallo previsible y corregible por quien lo escribio, aparecería como una
 *      averia del sistema. Es la misma leccion del 23P01 en Citas.
 */
@Injectable()
export class PrismaFichaClinicaRepository implements FichaClinicaRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CIFRADOR) private readonly cifrador: CifradorPort,
  ) {}

  async crear(datos: DatosNuevaFichaClinica): Promise<FichaClinica> {
    try {
      const fila = await this.prisma.fichaClinica.create({
        data: {
          pacienteId: datos.pacienteId,
          doctorId: datos.doctorId,
          citaId: datos.citaId,
          diagnosticoCifrado: this.cifrarOpcional(datos.diagnostico),
          notasCifradas: this.cifrarOpcional(datos.notas),
          // `creadoEn` no se envia: lo pone el DEFAULT now() de la columna.
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      throw this.traducir(error);
    }
  }

  /**
   * Ficha y anotaciones en UNA transaccion. Ver la justificacion en el puerto.
   *
   * Transaccion INTERACTIVA —callback— y no la forma de array que usa
   * `listarHistorial`, porque aqui la segunda escritura NECESITA el resultado de
   * la primera: el `ficha_clinica_id` de las piezas es el id que
   * `gen_random_uuid()` acaba de generar. La forma de array manda todas las
   * consultas juntas y no permite esa dependencia.
   *
   * `createManyAndReturn` inserta las N piezas en un solo statement y devuelve
   * las filas. Un bucle de `create` seria correcto y haria N viajes de ida y
   * vuelta dentro de una transaccion abierta, alargando el tiempo que el motor
   * mantiene los bloqueos.
   */
  async crearConPiezas(
    datos: DatosNuevaFichaClinica,
    piezas: readonly DatosPiezaDeFichaNueva[],
  ): Promise<FichaConPiezas> {
    // El cifrado se hace ANTES de abrir la transaccion. Es trabajo de CPU que no
    // toca la base, y ejecutarlo dentro alargaria la transaccion sin motivo.
    const diagnosticoCifrado = this.cifrarOpcional(datos.diagnostico);
    const notasCifradas = this.cifrarOpcional(datos.notas);

    try {
      const [fila, filasPiezas] = await this.prisma.$transaction(async (tx) => {
        const fichaCreada = await tx.fichaClinica.create({
          data: {
            pacienteId: datos.pacienteId,
            doctorId: datos.doctorId,
            citaId: datos.citaId,
            diagnosticoCifrado,
            notasCifradas,
          },
        });

        // Sin piezas no se manda el INSERT: `createManyAndReturn` con una lista
        // vacia es un viaje a la base para no escribir nada. Una consulta sin
        // hallazgos por pieza es un caso legitimo, no una excepcion.
        if (piezas.length === 0) {
          return [fichaCreada, []] as const;
        }

        const creadas = await tx.odontogramaPieza.createManyAndReturn({
          data: piezas.map((pieza) => ({
            fichaClinicaId: fichaCreada.id,
            numeroPieza: pieza.numeroPieza.valor,
            estadoPieza: pieza.estado as EstadoPiezaPrisma,
            observacion: pieza.observacion,
          })),
        });

        return [fichaCreada, creadas] as const;
      });

      return {
        ficha: this.aDominio(fila),
        piezas: filasPiezas.map((pieza) => this.aPiezaDominio(pieza)),
      };
    } catch (error) {
      /*
        No se puede decir QUE pieza disparo el CHECK: el INSERT es uno solo y el
        motor no identifica la fila. Se pasa NaN, que produce el mensaje generico
        con los cuadrantes validos — util para corregir, sin inventar un numero.

        Es defensa en profundidad de todos modos: `NumeroPieza.crear()` ya
        rechazo cualquier pieza invalida en el caso de uso, asi que llegar aqui
        significaria que alguna ruta escribio sin pasar por el dominio.
      */
      throw this.traducir(error);
    }
  }

  async buscarPorId(id: string): Promise<FichaClinica | null> {
    const fila = await this.prisma.fichaClinica.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  async listarHistorial(
    criterios: CriteriosHistorialClinico,
  ): Promise<PaginaDe<FichaConPiezas>> {
    const where: Prisma.FichaClinicaWhereInput = {
      pacienteId: criterios.pacienteId,
    };

    // Lo rellena el caso de uso segun quien pregunta, nunca el cliente: un
    // odontologo solo ve las fichas que firmo.
    if (criterios.doctorId !== undefined) {
      where.doctorId = criterios.doctorId;
    }

    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, registrar una ficha entre ambas consultas devolveria un `total`
    // que no corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.fichaClinica.count({ where }),
      this.prisma.fichaClinica.findMany({
        where,
        skip: saltar,
        take: criterios.tamanoPagina,
        // Cronologico inverso: en un historial clinico lo ultimo es lo que
        // importa primero. El id desempata las fichas creadas en el mismo
        // instante para que la paginacion sea estable — sin un ORDER BY total,
        // PostgreSQL no garantiza el mismo orden entre paginas y una ficha
        // podria repetirse en dos o no salir en ninguna.
        orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
        /*
          Las anotaciones de CADA ficha, en la misma consulta. Prisma lo resuelve
          con un segundo SELECT ... WHERE ficha_clinica_id IN (...) sobre
          `idx_odontograma_ficha`, no con una consulta por ficha. Una pagina tiene
          como mucho 100 fichas y cada ficha un punado de piezas.
        */
        include: {
          odontogramaPiezas: {
            orderBy: [{ registradoEn: 'asc' }, { id: 'asc' }],
          },
        },
      }),
    ]);

    return {
      items: filas.map((fila) => ({
        ficha: this.aDominio(fila),
        piezas: fila.odontogramaPiezas.map((pieza) =>
          this.aPiezaDominio(pieza),
        ),
      })),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async agregarPieza(datos: DatosNuevaPieza): Promise<OdontogramaPieza> {
    try {
      const fila = await this.prisma.odontogramaPieza.create({
        data: {
          fichaClinicaId: datos.fichaClinicaId,
          numeroPieza: datos.numeroPieza.valor,
          estadoPieza: datos.estado as EstadoPiezaPrisma,
          observacion: datos.observacion,
        },
      });

      return this.aPiezaDominio(fila);
    } catch (error) {
      throw this.traducir(error, datos.numeroPieza.valor);
    }
  }

  /**
   * Odontograma vigente: la ultima anotacion de cada pieza, cruzando todas las
   * fichas del paciente.
   *
   * SE RESUELVE CON DISTINCT ON, que es una extension de PostgreSQL sin
   * equivalente en el API tipado de Prisma. Las alternativas eran peores:
   *
   *   - Traer todas las anotaciones del paciente y quedarse con la ultima de
   *     cada pieza en memoria. Funciona, pero carga un historial que crece sin
   *     techo para devolver 32 filas — exactamente el problema que el techo de
   *     paginacion existe para evitar en el resto del sistema.
   *   - 32 consultas, una por pieza. Correcto y absurdo.
   *
   * DISTINCT ON (numero_pieza) con ORDER BY (numero_pieza, registrado_en DESC)
   * devuelve la primera fila de cada grupo, que con ese orden es la mas
   * reciente. El motor hace el trabajo en una pasada.
   *
   * El tercer criterio de orden, `op.id DESC`, es un desempate: `registrado_en`
   * tiene precision de microsegundos y dos anotaciones de la misma pieza pueden
   * compartirlo. Sin el, PostgreSQL podria devolver una u otra entre ejecuciones
   * y el odontograma parpadearia. Con el, el resultado es estable — aunque cual
   * de las dos gana sea arbitrario, porque el id es aleatorio y no ordena por
   * tiempo. Queda anotado como limite conocido.
   *
   * El parametro va interpolado por $queryRaw como placeholder preparado, no
   * concatenado: `${pacienteId}` dentro de Prisma.sql viaja como argumento del
   * statement, asi que no hay superficie de inyeccion.
   */
  async odontogramaVigente(
    pacienteId: string,
  ): Promise<readonly PiezaVigente[]> {
    const filas = await this.prisma.$queryRaw<FilaPiezaVigente[]>(Prisma.sql`
      SELECT DISTINCT ON (op."numero_pieza")
             op."numero_pieza",
             op."estado_pieza",
             op."observacion",
             op."registrado_en",
             op."ficha_clinica_id",
             fc."doctor_id"
        FROM "odontograma_piezas" op
        JOIN "fichas_clinicas" fc ON fc."id" = op."ficha_clinica_id"
       WHERE fc."paciente_id" = ${pacienteId}::uuid
       ORDER BY op."numero_pieza" ASC,
                op."registrado_en" DESC,
                op."id" DESC
    `);

    return filas.map((fila) => ({
      // desdePersistencia y no crear: una anotacion escrita bajo una notacion
      // mas amplia tiene que seguir siendo legible. Validar en lectura
      // convertiria un cambio de reglas en perdida de historial clinico.
      numeroPieza: NumeroPieza.desdePersistencia(fila.numero_pieza),
      estado: EstadoPieza[fila.estado_pieza],
      observacion: fila.observacion,
      registradoEn: fila.registrado_en,
      fichaClinicaId: fila.ficha_clinica_id,
      doctorId: fila.doctor_id,
    }));
  }

  /**
   * Cifra y adapta el resultado al tipo exacto que espera Prisma.
   *
   * La copia no es ceremonia. Prisma 6 tipa las columnas `Bytes` como
   * `Uint8Array<ArrayBuffer>`, mientras que el `Buffer` de Node es
   * `Buffer<ArrayBufferLike>`: un supertipo que tambien admite
   * `SharedArrayBuffer`, y que TypeScript rechaza por eso. Construir sobre un
   * `new ArrayBuffer(...)` explicito produce el tipo concreto sin aserciones.
   *
   * Efecto secundario deseable: despega el sobre del asignador agrupado de
   * Buffer —`Buffer.from(string)` puede devolver una vista sobre un bloque
   * compartido— y elimina cualquier aliasing con memoria reutilizable.
   */
  private cifrarOpcional(
    textoEnClaro: string | null,
  ): Uint8Array<ArrayBuffer> | null {
    if (textoEnClaro === null) {
      return null;
    }

    const sobre = this.cifrador.cifrar(textoEnClaro);
    const copia = new Uint8Array(new ArrayBuffer(sobre.byteLength));
    copia.set(sobre);

    return copia;
  }

  /**
   * Prisma 6 expone las columnas `Bytes` como Uint8Array, no como Buffer.
   * `Buffer.from` sobre el mismo ArrayBuffer no copia los datos y deja al
   * adaptador de cifrado trabajando siempre con el mismo tipo.
   */
  private descifrarOpcional(sobre: Uint8Array | null): string | null {
    return sobre === null ? null : this.cifrador.descifrar(Buffer.from(sobre));
  }

  /**
   * Traduce los errores del motor a errores de dominio.
   *
   * Si no reconoce el error lo devuelve tal cual. Un 500 honesto es mejor que un
   * 409 con el mensaje equivocado.
   */
  private traducir(error: unknown, numeroPieza?: number): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === P2003_FK
    ) {
      return new ReferenciaClinicaNoEncontradaError();
    }

    if (this.coincide(error, SQLSTATE_CHECK, NOMBRE_CHECK_FDI)) {
      // Red de seguridad: el value object NumeroPieza ya deberia haber
      // rechazado el valor antes de llegar aqui. Si el CHECK salta, es que
      // alguna ruta escribio sin pasar por el dominio.
      return new NumeroPiezaFdiInvalidoError(numeroPieza ?? Number.NaN);
    }

    if (this.coincide(error, SQLSTATE_RESTRICT, MARCA_LEDGER_CLINICO)) {
      return new LedgerClinicoInmutableError();
    }

    return error;
  }

  /**
   * ¿El texto del error lleva a la vez el SQLSTATE y la marca esperada?
   *
   * Exigir las DOS marcas evita dos falsos positivos distintos, igual que en la
   * deteccion del EXCLUDE en Citas: confundirlo con otra restriccion que
   * comparta SQLSTATE, y que una cadena de datos del usuario que contenga
   * '23514' dispare la traduccion.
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

  private aDominio(fila: FichaClinicaPrisma): FichaClinica {
    return FichaClinica.reconstituir({
      id: fila.id,
      pacienteId: fila.pacienteId,
      doctorId: fila.doctorId,
      citaId: fila.citaId,
      diagnostico: this.descifrarOpcional(fila.diagnosticoCifrado),
      notas: this.descifrarOpcional(fila.notasCifradas),
      creadoEn: fila.creadoEn,
    });
  }

  private aPiezaDominio(fila: OdontogramaPiezaPrisma): OdontogramaPieza {
    return OdontogramaPieza.reconstituir({
      id: fila.id,
      fichaClinicaId: fila.fichaClinicaId,
      numeroPieza: NumeroPieza.desdePersistencia(fila.numeroPieza),
      estado: EstadoPieza[fila.estadoPieza],
      observacion: fila.observacion,
      registradoEn: fila.registradoEn,
    });
  }
}
