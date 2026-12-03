import { Injectable } from '@nestjs/common';
import {
  Doctor as DoctorPrisma,
  EspecialidadOdontologica as EspecialidadPrisma,
  Prisma,
} from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { DatosNuevoDoctor, Doctor } from '../../domain/entities/doctor.entity';
import {
  DoctorNoEncontradoError,
  DoctorYaExisteError,
  NumeroColegiaturaDuplicadoError,
} from '../../domain/errors/doctores.errors';
import {
  CriteriosListadoDoctores,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';
import { Especialidad } from '../../domain/value-objects/especialidad.vo';
import { NumeroColegiatura } from '../../domain/value-objects/numero-colegiatura.vo';

/** Violacion de restriccion UNIQUE. */
const P2002_UNIQUE = 'P2002';
/** La fila a actualizar o borrar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';

/** Columna de doctores.numero_colegiatura, tal y como la nombra el motor. */
const COLUMNA_COLEGIATURA = 'numero_colegiatura';

/**
 * Adaptador de persistencia de Doctores con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Traduce en ambos sentidos
 * entre la fila `doctores` y la entidad de dominio, y traduce los codigos de
 * error del ORM a errores de dominio: si un P2002 se escapara de aqui, el
 * filtro global no sabria clasificarlo y un conflicto previsto saldria al
 * cliente como 500.
 */
@Injectable()
export class PrismaDoctorRepository implements DoctorRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async crear(datos: DatosNuevoDoctor): Promise<Doctor> {
    try {
      const fila = await this.prisma.doctor.create({
        data: {
          usuarioId: datos.usuarioId,
          // El VO ya garantiza que el valor pertenece al catalogo; la
          // asercion solo cruza del enum de dominio al generado por Prisma,
          // que es la traduccion propia de esta frontera.
          especialidad: datos.especialidad.valor as EspecialidadPrisma,
          numeroColegiatura: datos.numeroColegiatura.valor,
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      throw this.traducirConflicto(error);
    }
  }

  async buscarPorId(id: string): Promise<Doctor | null> {
    const fila = await this.prisma.doctor.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  async buscarPorUsuarioId(usuarioId: string): Promise<Doctor | null> {
    const fila = await this.prisma.doctor.findUnique({ where: { usuarioId } });
    return fila === null ? null : this.aDominio(fila);
  }

  async buscarPorNumeroColegiatura(
    numeroColegiatura: string,
  ): Promise<Doctor | null> {
    const fila = await this.prisma.doctor.findUnique({
      where: { numeroColegiatura },
    });
    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoDoctores,
  ): Promise<PaginaDe<Doctor>> {
    const condiciones: Prisma.DoctorWhereInput[] = [];

    if (criterios.texto !== undefined) {
      // `mode: 'insensitive'` genera ILIKE. Prisma parametriza la consulta, asi
      // que el texto del usuario nunca se concatena al SQL.
      //
      // Se busca en especialidad Y en numero de colegiatura porque recepcion
      // busca al colega por cualquiera de las dos: por matricula si la tiene a
      // mano, por especialidad si busca "quien hace endodoncias".
      //
      // La especialidad NO se puede buscar con `contains` desde que RN-25 la
      // convirtio en enum: PostgreSQL no compara un valor de enum con un
      // patron de texto. El texto se resuelve antes contra el catalogo —ocho
      // valores en memoria— y lo que llega a la base es una lista cerrada de
      // codigos. Sale mas barato que el ILIKE anterior y, a diferencia de
      // aquel, tambien acierta buscando por la etiqueta legible.
      const especialidadesCoincidentes = Especialidad.coincidenConTexto(
        criterios.texto,
      ) as readonly EspecialidadPrisma[];

      const alternativas: Prisma.DoctorWhereInput[] = [
        {
          numeroColegiatura: {
            contains: criterios.texto,
            mode: 'insensitive',
          },
        },
      ];

      // Sin coincidencias no se anade la condicion. Un `in: []` haria que la
      // consulta no devolviera nada por ninguna de las dos vias, y una
      // busqueda por matricula dejaria de funcionar en cuanto el texto no
      // pareciera ninguna especialidad.
      if (especialidadesCoincidentes.length > 0) {
        alternativas.push({
          especialidad: { in: [...especialidadesCoincidentes] },
        });
      }

      condiciones.push({ OR: alternativas });
    }

    if (criterios.especialidad !== undefined) {
      // Filtro exacto sobre el enum. Ya no hace falta `mode: 'insensitive'`:
      // la columna dejo de ser texto libre, asi que no conviven escrituras
      // distintas del mismo valor. Es exactamente la deuda que el VO
      // documentaba y que RN-25 cierra.
      condiciones.push({
        especialidad: {
          equals: Especialidad.crear(criterios.especialidad)
            .valor as EspecialidadPrisma,
        },
      });
    }

    const where: Prisma.DoctorWhereInput =
      condiciones.length === 0 ? {} : { AND: condiciones };

    // La pagina del puerto es 1-based porque es lo que ve el cliente; aqui se
    // traduce a OFFSET, que es 0-based. Esta es la unica capa que conoce SQL.
    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, un alta entre ambas consultas devolveria un `total` que no
    // corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.doctor.count({ where }),
      this.prisma.doctor.findMany({
        where,
        skip: saltar,
        take: criterios.tamanoPagina,
        // Orden estable y determinista: sin ORDER BY, PostgreSQL no garantiza
        // el mismo orden entre paginas y un registro podria repetirse en dos
        // paginas o no aparecer en ninguna. La colegiatura es UNIQUE, asi que
        // desempata sin necesidad de un tercer criterio.
        orderBy: [{ especialidad: 'asc' }, { numeroColegiatura: 'asc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async actualizar(doctor: Doctor): Promise<Doctor> {
    try {
      const fila = await this.prisma.doctor.update({
        where: { id: doctor.id },
        // Solo los campos rectificables. NUNCA usuarioId ni creadoEn: volcar la
        // entidad entera dejaria que una instancia leida hace rato reescribiera
        // el vinculo con la cuenta con un valor obsoleto.
        data: {
          especialidad: doctor.especialidad.valor as EspecialidadPrisma,
          numeroColegiatura: doctor.numeroColegiatura.valor,
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new DoctorNoEncontradoError();
      }
      throw this.traducirConflicto(error);
    }
  }

  /**
   * Distingue CUAL de las dos restricciones UNIQUE se violo.
   *
   * Es la diferencia principal respecto al adaptador de Pacientes, que solo
   * tenia una. Prisma devuelve el mismo P2002 para `usuario_id` y para
   * `numero_colegiatura`, y el unico dato que las separa es `meta.target`.
   *
   * Si se colapsaran en un solo error, recepcion leeria "esa cuenta ya tiene
   * perfil" cuando lo que ocurrio es que tecleo la matricula de otro colega, y
   * la correccion seria imposible de adivinar.
   *
   * `meta.target` no esta tipado por Prisma y su forma varia entre conectores:
   * en PostgreSQL llega como array de nombres de columna, pero se normaliza a
   * texto antes de inspeccionarlo para no depender de esa forma. Ante la duda
   * se devuelve el error tal cual en vez de adivinar: un 500 honesto es mejor
   * que un 409 con el mensaje equivocado.
   */
  private traducirConflicto(error: unknown): unknown {
    if (!this.esCodigoPrisma(error, P2002_UNIQUE)) {
      return error;
    }

    const objetivo = JSON.stringify(
      (error as Prisma.PrismaClientKnownRequestError).meta?.target ?? '',
    );

    if (objetivo.includes(COLUMNA_COLEGIATURA)) {
      return new NumeroColegiaturaDuplicadoError();
    }
    if (objetivo.includes('usuario_id') || objetivo.includes('usuarioId')) {
      return new DoctorYaExisteError();
    }

    return error;
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Usa `reconstituir` y NO `crear`: la lectura no revalida. Una fila escrita
   * por una carga historica, o bajo una version anterior de las reglas, tiene
   * que poder LEERSE aunque hoy no pasaria la validacion. Si validara,
   * endurecer una regla volveria ilegibles a los doctores ya registrados,
   * imposibles incluso de corregir.
   *
   * Por el mismo motivo los value objects se reconstruyen con
   * `desdePersistencia`.
   */
  async actualizarPerfilPublico(doctor: Doctor): Promise<Doctor> {
    try {
      const fila = await this.prisma.doctor.update({
        where: { id: doctor.id },
        data: {
          nombrePublico: doctor.nombrePublico,
          descripcionCorta: doctor.descripcionCorta,
        },
      });
      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new DoctorNoEncontradoError();
      }
      throw error;
    }
  }

  async actualizarFoto(id: string, fotoUrl: string | null): Promise<Doctor> {
    try {
      const fila = await this.prisma.doctor.update({
        where: { id },
        data: { fotoUrl },
      });
      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new DoctorNoEncontradoError();
      }
      throw error;
    }
  }

  private aDominio(fila: DoctorPrisma): Doctor {
    return Doctor.reconstituir({
      id: fila.id,
      usuarioId: fila.usuarioId,
      especialidad: Especialidad.desdePersistencia(fila.especialidad),
      numeroColegiatura: NumeroColegiatura.desdePersistencia(
        fila.numeroColegiatura,
      ),
      creadoEn: fila.creadoEn,
      nombrePublico: fila.nombrePublico,
      descripcionCorta: fila.descripcionCorta,
      fotoUrl: fila.fotoUrl,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
