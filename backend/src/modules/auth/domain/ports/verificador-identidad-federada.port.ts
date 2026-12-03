/**
 * Lo que el proveedor externo (Google) afirma de quien inicia sesion.
 *
 * Desde el 2026-10-11 lo produce la estrategia de passport
 * (`GoogleStrategy.validate`) tras canjear el codigo de autorizacion; antes lo
 * producia la verificacion de un ID token de Google Identity Services.
 *
 * Solo se usa para LOCALIZAR o CREAR la cuenta. Rol, estado y bloqueo salen
 * siempre de la base, nunca de aqui.
 */
export interface IdentidadFederada {
  readonly subject?: string;
  readonly email: string;
  /** `email_verified` del proveedor. Ausente cuenta como NO verificado. */
  readonly emailVerificado: boolean;
  /** Nombre visible en Google. Solo para SUGERIR el nombre de la ficha. */
  readonly nombre: string | null;
}
