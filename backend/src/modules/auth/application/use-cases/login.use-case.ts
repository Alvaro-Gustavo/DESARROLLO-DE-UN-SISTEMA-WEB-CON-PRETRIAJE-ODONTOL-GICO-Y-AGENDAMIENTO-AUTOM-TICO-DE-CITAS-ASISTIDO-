import { Inject, Injectable, Logger } from '@nestjs/common';

import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import { EmisorDeSesion } from '../services/emisor-de-sesion.service';
import {
  ContextoDeAcceso,
  MetodoAutenticacion,
} from '../../domain/ports/sesion.repository.port';
import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import { CredencialesInvalidasError } from '../../domain/errors/auth.errors';
import {
  PASSWORD_HASHER,
  PasswordHasherPort,
} from '../../domain/ports/password-hasher.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  USUARIO_REPOSITORY,
  UsuarioRepositoryPort,
} from '../../domain/ports/usuario.repository.port';
import { Email } from '../../domain/value-objects/email.vo';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';

export interface LoginComando {
  readonly email: string;
  readonly password: string;
  readonly acceso: ContextoDeAcceso;
}

/**
 * Lo que devuelve el login: o la sesion, o el aviso de que falta el segundo
 * factor. Union discriminada para que el controlador no pueda escribir las
 * cookies de sesion en el segundo caso sin que el compilador lo note.
 */
export type LoginResultado = LoginConSesion | LoginPendienteDeMfa;

export interface LoginPendienteDeMfa {
  readonly tipo: 'MFA_REQUERIDO';
  /** Token intermedio de 5 minutos; solo vale en `POST /auth/mfa/verificar`. */
  readonly tokenMfa: string;
  readonly tokenMfaDuracionSegundos: number;
}

export interface LoginConSesion {
  readonly tipo: 'SESION';
  readonly accessToken: string;
  /** Vida del access token en segundos; fija el maxAge de su cookie. */
  readonly duracionSegundos: number;
  /**
   * Refresh token recien emitido. Value object y no string, igual que en
   * RefrescarTokenResultado: si alguien loguea el resultado entero, el token
   * sale neutralizado. La presentacion lo desenvuelve con exponer() justo al
   * escribir la cookie.
   */
  readonly refreshTokenPlano: TokenPlano;
  /** Vida del refresh token en segundos; fija el maxAge de su cookie. */
  readonly refreshTokenDuracionSegundos: number;
  readonly usuario: {
    readonly id: string;
    readonly email: string;
    readonly rol: RolUsuario;
  };
}

/**
 * Caso de uso de inicio de sesion.
 *
 * Esta en la capa de aplicacion, no en el dominio, porque orquesta varios
 * colaboradores. Usa @Injectable de Nest —permitido aqui, prohibido en
 * domain/— pero solo depende de los PUERTOS, nunca de sus implementaciones:
 * no sabe que existen Argon2, Prisma ni JWT.
 */
@Injectable()
export class LoginUseCase {
  private readonly logger = new Logger(LoginUseCase.name);

  constructor(
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarios: UsuarioRepositoryPort,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: PasswordHasherPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
    // La emision del par de tokens es IDENTICA a la del acceso federado, asi
    // que vive en un solo sitio. Ver EmisorDeSesion.
    private readonly emisor: EmisorDeSesion,
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenServicePort,
  ) {}

  async ejecutar(comando: LoginComando): Promise<LoginResultado> {
    const ahora = this.reloj.ahora();

    // Un email con formato invalido no es un error de validacion visible: se
    // trata como credencial incorrecta, para no revelar nada al atacante.
    let email: Email;
    let password: PasswordPlana;
    try {
      email = Email.crear(comando.email);
      password = PasswordPlana.crear(comando.password);
    } catch {
      throw new CredencialesInvalidasError();
    }

    const usuario = await this.usuarios.buscarPorEmail(email);

    if (usuario === null || !usuario.activo || usuario.estaBloqueado(ahora)) {
      // Las cuentas inaccesibles comparten respuesta y trabajo criptografico.
      await this.consumirTiempoEquivalente(password);
      throw new CredencialesInvalidasError();
    }

    const passwordCorrecta = await this.hasher.verificar(
      usuario.passwordHash,
      password,
    );

    if (!passwordCorrecta) {
      await this.usuarios.registrarIntentoFallido(usuario.id, ahora);
      throw new CredencialesInvalidasError();
    }

    await this.rehashearSiHaceFalta(usuario.id, usuario.passwordHash, password);

    /*
      CON MFA, LA CONTRASENA CORRECTA NO ABRE SESION: solo da derecho a
      presentar el codigo. El contador de intentos NO se pone a cero aqui sino
      al acertar el codigo; si se reiniciara ahora, quien tuviera la contrasena
      podria probar codigos sin fin intercalando logins correctos.
    */
    if (usuario.mfaActivo) {
      return {
        tipo: 'MFA_REQUERIDO',
        tokenMfa: await this.tokens.firmarTokenMfa(usuario.id, 'PASSWORD'),
        tokenMfaDuracionSegundos: this.tokens.duracionTokenMfaSegundos(),
      };
    }

    await this.usuarios.actualizarEstadoAutenticacion(
      usuario.registrarAccesoExitoso(),
    );

    const sesion = await this.emisor.emitir(usuario, {
      ...comando.acceso,
      metodo: MetodoAutenticacion.PASSWORD,
      conMfa: false,
    });

    return {
      tipo: 'SESION',
      ...sesion,
      usuario: {
        id: usuario.id,
        email: usuario.email.valor,
        rol: usuario.rol,
      },
    };
  }

  /**
   * Hash señuelo con el mismo coste que uno real. El resultado se descarta;
   * lo unico que importa es el tiempo consumido.
   */
  private async consumirTiempoEquivalente(
    password: PasswordPlana,
  ): Promise<void> {
    await this.hasher.hashear(password).catch(() => undefined);
  }

  /**
   * Re-hash transparente (ASVS V2.4.1).
   *
   * El unico instante en que el servidor tiene la contrasena en claro es este:
   * justo despues de verificarla. Si los parametros de Argon2id se endurecen
   * —mas memoria, mas pasadas—, los hashes antiguos quedan por debajo del
   * estandar vigente y no hay forma de actualizarlos sin la contrasena. La
   * alternativa seria forzar un reseteo masivo; aqui cada usuario migra solo,
   * sin enterarse, en su siguiente login.
   *
   * Es silencioso en los dos sentidos: el cliente no ve nada distinto, y un
   * fallo al re-hashear NO tumba el login. La autenticacion ya se resolvio
   * correctamente; negarle el acceso a quien puso bien su contrasena porque
   * una escritura de mantenimiento fallo seria convertir una mejora en una
   * caida. Se registra y se sigue.
   *
   * Coste: anade un hashing Argon2id (~64 MiB, 3 pasadas) a la latencia de ese
   * login concreto. Se paga una sola vez por usuario y por subida de
   * parametros, lo que lo hace despreciable frente a un reseteo masivo.
   */
  private async rehashearSiHaceFalta(
    usuarioId: string,
    hashActual: string,
    password: PasswordPlana,
  ): Promise<void> {
    try {
      if (!this.hasher.necesitaRehash(hashActual)) {
        return;
      }

      const hashNuevo = await this.hasher.hashear(password);
      await this.usuarios.actualizarPasswordHash(usuarioId, hashNuevo);
    } catch (error) {
      // Sin datos del usuario en el mensaje: este log no siempre es privado.
      this.logger.warn(
        `Re-hash transparente fallido: ${
          error instanceof Error ? error.name : 'error desconocido'
        }`,
      );
    }
  }
}

/** Reexportado para los tests: evita importar la entidad por una ruta larga. */
export type { Usuario };
