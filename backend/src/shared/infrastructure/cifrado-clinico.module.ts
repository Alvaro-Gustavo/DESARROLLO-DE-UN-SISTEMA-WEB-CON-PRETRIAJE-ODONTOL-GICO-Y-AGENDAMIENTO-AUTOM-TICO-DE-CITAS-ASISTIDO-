import { Module } from '@nestjs/common';
import { CIFRADOR } from '../../modules/fichas-clinicas/domain/ports/cifrador.port';
import { AesGcmCifrador } from '../../modules/fichas-clinicas/infrastructure/services/aes-gcm-cifrador.service';

/** Reutiliza el cifrado clínico existente sin cargar los casos de uso de fichas. */
@Module({
  providers: [{ provide: CIFRADOR, useClass: AesGcmCifrador }],
  exports: [CIFRADOR],
})
export class CifradoClinicoModule {}
