import { Injectable } from '@nestjs/common';
import { authenticator } from 'otplib';
import { toDataURL } from 'qrcode';

import { TotpPort } from '../../domain/ports/totp.port';

/** Nombre que la aplicacion del telefono muestra encima de la cuenta. */
const EMISOR = 'Duodent';
const SEGUNDOS_POR_PASO = 30;

/**
 * TOTP con `otplib` (SHA-1, 6 digitos, pasos de 30 s: los valores por defecto
 * de RFC 6238 y los unicos que todas las aplicaciones aceptan sin preguntar).
 *
 * `window: 1` acepta el paso anterior y el siguiente. Sin tolerancia, un
 * telefono con el reloj 20 s adelantado fallaria la mitad de las veces; con
 * mas, un codigo visto por encima del hombro serviria varios minutos.
 *
 * Se clona `authenticator` en vez de mutar sus opciones: es un singleton del
 * modulo, y cambiarlo afectaria a cualquier otro uso en el mismo proceso.
 */
@Injectable()
export class OtplibTotpAdapter implements TotpPort {
  private readonly totp = authenticator.clone({ window: 1 });

  generarSecreto(): string {
    return this.totp.generateSecret();
  }

  uriDeAlta(cuenta: string, secreto: string): string {
    return this.totp.keyuri(cuenta, EMISOR, secreto);
  }

  imagenQr(uri: string): Promise<string> {
    return toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 220 });
  }

  verificar(codigo: string, secreto: string): number | null {
    try {
      const epoch = Date.now();
      const verificador = this.totp.clone({ epoch, step: SEGUNDOS_POR_PASO });
      const delta = verificador.checkDelta(codigo, secreto);
      return delta === null
        ? null
        : Math.floor(epoch / (SEGUNDOS_POR_PASO * 1000)) + delta;
    } catch {
      // Un secreto corrupto o un codigo con formato imposible no son un 500:
      // para quien intenta entrar, el codigo simplemente no vale.
      return null;
    }
  }
}
