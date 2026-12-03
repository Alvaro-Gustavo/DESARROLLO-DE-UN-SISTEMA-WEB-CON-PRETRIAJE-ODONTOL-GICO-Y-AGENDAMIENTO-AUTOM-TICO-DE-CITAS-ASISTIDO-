import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  ClaveDeConfiguracion,
  ConfiguracionRepositoryPort,
  ValorDeConfiguracion,
} from '../../domain/ports/configuracion.repository.port';

@Injectable()
export class PrismaConfiguracionRepository implements ConfiguracionRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async leer(
    clave: ClaveDeConfiguracion,
  ): Promise<ValorDeConfiguracion | null> {
    return this.prisma.configuracionSistema.findUnique({
      where: { clave },
      select: { valor: true, actualizadoEn: true },
    });
  }

  async guardar(
    clave: ClaveDeConfiguracion,
    valor: string,
  ): Promise<ValorDeConfiguracion> {
    return this.prisma.configuracionSistema.upsert({
      where: { clave },
      create: { clave, valor },
      update: { valor },
      select: { valor: true, actualizadoEn: true },
    });
  }
}
