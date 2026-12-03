import { Injectable } from '@nestjs/common';

import { PerfilPacientePort } from '../../domain/ports/perfil-paciente.port';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Resuelve el perfil de paciente de una cuenta. Adaptador unico del sistema.
 *
 * Consulta directamente la tabla `pacientes` en vez de importar
 * PacientesModule, por el mismo criterio que el adaptador de doctores: los
 * modulos consumidores necesitan UNA pregunta, no el repositorio entero con sus
 * altas, rectificaciones y su predicado de visibilidad propio. Ese contagio de
 * reglas entre dominios es lo que produjo el bug de `esPersonal()`.
 *
 * SELECT DE UNA SOLA COLUMNA, a proposito: no devuelve la entidad Paciente ni
 * su nombre, telefono o fecha de nacimiento — solo el id. Un modulo que
 * necesite mas tendra que ampliar el puerto explicitamente en vez de
 * encontrarse PII ya disponible (ASVS V8.3.2).
 */
@Injectable()
export class PrismaPerfilPacienteRepository implements PerfilPacientePort {
  constructor(private readonly prisma: PrismaService) {}

  async resolverPacienteIdPorUsuario(
    usuarioId: string,
  ): Promise<string | null> {
    // `usuario_id` es UNIQUE en `pacientes`, asi que findUnique es exacto: una
    // cuenta no puede tener dos fichas.
    const fila = await this.prisma.paciente.findUnique({
      where: { usuarioId },
      select: { id: true },
    });

    return fila?.id ?? null;
  }
}
