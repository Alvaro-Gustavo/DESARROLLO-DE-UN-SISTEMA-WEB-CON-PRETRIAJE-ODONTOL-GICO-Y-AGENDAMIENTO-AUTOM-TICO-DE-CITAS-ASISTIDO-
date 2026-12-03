import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';

import { TokenInvalidoError } from '../../domain/errors/auth.errors';
import {
  REFRESH_TOKEN_REPOSITORY,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token.repository.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  TOKEN_HASHER,
  TokenHasherPort,
} from '../../domain/ports/token-hasher.port';
import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import {
  USUARIO_REPOSITORY,
  UsuarioRepositoryPort,
} from '../../domain/ports/usuario.repository.port';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';
import {
  MotivoCierreSesion,
  SESION_REPOSITORY,
  SesionRepositoryPort,
} from '../../domain/ports/sesion.repository.port';

export interface RefrescarTokenComando {
  /** El token tal y como llego en la cookie. Sin validar todavia. */
  readonly refreshToken: string;
}

export interface RefrescarTokenResultado {
  readonly accessToken: string;
  /** Vida del access token en segundos; fija el maxAge de su cookie. */
  readonly duracionSegundos: number;
  /**
   * El refresh token nuevo. Se devuelve como value object y no como string
   * para que siga neutralizado si alguien loguea el resultado entero: la
   * presentacion lo desenvuelve con exponer() justo al escribir la cookie.
   */
  readonly refreshTokenPlano: TokenPlano;
  /** Instante de caducidad del refresh nuevo, ya persistido en la fila. */
  readonly refreshTokenExpiraEn: Date;
  /** Misma caducidad en segundos; fija el maxAge de la cookie de refresh. */
  readonly refreshTokenDuracionSegundos: number;
}

/**
 * Renovacion del par de tokens con rotacion y expiracion de familia.
 *
 * Rotacion: cada refresh token se canjea UNA sola vez. Al usarlo se revoca y
 * se emite uno nuevo, de modo que un token robado deja de servir en cuanto el
 * usuario legitimo renueva.
 *
 * Expiracion de familia: si reaparece un token ya revocado, alguien esta
 * reutilizando uno consumido. Puede ser el cliente legitimo reintentando tras
 * un fallo de red, o puede ser un atacante con una copia robada — y no hay
 * forma de distinguirlos. Se cierra la sesion a la que pertenece el token.
 *
 * Igual que LoginUseCase: vive en aplicacion porque orquesta colaboradores, y
 * depende unicamente de puertos. No sabe que existen Prisma, SHA-256 ni JWT.
 */
@Injectable()
export class RefrescarTokenUseCase {
  constructor(
    @Inject(REFRESH_TOKEN_REPOSITORY)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarios: UsuarioRepositoryPort,
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenServicePort,
    @Inject(TOKEN_HASHER)
    private readonly hasher: TokenHasherPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
    @Inject(SESION_REPOSITORY)
    private readonly sesiones: SesionRepositoryPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(
    comando: RefrescarTokenComando,
  ): Promise<RefrescarTokenResultado> {
    const ahora = this.reloj.ahora();

    // Un token con formato invalido no puede existir en la base: se rechaza
    // sin consultarla. Mismo criterio que el email en LoginUseCase — el error
    // es el generico, no uno de validacion que confirme la forma esperada.
    let tokenPresentado: TokenPlano;
    try {
      tokenPresentado = TokenPlano.crear(comando.refreshToken);
    } catch {
      throw new TokenInvalidoError();
    }

    // Sobre la comparacion en tiempo constante: aqui NO se usa
    // crypto.timingSafeEqual, y es una decision deliberada.
    //
    // El token se busca por su hash SHA-256 en una columna UNIQUE indexada, asi
    // que la comparacion real la hace PostgreSQL sobre el indice y no es —ni
    // puede ser— de tiempo constante. Anadir un timingSafeEqual sobre el hash
    // devuelto solo daria una sensacion de proteccion sobre una via que ya se
    // recorrio de forma variable.
    //
    // Y no hace falta: un ataque por temporizacion necesita refinar el secreto
    // caracter a caracter, lo que exige controlar la entrada que se compara.
    // Aqui lo comparado es el SHA-256 de un token de 256 bits aleatorios: para
    // acercar ese hash al almacenado habria que resolver preimagenes de
    // SHA-256, no ajustar bytes. El espacio de busqueda (2^256) es la defensa,
    // no el tiempo de comparacion.
    //
    // Donde SI importa es en el CsrfGuard, porque alli se comparan dos valores
    // que el atacante puede proponer libremente. Por eso alli si esta puesto.
    const registro = await this.refreshTokens.buscarPorHash(
      this.hasher.hashear(tokenPresentado),
    );

    if (registro === null) {
      throw new TokenInvalidoError();
    }

    if (registro.estaExpirado(ahora)) {
      throw new TokenInvalidoError();
    }

    // Reutilizacion detectada. La revocacion masiva va ANTES de lanzar: si se
    // lanzara primero, el efecto defensivo no llegaria a ejecutarse nunca.
    if (registro.revocado) {
      await this.reaccionarATokenRevocado(registro.usuarioId, registro.sesionId);
      throw new TokenInvalidoError();
    }

    const usuario = await this.usuarios.buscarPorId(registro.usuarioId);

    // Se comprueba `activo` directamente en vez de llamar a
    // asegurarPuedeAutenticarse(): ese metodo distingue entre cuenta inactiva y
    // bloqueada, y esa distincion no debe salir de aqui. Ademas el bloqueo por
    // intentos fallidos protege el login contra fuerza bruta sobre la
    // contrasena; no tiene sentido aplicarlo a quien ya presento un token
    // valido. Una cuenta desactivada si corta la renovacion, y lo hace con el
    // error generico para no confirmarle nada a quien tenga el token robado.
    if (usuario === null || !usuario.activo || registro.sesionId === null) {
      throw new TokenInvalidoError();
    }

    const refreshTokenNuevo = this.tokens.generarRefreshToken();
    const duracionRefresh = this.tokens.duracionRefreshTokenSegundos();
    const expiraEn = new Date(ahora.getTime() + duracionRefresh * 1000);

    const accessToken = await this.tokens.firmarAccessToken({
      sub: usuario.id,
      rol: usuario.rol,
      sid: registro.sesionId,
    });

    const rotado = await this.refreshTokens.rotar(
      registro.id,
      {
        usuarioId: usuario.id,
        tokenHash: this.hasher.hashear(refreshTokenNuevo),
        expiraEn,
        sesionId: registro.sesionId,
      },
      ahora,
    );

    if (!rotado) {
      const vigente = await this.refreshTokens.buscarPorHash(registro.tokenHash);
      if (vigente?.revocado) {
        await this.reaccionarATokenRevocado(registro.usuarioId, registro.sesionId);
      }
      throw new TokenInvalidoError();
    }

    return {
      accessToken,
      duracionSegundos: this.tokens.duracionAccessTokenSegundos(),
      refreshTokenPlano: refreshTokenNuevo,
      refreshTokenExpiraEn: expiraEn,
      refreshTokenDuracionSegundos: duracionRefresh,
    };
  }

  /** La familia corresponde a una sesion. Los tokens antiguos carecen de ese vinculo. */
  private async reaccionarATokenRevocado(
    usuarioId: string,
    sesionId: string | null,
  ): Promise<void> {
    const motivo = MotivoCierreSesion.REUTILIZACION_DE_TOKEN;
    const cerradas =
      sesionId === null
        ? await this.sesiones.cerrarTodasDelUsuario(usuarioId, motivo)
        : Number(await this.sesiones.cerrar(usuarioId, sesionId, motivo));

    if (cerradas === 0) {
      return;
    }

    this.auditoria.registrar({
      accion: AccionAuditada.SESION_REVOCADA,
      traceId: randomUUID(),
      usuarioId,
      recursoAfectado:
        sesionId === null ? `usuarios/${usuarioId}/sesiones` : `sesiones/${sesionId}`,
      metadata: {
        motivo: MotivoCierreSesion.REUTILIZACION_DE_TOKEN,
        sesionesCerradas: cerradas,
      },
    });
  }
}
