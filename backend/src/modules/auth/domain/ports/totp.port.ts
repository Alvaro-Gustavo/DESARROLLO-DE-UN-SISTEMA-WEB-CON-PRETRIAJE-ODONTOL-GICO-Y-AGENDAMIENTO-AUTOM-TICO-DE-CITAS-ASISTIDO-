export const TOTP_PORT = Symbol('TOTP_PORT');

/**
 * Codigos de un solo uso basados en tiempo (TOTP, RFC 6238): los seis digitos
 * que muestran Google Authenticator, Microsoft Authenticator o Authy.
 *
 * Es un puerto para que los casos de uso no dependan de `otplib` y para que las
 * pruebas puedan fijar que codigo es valido sin manipular el reloj.
 */
export interface TotpPort {
  /** Secreto nuevo en base32, el formato que esperan las aplicaciones. */
  generarSecreto(): string;

  /** URI `otpauth://totp/...` que la aplicacion lee del QR. */
  uriDeAlta(cuenta: string, secreto: string): string;

  /** La misma URI pintada como QR, en data URL PNG para un `<img>`. */
  imagenQr(uri: string): Promise<string>;

  /**
   * Devuelve el paso TOTP coincidente o null. Admite 30 s de tolerancia.
   */
  verificar(codigo: string, secreto: string): number | null;
}
