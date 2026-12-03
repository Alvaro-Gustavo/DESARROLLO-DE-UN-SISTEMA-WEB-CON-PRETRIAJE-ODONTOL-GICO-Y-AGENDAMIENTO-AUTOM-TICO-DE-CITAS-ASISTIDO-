import { Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

import type {
  MensajeDeCorreo,
  TransporteDeCorreoPort,
} from '../domain/ports/transporte-de-correo.port';

export interface ConfiguracionSmtp {
  readonly host: string;
  readonly puerto: number;
  readonly seguro: boolean;
  readonly usuario: string | null;
  readonly contrasena: string | null;
  readonly remitente: string;
}

/**
 * Envio por SMTP con Nodemailer. Sirve cualquier proveedor con SMTP (Gmail,
 * SendGrid, Resend, Mailtrap...): ver `SMTP_HOST` en env.validation.ts.
 */
export class TransporteSmtp implements TransporteDeCorreoPort {
  readonly configurado = true;
  private readonly smtp: Transporter;

  constructor(private readonly config: ConfiguracionSmtp) {
    this.smtp = createTransport({
      host: config.host,
      port: config.puerto,
      secure: config.seguro,
      auth:
        config.usuario === null
          ? undefined
          : { user: config.usuario, pass: config.contrasena ?? '' },
      // Un SMTP colgado no debe retener al despachador indefinidamente.
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async enviar(mensaje: MensajeDeCorreo): Promise<void> {
    await this.smtp.sendMail({
      from: this.config.remitente,
      to: mensaje.para,
      subject: mensaje.asunto,
      html: mensaje.html,
      text: mensaje.texto,
      attachments: mensaje.adjuntos.map((adjunto) => ({
        filename: adjunto.nombre,
        path: adjunto.ruta,
        cid: adjunto.cid,
      })),
    });
  }
}

/**
 * Sin `SMTP_HOST`: no envia nada y lo dice UNA vez al arrancar. Los avisos se
 * siguen encolando; saldran cuando haya servidor.
 */
export class TransporteNoConfigurado implements TransporteDeCorreoPort {
  readonly configurado = false;
  private readonly logger = new Logger(TransporteNoConfigurado.name);

  enviar(mensaje: MensajeDeCorreo): Promise<void> {
    // Nunca deberia llamarse: el despachador mira `configurado` antes.
    this.logger.warn(`Correo no enviado (sin SMTP): «${mensaje.asunto}»`);
    return Promise.resolve();
  }
}
