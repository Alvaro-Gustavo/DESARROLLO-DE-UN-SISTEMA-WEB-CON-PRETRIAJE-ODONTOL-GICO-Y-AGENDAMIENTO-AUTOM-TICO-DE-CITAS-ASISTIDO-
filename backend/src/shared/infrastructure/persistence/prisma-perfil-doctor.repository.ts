import { Injectable } from '@nestjs/common';

import { PerfilDoctorPort } from '../../domain/ports/perfil-doctor.port';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Resuelve el perfil de doctor de una cuenta. Adaptador unico del sistema.
 *
 * Sustituye a las dos copias identicas que vivian en Fichas Clinicas y en
 * Presupuestos. La duplicacion se mantuvo a proposito mientras hubo dos
 * consumidores y se retiro al aparecer el tercero —el catalogo de Tipos de
 * Tratamiento—, que es la condicion de cierre que ambos puertos dejaron escrita.
 *
 * Consulta directamente la tabla `doctores` en vez de importar DoctoresModule.
 * El coste queda anotado: varios modulos dependen ahora de la forma de esa
 * tabla. A cambio se evita arrastrar el modulo entero de Doctores —con sus
 * altas, bajas, actualizacion de colegiatura y su predicado de visibilidad
 * propio— hasta modulos cuyo criterio de acceso es distinto. Ese contagio de
 * reglas entre dominios es exactamente lo que produjo el bug de `esPersonal()`.
 *
 * SELECT DE UNA SOLA COLUMNA, a proposito: no devuelve la entidad Doctor ni sus
 * datos, solo el id. Si manana alguien necesita la especialidad aqui, que tenga
 * que ampliar el puerto explicitamente en vez de encontrarsela ya disponible.
 */
@Injectable()
export class PrismaPerfilDoctorRepository implements PerfilDoctorPort {
  constructor(private readonly prisma: PrismaService) {}

  async resolverDoctorIdPorUsuario(usuarioId: string): Promise<string | null> {
    // `usuario_id` es UNIQUE en `doctores`, asi que findUnique es exacto: una
    // cuenta no puede tener dos perfiles de doctor.
    const fila = await this.prisma.doctor.findUnique({
      where: { usuarioId },
      select: { id: true },
    });

    return fila?.id ?? null;
  }
}
