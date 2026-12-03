import { Injectable } from '@nestjs/common';
import { Prisma, Paciente as PacientePrisma } from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosNuevoPaciente,
  Paciente,
} from '../../domain/entities/paciente.entity';
import {
  PacienteNoEncontradoError,
  PacienteYaRegistradoError,
} from '../../domain/errors/pacientes.errors';
import {
  CriteriosListadoPacientes,
  PacienteRepositoryPort,
} from '../../domain/ports/paciente.repository.port';
import { FechaNacimiento } from '../../domain/value-objects/fecha-nacimiento.vo';
import { NombreCompleto } from '../../domain/value-objects/nombre-completo.vo';
import { TelefonoContacto } from '../../domain/value-objects/telefono-contacto.vo';

/** Violacion de restriccion UNIQUE. */
const P2002_UNIQUE = 'P2002';
/** La fila a actualizar o borrar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';

/**
 * Adaptador de persistencia de Pacientes con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Traduce en ambos sentidos
 * entre la fila `pacientes` y la entidad de dominio, y —igual de importante—
 * traduce los codigos de error del ORM a errores de dominio: si un P2002 se
 * escapara de aqui, el filtro global no sabria clasificarlo y un conflicto
 * previsto saldria al cliente como 500.
 */
@Injectable()
export class PrismaPacienteRepository implements PacienteRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async crear(datos: DatosNuevoPaciente): Promise<Paciente> {
    try {
      const fila = await this.prisma.paciente.create({
        data: {
          usuarioId: datos.usuarioId,
          // RN-19, caso del adulto: quien se registra por este endpoint tiene
          // cuenta propia y es responsable de si mismo. El alta de un menor a
          // cargo de un tutor —donde responsable y usuario difieren, y
          // `usuarioId` queda nulo— es una operacion distinta, con su propio
          // caso de uso.
          responsableUsuarioId: datos.usuarioId,
          registroPresencial: datos.registroPresencial ?? false,
          nombreCompleto: datos.nombreCompleto.valor,
          fechaNacimiento: datos.fechaNacimiento.valor,
          telefonoContacto: datos.telefonoContacto?.valor ?? null,
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      // El UNIQUE de usuario_id es la unica garantia real contra la doble
      // ficha: el caso de uso no comprueba antes porque entre el SELECT y el
      // INSERT cabe otra peticion.
      if (this.esCodigoPrisma(error, P2002_UNIQUE)) {
        throw new PacienteYaRegistradoError();
      }
      throw error;
    }
  }

  async buscarPorId(id: string): Promise<Paciente | null> {
    const fila = await this.prisma.paciente.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  async buscarPorUsuarioId(usuarioId: string): Promise<Paciente | null> {
    const fila = await this.prisma.paciente.findUnique({
      where: { usuarioId },
    });
    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoPacientes,
  ): Promise<PaginaDe<Paciente>> {
    // `mode: 'insensitive'` genera ILIKE. Prisma parametriza la consulta, asi
    // que el texto del usuario nunca se concatena al SQL.
    const where: Prisma.PacienteWhereInput =
      criterios.texto === undefined
        ? {}
        : {
            OR: [
              {
                nombreCompleto: {
                  contains: criterios.texto,
                  mode: 'insensitive',
                },
              },
              {
                telefonoContacto: {
                  contains: criterios.texto,
                  mode: 'insensitive',
                },
              },
            ],
          };

    // La pagina del puerto es 1-based porque es lo que ve el cliente; aqui se
    // traduce a OFFSET, que es 0-based. Esta es la unica capa que conoce SQL.
    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, un alta entre ambas consultas devolveria un `total` que no
    // corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.paciente.count({ where }),
      this.prisma.paciente.findMany({
        where,
        skip: saltar,
        take: criterios.tamanoPagina,
        // Orden estable y determinista: sin ORDER BY, PostgreSQL no garantiza
        // el mismo orden entre paginas y un registro podria repetirse en dos
        // paginas o no aparecer en ninguna. El id desempata los homonimos.
        orderBy: [{ nombreCompleto: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async actualizar(paciente: Paciente): Promise<Paciente> {
    try {
      const fila = await this.prisma.paciente.update({
        where: { id: paciente.id },
        // Solo los campos rectificables. NUNCA usuarioId ni creadoEn: volcar la
        // entidad entera dejaria que una instancia leida hace rato reescribiera
        // el vinculo con la cuenta con un valor obsoleto.
        data: {
          nombreCompleto: paciente.nombreCompleto.valor,
          fechaNacimiento: paciente.fechaNacimiento.valor,
          telefonoContacto: paciente.telefonoContacto?.valor ?? null,
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new PacienteNoEncontradoError();
      }
      throw error;
    }
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Los value objects se reconstruyen con `desdePersistencia` donde existe esa
   * via. El motivo esta documentado en FechaNacimiento: una fila ya escrita
   * —por una carga historica o por una version anterior de las reglas— tiene
   * que poder LEERSE aunque hoy no pasaria la validacion. Si no, endurecer una
   * regla convertiria registros existentes en ilegibles, imposibles incluso de
   * corregir.
   */
  private aDominio(fila: PacientePrisma): Paciente {
    return new Paciente({
      id: fila.id,
      usuarioId: fila.usuarioId,
      nombreCompleto: NombreCompleto.crear(fila.nombreCompleto),
      fechaNacimiento: FechaNacimiento.desdePersistencia(fila.fechaNacimiento),
      telefonoContacto:
        fila.telefonoContacto === null
          ? null
          : TelefonoContacto.crear(fila.telefonoContacto),
      creadoEn: fila.creadoEn,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
