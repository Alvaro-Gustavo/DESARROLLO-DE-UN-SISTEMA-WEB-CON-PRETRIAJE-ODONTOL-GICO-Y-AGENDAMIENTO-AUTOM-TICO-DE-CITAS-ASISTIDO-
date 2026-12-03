import { RolUsuario } from '../entities/usuario.entity';
import { TokenPlano } from '../value-objects/token-plano.vo';

export const TOKEN_SERVICE = Symbol('TOKEN_SERVICE');

/**
 * Como se paso el primer factor: contrasena o Google. Viaja dentro del token
 * intermedio para que la sesion que se abre al acertar el codigo quede
 * registrada con el metodo real.
 */
export type MetodoDelPrimerPaso = 'PASSWORD' | 'GOOGLE' | 'FACEBOOK';

export interface TokenMfaVerificado {
  readonly usuarioId: string;
  readonly metodo: MetodoDelPrimerPaso;
}

/** Contenido del JWT de acceso. Sin PII: ni email ni nombre. */
export interface PayloadToken {
  readonly sub: string;
  readonly rol: RolUsuario;
  readonly sid: string;
}

export interface AccessTokenVerificado extends PayloadToken {
  readonly exp: number;
}

export interface TokenServicePort {
  firmarAccessToken(payload: PayloadToken): Promise<string>;
  verificarAccessToken(token: string): Promise<AccessTokenVerificado>;
  sesionVigente(payload: AccessTokenVerificado): Promise<boolean>;
  /** Vida del access token en segundos; la presentacion la usa para el maxAge de la cookie. */
  duracionAccessTokenSegundos(): number;

  /**
   * Genera un refresh token OPACO: 32 bytes aleatorios en hexadecimal, no un
   * JWT firmado.
   *
   * Un refresh token no necesita ser verificable sin consultar la base — al
   * contrario, DEBE consultarse para comprobar que no fue revocado. Un JWT
   * aqui solo anadiria claims que se filtran si el token se intercepta, sin
   * aportar nada: la fuente de verdad es la fila, no la firma.
   */
  generarRefreshToken(): TokenPlano;

  /** Vida del refresh token en segundos; fija el maxAge de su cookie y el expiraEn de la fila. */
  duracionRefreshTokenSegundos(): number;

  /**
   * Token del paso intermedio del login con MFA: la contrasena ya se comprobo y
   * falta el codigo. Vive 5 minutos y SOLO sirve para `POST /auth/mfa/verificar`:
   * lleva una audiencia propia, asi que el guard de sesion lo rechaza aunque la
   * firma sea valida, y a la inversa un access token no vale aqui.
   */
  firmarTokenMfa(usuarioId: string, metodo: MetodoDelPrimerPaso): Promise<string>;
  /** Lanza si la firma, la audiencia o el plazo fallan. */
  verificarTokenMfa(token: string): Promise<TokenMfaVerificado>;
  duracionTokenMfaSegundos(): number;
}
