import { Inject, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  AccesoFederadoSoloPacientesError,
  CorreoFederadoNoVerificadoError,
  IdentidadFederadaInvalidaError,
} from '../../domain/errors/auth.errors';
import { CorreoYaRegistradoError } from '../../domain/errors/usuarios.errors';
import {
  ADMINISTRACION_USUARIOS_REPOSITORY,
  AdministracionUsuariosRepositoryPort,
} from '../../domain/ports/administracion-usuarios.repository.port';
import {
  PASSWORD_HASHER,
  PasswordHasherPort,
} from '../../domain/ports/password-hasher.port';
import {
  USUARIO_REPOSITORY,
  UsuarioRepositoryPort,
} from '../../domain/ports/usuario.repository.port';
import type { IdentidadFederada } from '../../domain/ports/verificador-identidad-federada.port';
import { Email } from '../../domain/value-objects/email.vo';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';
import { EmisorDeSesion } from '../services/emisor-de-sesion.service';
import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import {
  ContextoDeAcceso,
  MetodoAutenticacion,
} from '../../domain/ports/sesion.repository.port';

export interface LoginFederadoComando {
  /** Lo que la estrategia de Google obtuvo tras canjear el codigo. */
  readonly identidad: IdentidadFederada;
  readonly acceso: ContextoDeAcceso;
}

/**
 * La sesion, o el aviso de que el paciente tiene MFA activo y falta el codigo:
 * Google cubre el primer factor, no el segundo.
 */
export type LoginFederadoResultado =
  | LoginFederadoConSesion
  | LoginFederadoPendienteDeMfa;

export interface LoginFederadoPendienteDeMfa {
  readonly tipo: 'MFA_REQUERIDO';
  readonly tokenMfa: string;
  readonly tokenMfaDuracionSegundos: number;
}

export interface LoginFederadoConSesion {
  readonly tipo: 'SESION';
  readonly accessToken: string;
  readonly duracionSegundos: number;
  readonly refreshTokenPlano: TokenPlano;
  readonly refreshTokenDuracionSegundos: number;
  readonly usuario: {
    readonly id: string;
    readonly email: string;
    readonly rol: RolUsuario;
  };
  /** La cuenta se creo en este inicio de sesion. */
  readonly cuentaNueva: boolean;
  /**
   * Es un PACIENTE sin ficha clinica: el portal tiene que pedirle la fecha de
   * nacimiento (que Google no da) antes de dejarle reservar.
   */
  readonly fichaPendiente: boolean;
}

/**
 * Inicio de sesion con Google, CON ALTA AUTOMATICA DE PACIENTES (2026-10-11).
 *
 * CAMBIO DE POLITICA, DECIDIDO EXPLICITAMENTE: hasta esta fecha el acceso
 * federado solo entraba en cuentas existentes («la federacion sustituye la
 * contrasena, no la autorizacion»). Ahora, si el correo no tiene cuenta, se
 * crea — y SIEMPRE con el rol menos privilegiado, PACIENTE. El riesgo que
 * motivaba la politica anterior era «no hay rol seguro que asignar»; PACIENTE
 * solo ve lo suyo (sus citas, su ficha, sus pagos), asi que una cuenta creada
 * por quien abre una cuenta de Google no alcanza nada ajeno. El personal sigue
 * dandose de alta por un administrador: ningun camino de aqui crea otro rol.
 *
 * LO QUE NO CAMBIA:
 *   - El correo tiene que venir VERIFICADO por Google. Sin eso, cualquiera que
 *     conociera una direccion entraria en la cuenta de su dueno.
 *   - Una cuenta YA EXISTENTE entra con su rol de la base, sea cual sea: un
 *     odontologo que use Google sigue siendo odontologo, y nada de lo que diga
 *     Google cambia un privilegio.
 *   - Desactivacion y bloqueo temporal se respetan igual que con contrasena.
 *
 * LA FICHA DEL PACIENTE NO SE CREA AQUI: `pacientes.fecha_nacimiento` es
 * obligatoria y Google no la da. Se devuelve `fichaPendiente` y el portal la
 * pide en el primer acceso (`POST /pacientes/mi-ficha`), con el nombre de Google
 * ya sugerido.
 */
@Injectable()
export class LoginFederadoUseCase {
  constructor(
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarios: UsuarioRepositoryPort,
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly cuentas: AdministracionUsuariosRepositoryPort,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: PasswordHasherPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
    private readonly emisor: EmisorDeSesion,
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenServicePort,
  ) {}

  async ejecutar(
    comando: LoginFederadoComando,
  ): Promise<LoginFederadoResultado> {
    const ahora = this.reloj.ahora();
    const { identidad } = comando;

    if (!identidad.emailVerificado) {
      throw new CorreoFederadoNoVerificadoError();
    }

    // Mismo value object que el login con contrasena: minusculas y recorte, para
    // que «Lucia@Gmail.com» encuentre la fila guardada como «lucia@gmail.com».
    let email: Email;
    try {
      email = Email.crear(identidad.email);
    } catch {
      throw new IdentidadFederadaInvalidaError();
    }

    let usuario = await this.usuarios.buscarPorEmail(email);
    let cuentaNueva = false;

    if (usuario === null) {
      usuario = await this.crearPaciente(email);
      cuentaNueva = true;
    }

    /*
      SOLO PACIENTES. Una cuenta de personal que existe con este correo se
      rechaza aunque Google haya verificado la identidad: el personal tiene
      segundo factor y Google no pasa por el, asi que aceptarlo convertiria
      «controlar el Gmail» en «saltarse el MFA». Va ANTES de tocar el contador
      de intentos o de abrir nada: el rechazo no deja rastro en la cuenta.
    */
    if (usuario.rol !== RolUsuario.PACIENTE) {
      throw new AccesoFederadoSoloPacientesError();
    }

    usuario.asegurarPuedeAutenticarse(ahora);

    /*
      CON MFA, GOOGLE ES SOLO EL PRIMER FACTOR. Igual que la contrasena en
      `LoginUseCase`: no se abre sesion ni se reinicia el contador hasta acertar
      el codigo. El token intermedio lleva `GOOGLE` para que la sesion que se
      abra despues quede registrada con su via real.
    */
    if (usuario.mfaActivo) {
      return {
        tipo: 'MFA_REQUERIDO',
        tokenMfa: await this.tokens.firmarTokenMfa(usuario.id, 'GOOGLE'),
        tokenMfaDuracionSegundos: this.tokens.duracionTokenMfaSegundos(),
      };
    }

    await this.usuarios.actualizarEstadoAutenticacion(
      usuario.registrarAccesoExitoso(),
    );

    const fichaPendiente =
      usuario.rol === RolUsuario.PACIENTE &&
      (await this.perfilesDePaciente.resolverPacienteIdPorUsuario(usuario.id)) ===
        null;

    const sesion = await this.emisor.emitir(usuario, {
      ...comando.acceso,
      metodo: MetodoAutenticacion.GOOGLE,
      conMfa: false,
    });

    return {
      tipo: 'SESION',
      ...sesion,
      usuario: { id: usuario.id, email: usuario.email.valor, rol: usuario.rol },
      cuentaNueva,
      fichaPendiente,
    };
  }

  /**
   * Alta de la cuenta PACIENTE.
   *
   * LA CONTRASENA ES ALEATORIA E INSERVIBLE: 48 bytes que nadie conoce, pasados
   * por Argon2id como cualquier otra (la columna exige ese formato por CHECK).
   * La cuenta solo puede entrar por Google, hasta que un administrador le
   * restablezca una contrasena si la persona la pide.
   *
   * CARRERA: dos vueltas simultaneas del mismo correo (doble clic, dos
   * pestanas) chocan en el UNIQUE de `email`. La perdedora relee la cuenta que
   * creo la ganadora en vez de fallar.
   */
  private async crearPaciente(email: Email): Promise<Usuario> {
    const passwordHash = await this.hasher.hashear(
      PasswordPlana.crear(randomBytes(48).toString('base64url')),
    );

    try {
      const usuario = await this.cuentas.crear({
        email,
        rol: RolUsuario.PACIENTE,
        passwordHash,
      });

      this.auditoria.registrar({
        accion: AccionAuditada.USUARIO_CREADO,
        traceId: randomUUID(),
        // Se creo a si misma: el actor es la propia cuenta.
        usuarioId: usuario.id,
        recursoAfectado: `usuarios/${usuario.id}`,
        metadata: { rol: usuario.rol, origen: 'GOOGLE' },
      });

      return usuario;
    } catch (error) {
      if (error instanceof CorreoYaRegistradoError) {
        const existente = await this.usuarios.buscarPorEmail(email);
        if (existente !== null) {
          return existente;
        }
      }
      throw error;
    }
  }
}
