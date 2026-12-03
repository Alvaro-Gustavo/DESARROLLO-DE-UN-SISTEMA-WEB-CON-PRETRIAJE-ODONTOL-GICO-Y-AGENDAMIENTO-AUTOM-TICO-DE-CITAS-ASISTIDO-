import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';

import { RolUsuario } from '../../domain/entities/usuario.entity';
import {
  REFRESH_TOKEN_REPOSITORY,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token.repository.port';
import {
  ContextoDeAcceso,
  MetodoAutenticacion,
  SESION_REPOSITORY,
  SesionRepositoryPort,
} from '../../domain/ports/sesion.repository.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  TOKEN_HASHER,
  TokenHasherPort,
} from '../../domain/ports/token-hasher.port';
import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';

export interface SesionEmitida {
  readonly accessToken: string;
  /** Vida del access token en segundos; fija el maxAge de su cookie. */
  readonly duracionSegundos: number;
  /**
   * Value object y no string: si alguien loguea el resultado entero, el token
   * sale neutralizado. La presentacion lo desenvuelve con `exponer()` justo al
   * escribir la cookie.
   */
  readonly refreshTokenPlano: TokenPlano;
  readonly refreshTokenDuracionSegundos: number;
  /** Fila de `sesiones` que se abrio. */
  readonly sesionId: string;
}

/** Como entro la persona: lo que se anota en `sesiones` y en la auditoria. */
export interface AccesoAutenticado extends ContextoDeAcceso {
  readonly metodo: MetodoAutenticacion;
  readonly conMfa: boolean;
}

/**
 * Emision del par de tokens de una sesion.
 *
 * EXISTE PARA QUE NO HAYA DOS FORMAS DE ABRIR SESION. Desde que la
 * autenticacion federada se sumo al inicio de sesion con contrasena, el sistema
 * tiene dos puertas de entrada — y la parte que ocurre DESPUES de comprobar la
 * identidad es identica en ambas: generar el refresh token, persistir su hash y
 * firmar el access token.
 *
 * Duplicarla seria barato de escribir y caro de mantener. El fallo concreto que
 * esto evita: si una de las dos vias olvidara `refreshTokens.guardar(...)`,
 * emitiria un access token perfectamente valido para una sesion que NO se puede
 * renovar. No fallaria en las pruebas ni en el primer uso; fallaria cuando ese
 * access token caducara, minutos despues, con una sesion que se cae sola y sin
 * ningun error que apunte a la causa.
 *
 * NO COMPRUEBA IDENTIDAD NI AUTORIZA NADA. Quien llega aqui ya demostro quien
 * es. El rol se recibe y se firma; decidirlo es de quien llama.
 */
@Injectable()
export class EmisorDeSesion {
  constructor(
    @Inject(REFRESH_TOKEN_REPOSITORY)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(TOKEN_HASHER)
    private readonly tokenHasher: TokenHasherPort,
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenServicePort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
    @Inject(SESION_REPOSITORY)
    private readonly sesiones: SesionRepositoryPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
  ) {}

  /**
   * Abre una sesion nueva para el usuario indicado.
   *
   * Cada llamada abre una FAMILIA NUEVA e independiente de refresh tokens: no
   * se revocan los anteriores, porque eso expulsaria las demas sesiones de esa
   * persona (movil, consultorio) cada vez que entra desde otro sitio. La
   * revocacion masiva se reserva para la senal que si la justifica, que es la
   * reutilizacion detectada en `RefrescarTokenUseCase`.
   */
  async emitir(
    usuario: {
      readonly id: string;
      readonly rol: RolUsuario;
    },
    acceso: AccesoAutenticado,
  ): Promise<SesionEmitida> {
    const ahora = this.reloj.ahora();

    // La sesion se abre ANTES que el token, que la referencia. Si algo falla
    // despues queda una sesion sin tokens: inofensiva (nada la puede renovar) y
    // visible para el administrador, que es mejor que un token sin sesion.
    const sesionId = await this.sesiones.abrir({
      usuarioId: usuario.id,
      ip: acceso.ip,
      navegador: acceso.navegador,
      metodo: acceso.metodo,
      conMfa: acceso.conMfa,
    });

    const refreshTokenPlano = this.tokens.generarRefreshToken();
    const refreshTokenDuracionSegundos =
      this.tokens.duracionRefreshTokenSegundos();

    // Se persiste el HASH, nunca el token en claro: si alguien lee la tabla
    // refresh_tokens debe encontrar valores inservibles (ASVS V3.2.2).
    await this.refreshTokens.guardar({
      usuarioId: usuario.id,
      tokenHash: this.tokenHasher.hashear(refreshTokenPlano),
      expiraEn: new Date(ahora.getTime() + refreshTokenDuracionSegundos * 1000),
      sesionId,
    });

    /*
      La firma va DESPUES de persistir, y el orden importa. Si `guardar()`
      falla, la operacion entera lanza y no se entrega ninguna credencial. Al
      reves se emitiria un access token valido para una sesion imposible de
      renovar.
    */
    const accessToken = await this.tokens.firmarAccessToken({
      sub: usuario.id,
      rol: usuario.rol,
      sid: sesionId,
    });

    this.auditoria.registrar({
      accion: AccionAuditada.LOGIN_EXITOSO,
      traceId: randomUUID(),
      usuarioId: usuario.id,
      recursoAfectado: `sesiones/${sesionId}`,
      metadata: { metodo: acceso.metodo, conMfa: acceso.conMfa },
    });

    return {
      accessToken,
      duracionSegundos: this.tokens.duracionAccessTokenSegundos(),
      refreshTokenPlano,
      refreshTokenDuracionSegundos,
      sesionId,
    };
  }
}
