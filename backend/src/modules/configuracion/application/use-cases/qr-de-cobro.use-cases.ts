import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import {
  ALMACEN_DE_IMAGENES,
  AlmacenDeImagenesPort,
} from '../../../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { ImagenDeServicio } from '../../../servicios-portal/domain/value-objects/imagen-de-servicio.vo';
import { QrDeCobroNoModificableError } from '../../domain/errors/configuracion.errors';
import {
  CONFIGURACION_REPOSITORY,
  ClaveDeConfiguracion,
  ConfiguracionRepositoryPort,
} from '../../domain/ports/configuracion.repository.port';

/** El QR vigente: ruta publica de la imagen, o `null` si no hay ninguno. */
export interface QrDeCobro {
  readonly qrUrl: string | null;
  readonly actualizadoEn: Date | null;
}

const ROLES_QUE_CAMBIAN_EL_QR: readonly RolUsuario[] = [
  RolUsuario.RECEPCIONISTA,
  RolUsuario.SUPERADMIN,
];

/**
 * El QR de cobro de la clinica: la imagen que el banco entrego (QR Simple) y
 * que el paciente escanea para pagar el adelanto del 30 %.
 *
 * LEERLO ES PUBLICO; CAMBIARLO, NO. El portal lo pinta a quien esta reservando,
 * y una imagen de QR no revela nada que el propio QR impreso en el mostrador no
 * muestre ya.
 *
 * CAMBIARLO ES LA OPERACION MAS SENSIBLE DEL PANEL DE RECEPCION, aunque parezca
 * subir una foto: decide a que cuenta va el dinero de todos los pacientes. Por
 * eso, a diferencia de las fotos del portal:
 *
 *   - Se AUDITA, con la ruta anterior y la nueva.
 *   - El archivo anterior NO SE BORRA. Si un paciente dice «pague al QR que
 *     habia el martes», la imagen tiene que seguir existiendo para comprobarlo.
 *     Son pocos KB y se cambia de banco rara vez.
 */
@Injectable()
export class QrDeCobroUseCases {
  constructor(
    @Inject(CONFIGURACION_REPOSITORY)
    private readonly configuracion: ConfiguracionRepositoryPort,
    @Inject(ALMACEN_DE_IMAGENES)
    private readonly imagenes: AlmacenDeImagenesPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
  ) {}

  async obtener(): Promise<QrDeCobro> {
    const actual = await this.configuracion.leer(
      ClaveDeConfiguracion.QR_DE_COBRO,
    );

    return {
      qrUrl: actual?.valor ?? null,
      actualizadoEn: actual?.actualizadoEn ?? null,
    };
  }

  async reemplazar(
    bytes: Uint8Array,
    solicitante: Solicitante,
  ): Promise<QrDeCobro> {
    if (!ROLES_QUE_CAMBIAN_EL_QR.includes(solicitante.rol)) {
      throw new QrDeCobroNoModificableError();
    }

    // 400 si los bytes no son PNG, JPEG ni WebP: antes de tocar el disco.
    const imagen = ImagenDeServicio.crear(bytes);

    const anterior = await this.configuracion.leer(
      ClaveDeConfiguracion.QR_DE_COBRO,
    );
    const ruta = await this.imagenes.guardar(
      imagen.nombreDeArchivo(randomUUID()),
      bytes,
    );
    const guardado = await this.configuracion.guardar(
      ClaveDeConfiguracion.QR_DE_COBRO,
      ruta,
    );

    this.auditoria.registrar({
      accion: AccionAuditada.QR_DE_COBRO_REEMPLAZADO,
      traceId: randomUUID(),
      usuarioId: solicitante.usuarioId,
      recursoAfectado: 'configuracion/QR_DE_COBRO',
      metadata: {
        anterior: anterior?.valor ?? null,
        nuevo: ruta,
        rolSolicitante: solicitante.rol,
      },
    });

    return { qrUrl: guardado.valor, actualizadoEn: guardado.actualizadoEn };
  }
}
