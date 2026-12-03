import {
  Body,
  ConflictException,
  UnauthorizedException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { randomBytes, randomUUID } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';

import { DomainError } from '../../../../shared/domain/errors/domain.error';
import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import {
  CSRF_COOKIE,
  CsrfGuard,
} from '../../../../shared/presentation/guards/csrf.guard';
import { CerrarSesionUseCase } from '../../application/use-cases/cerrar-sesion.use-case';
import { LoginFederadoUseCase } from '../../application/use-cases/login-federado.use-case';
import { LoginUseCase } from '../../application/use-cases/login.use-case';
import { RefrescarTokenUseCase } from '../../application/use-cases/refrescar-token.use-case';
import { VerificarMfaUseCase } from '../../application/use-cases/verificar-mfa.use-case';
import {
  AccesoFederadoSoloPacientesError,
  CorreoFederadoNoVerificadoError,
  CuentaBloqueadaError,
  CuentaInactivaError,
  TokenInvalidoError,
} from '../../domain/errors/auth.errors';
import type { IdentidadFederada } from '../../domain/ports/verificador-identidad-federada.port';
import {
  COOKIE_MFA,
  COOKIE_REFRESH,
  COOKIE_SESION,
  RUTA_MFA,
  RUTA_COOKIE_REFRESH,
  RUTA_COOKIE_REFRESH_ANTERIOR,
  opcionesDeCookiesDeAuth,
} from '../cookies';
import { contextoDeAcceso } from '../contexto-de-acceso';
import { Publico } from '../decorators/publico.decorator';
import { AltaPacienteService, DURACION_ALTA_GOOGLE } from '../../infrastructure/services/alta-paciente.service';
import { ConfirmarRegistroDto, DatosPerfilPacienteDto, RegistrarPacienteDto } from '../dtos/alta-paciente.dto';
import { LoginDto } from '../dtos/login.dto';
import { CodigoMfaDto } from '../dtos/mfa.dto';
import {
  GoogleCallbackGuard,
  GoogleInicioGuard,
  googleConfigurado,
  type PeticionGoogle,
} from '../guards/google-oauth.guards';

/**
 * Cookie con el nombre que dio Google, para SUGERIRLO en el formulario de la
 * ficha. Legible desde JavaScript a proposito (es el propio nombre del
 * usuario, no una credencial) y de vida corta: solo tiene sentido en el primer
 * acceso.
 */
export const COOKIE_NOMBRE_SUGERIDO = 'duodent_nombre_sugerido';

/** Adonde va cada desenlace del viaje a Google. Rutas relativas: mismo origen. */
const COOKIE_ALTA_GOOGLE = 'duodent_alta_google';
const RUTA_ALTA_GOOGLE = '/auth/complete-profile';
const DESTINO_SESION = '/inicio';
const DESTINO_FICHA_PENDIENTE = '/portal-paciente';
/** El login abre directamente el paso del codigo (cuenta con MFA activo). */
const DESTINO_SEGUNDO_FACTOR = '/login?paso=mfa';
const destinoDeError = (codigo: string): string =>
  `/login?error=google-${codigo}`;

/**
 * Respuesta al personal que intenta entrar con Google: un 403 de verdad, no
 * una redireccion con estado 302. El cuerpo es una pagina minima que devuelve
 * al login con el aviso, porque esto es una navegacion del navegador y un JSON
 * de error dejaria a la persona ante una pantalla en blanco.
 */
const PAGINA_SOLO_PACIENTES = `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0;url=${destinoDeError('solo-pacientes')}">
<title>Acceso no permitido</title></head>
<body><p>El acceso con Google es solo para pacientes.
<a href="${destinoDeError('solo-pacientes')}">Volver al inicio de sesion</a></p></body></html>`;

/** Lo que responde el login cuando falta el segundo factor. */
export interface RespuestaMfaRequerido {
  readonly mfaRequerido: true;
}


@Controller('auth')
export class AuthController {
  constructor(
    private readonly altaPaciente: AltaPacienteService,
    private readonly loginUseCase: LoginUseCase,
    private readonly loginFederadoUseCase: LoginFederadoUseCase,
    private readonly refrescarTokenUseCase: RefrescarTokenUseCase,
    private readonly cerrarSesionUseCase: CerrarSesionUseCase,
    private readonly verificarMfaUseCase: VerificarMfaUseCase,
    private readonly config: ConfigService,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  private readonly logger = new Logger(AuthController.name);

  @Post('register')
  @Publico()
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  async registrarPaciente(@Body() datos: RegistrarPacienteDto): Promise<void> {
    await this.altaPaciente.registrar(datos);
  }

  @Post('verify-registration')
  @Publico()
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirmarRegistro(@Body() datos: ConfirmarRegistroDto): Promise<void> {
    await this.altaPaciente.confirmarRegistro(datos.token, datos.password);
  }

  @Get('complete-profile')
  @Publico()
  async consultarAltaGoogle(@Req() peticion: Request) {
    return this.altaPaciente.consultarGoogle(this.leerCookieAlta(peticion));
  }

  @Post('complete-profile')
  @Publico()
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async completarAltaGoogle(
    @Body() datos: DatosPerfilPacienteDto,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ) {
    const alta = await this.altaPaciente.completarGoogle(this.leerCookieAlta(peticion), datos);
    const resultado = await this.loginFederadoUseCase.ejecutar({
      identidad: { email: alta.email, emailVerificado: true, nombre: null },
      acceso: contextoDeAcceso(peticion),
    });
    respuesta.clearCookie(COOKIE_ALTA_GOOGLE, this.opcionesCookieAlta());
    return { destino: this.escribirSesionGoogle(respuesta, resultado) };
  }

  private leerCookieAlta(peticion: Request): string {
    const token = (peticion.cookies as Record<string, unknown> | undefined)?.[COOKIE_ALTA_GOOGLE];
    if (typeof token !== 'string' || token.length === 0) {
      throw new UnauthorizedException('El registro con Google venció. Vuelve a iniciar el proceso');
    }
    return token;
  }

  private opcionesCookieAlta(): CookieOptions {
    return { ...this.opcionesCookieBase(), httpOnly: true, path: RUTA_ALTA_GOOGLE };
  }

  /**
   * Emite el token CSRF. Se llama antes del login, desde el formulario.
   *
   * Esta cookie NO es HttpOnly a proposito: el cliente tiene que leerla para
   * reenviarla en la cabecera x-csrf-token. Ahi esta la proteccion — un sitio
   * de terceros puede hacer que el navegador envie la cookie, pero no puede
   * leerla por la same-origin policy.
   */
  @Post('csrf')
  @Publico()
  @HttpCode(HttpStatus.OK)
  emitirTokenCsrf(@Res({ passthrough: true }) respuesta: Response): {
    csrfToken: string;
  } {
    const token = randomBytes(32).toString('hex');

    respuesta.cookie(CSRF_COOKIE, token, {
      ...this.opcionesCookieBase(),
      httpOnly: false, // deliberado: el cliente debe poder leerlo
    });

    return { csrfToken: token };
  }

  /**
   * Inicio de sesion.
   *
   * Rate limiting: 5 intentos por minuto y por IP. Es mas estricto que el
   * limite global porque el login es el objetivo natural de la fuerza bruta.
   * Complementa —no sustituye— el bloqueo por cuenta de Usuario: aquel protege
   * a un usuario concreto, este frena el barrido de muchas cuentas desde una IP.
   */
  @Post('login')
  @Publico()
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<{ accessToken: string } | RespuestaMfaRequerido> {
    const resultado = await this.loginUseCase.ejecutar({
      email: dto.email,
      password: dto.password,
      acceso: contextoDeAcceso(peticion),
    });

    /*
      SEGUNDO FACTOR PENDIENTE: ninguna cookie de sesion. Solo la del token
      intermedio, HttpOnly y limitada a /auth/mfa, de modo que ni un script ni
      otra ruta pueden usarla. El cuerpo solo dice que hace falta el codigo.
    */
    if (resultado.tipo === 'MFA_REQUERIDO') {
      respuesta.cookie(COOKIE_MFA, resultado.tokenMfa, {
        ...this.opcionesCookieBase(),
        httpOnly: true,
        path: RUTA_MFA,
        maxAge: resultado.tokenMfaDuracionSegundos * 1000,
      });

      return { mfaRequerido: true };
    }

    respuesta.cookie(COOKIE_SESION, resultado.accessToken, {
      ...this.opcionesCookieBase(),
      httpOnly: true,
      maxAge: resultado.duracionSegundos * 1000,
    });

    // El refresh token se escribe con el MISMO helper que usa /auth/refresh,
    // no con un objeto de opciones propio. Asi no puede quedar una cookie
    // emitida en login con flags distintos a la que emite la rotacion: el
    // navegador las trataria como dos cookies diferentes y la sesion se
    // romperia de forma silenciosa en la primera renovacion.
    this.escribirCookieRefresh(
      respuesta,
      resultado.refreshTokenPlano.exponer(),
      resultado.refreshTokenDuracionSegundos,
    );

    // El refresh token NUNCA sale en el cuerpo: su unico canal es la cookie
    // HttpOnly restringida a /auth. El access token si, para igualar
    // el contrato de /auth/refresh — es de vida corta y ademas sigue yendo en
    // su cookie. Contrapartida asumida: al estar en el cuerpo, un cliente
    // puede guardarlo donde un XSS lo alcance, cosa que HttpOnly evitaba
    // cuando no se devolvia.
    return { accessToken: resultado.accessToken };
  }

  /**
   * Segundo paso del login con MFA: el codigo de la aplicacion (o uno de
   * recuperacion) cambia el token intermedio por la sesion.
   *
   * Mismo limite que el login, 5 por minuto y por IP, y ademas cada fallo suma
   * un intento a la cuenta: el quinto la bloquea 15 minutos.
   */
  @Post('mfa/verificar')
  @Publico()
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async verificarMfa(
    @Body() dto: CodigoMfaDto,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<{ accessToken: string }> {
    const cookies = peticion.cookies as Record<string, string> | undefined;

    const sesion = await this.verificarMfaUseCase.ejecutar({
      tokenMfa: cookies?.[COOKIE_MFA],
      codigo: dto.codigo,
      acceso: contextoDeAcceso(peticion),
    });

    respuesta.clearCookie(COOKIE_MFA, {
      ...this.opcionesCookieBase(),
      httpOnly: true,
      path: RUTA_MFA,
    });
    respuesta.cookie(COOKIE_SESION, sesion.accessToken, {
      ...this.opcionesCookieBase(),
      httpOnly: true,
      maxAge: sesion.duracionSegundos * 1000,
    });
    this.escribirCookieRefresh(
      respuesta,
      sesion.refreshTokenPlano.exponer(),
      sesion.refreshTokenDuracionSegundos,
    );

    return { accessToken: sesion.accessToken };
  }

  /**
   * ¿Esta activo el acceso con Google? Lo consulta la pantalla de login para
   * pintar el boton SOLO si puede funcionar: el backend es la unica fuente de
   * verdad, sin una variable duplicada en el frontend que pueda divergir.
   */
  @Get('google/estado')
  @Publico()
  @HttpCode(HttpStatus.OK)
  estadoDeGoogle(): { habilitado: boolean } {
    return { habilitado: googleConfigurado(this.config) };
  }

  /**
   * Inicio de sesion con Google, ida: redirige a la pantalla de Google.
   *
   * ES UNA NAVEGACION, NO UNA LLAMADA DE LA API: el boton del login es un enlace
   * a esta ruta. Por eso no lleva CsrfGuard —un GET de navegacion no puede
   * llevar la cabecera— y la proteccion equivalente es el `state` que guarda
   * `GoogleInicioGuard` y comprueba la vuelta.
   *
   * Sin las variables de Google, devuelve al login con un aviso en vez de un
   * JSON de error.
   */
  @Get('google')
  @Publico()
  @UseGuards(ThrottlerGuard, GoogleInicioGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  iniciarConGoogle(
    @Req() peticion: PeticionGoogle,
    @Res() respuesta: Response,
  ): void {
    // Si el guard redirigio a Google, la respuesta ya salio y no se llega aqui.
    respuesta.redirect(
      302,
      destinoDeError(peticion.falloGoogle ?? 'no-configurado'),
    );
  }

  /**
   * Inicio de sesion con Google, vuelta (`GOOGLE_CALLBACK_URL`).
   *
   * `GoogleCallbackGuard` ya comprobo el `state` y canjeo el `code`. Aqui:
   *
   *   1. `LoginFederadoUseCase` localiza la cuenta por correo o, si no existe,
   *      CREA una de PACIENTE.
   *   2. Se escriben LAS MISMAS COOKIES que `/auth/login`, con los mismos
   *      helpers: desde aqui el sistema no distingue como entro la persona.
   *   3. Se redirige: al inicio, o al portal si es un paciente sin ficha, que
   *      tiene que completar su fecha de nacimiento antes de reservar.
   *
   * NINGUN FALLO SALE COMO JSON: es una navegacion, y un error se convierte en
   * `/login?error=google-<motivo>`, que la pantalla de login traduce. Los
   * fallos de identidad se auditan como AUTENTICACION_FALLIDA, igual que una
   * contrasena erronea.
   */
  @Get('google/callback')
  @Publico()
  @UseGuards(ThrottlerGuard, GoogleCallbackGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async volverDeGoogle(
    @Req() peticion: PeticionGoogle,
    @Res() respuesta: Response,
  ): Promise<void> {
    if (peticion.falloGoogle !== undefined) {
      respuesta.redirect(302, destinoDeError(peticion.falloGoogle));
      return;
    }

    try {
      const identidad = peticion.user as IdentidadFederada;
      const preparada = await this.altaPaciente.prepararGoogle(identidad);
      if (preparada.token !== undefined) {
        respuesta.cookie(COOKIE_ALTA_GOOGLE, preparada.token, {
          ...this.opcionesCookieAlta(),
          maxAge: DURACION_ALTA_GOOGLE * 1000,
        });
        respuesta.redirect(302, '/completar-perfil');
        return;
      }

      const resultado = await this.loginFederadoUseCase.ejecutar({
        identidad: { ...identidad, email: preparada.email },
        acceso: contextoDeAcceso(peticion),
      });
      respuesta.redirect(302, this.escribirSesionGoogle(respuesta, resultado, identidad.nombre));
    } catch (error) {
      if (error instanceof ConflictException) {
        respuesta.redirect(302, destinoDeError('vinculacion'));
        return;
      }
      if (error instanceof UnauthorizedException) {
        respuesta.redirect(302, destinoDeError('identidad'));
        return;
      }
      if (error instanceof AccesoFederadoSoloPacientesError) {
        this.auditoria.registrar({
          accion: AccionAuditada.ACCESO_DENEGADO,
          traceId: randomUUID(),
          recursoAfectado: 'auth/google',
          metadata: { via: 'GOOGLE', motivo: 'solo-pacientes' },
        });
        respuesta
          .status(HttpStatus.FORBIDDEN)
          .type('html')
          .send(PAGINA_SOLO_PACIENTES);
        return;
      }

      respuesta.redirect(302, destinoDeError(this.codigoDeFallo(error)));
    }
  }

  private escribirSesionGoogle(
    respuesta: Response,
    resultado: Awaited<ReturnType<LoginFederadoUseCase['ejecutar']>>,
    nombre?: string | null,
  ): string {
    if (resultado.tipo === 'MFA_REQUERIDO') {
      respuesta.cookie(COOKIE_MFA, resultado.tokenMfa, {
        ...this.opcionesCookieBase(),
        httpOnly: true,
        path: RUTA_MFA,
        maxAge: resultado.tokenMfaDuracionSegundos * 1000,
      });
      return DESTINO_SEGUNDO_FACTOR;
    }

    respuesta.cookie(COOKIE_SESION, resultado.accessToken, {
      ...this.opcionesCookieBase(),
      httpOnly: true,
      maxAge: resultado.duracionSegundos * 1000,
    });
    this.escribirCookieRefresh(
      respuesta, resultado.refreshTokenPlano.exponer(), resultado.refreshTokenDuracionSegundos,
    );

    if (resultado.fichaPendiente && nombre) {
      respuesta.cookie(COOKIE_NOMBRE_SUGERIDO, nombre, {
        ...this.opcionesCookieBase(), httpOnly: false, sameSite: 'lax', maxAge: 30 * 60_000,
      });
    }
    return resultado.fichaPendiente ? DESTINO_FICHA_PENDIENTE : DESTINO_SESION;
  }

  /** Traduce el fallo a un codigo para la URL y audita los de identidad. */
  private codigoDeFallo(error: unknown): string {
    const codigo =
      error instanceof CorreoFederadoNoVerificadoError
        ? 'correo-no-verificado'
        : error instanceof CuentaInactivaError
          ? 'cuenta-inactiva'
          : error instanceof CuentaBloqueadaError
            ? 'cuenta-bloqueada'
            : error instanceof DomainError
              ? 'identidad'
              : 'interno';

    if (codigo === 'interno') {
      this.logger.error(
        'Fallo inesperado al volver de Google',
        error instanceof Error ? error.stack : String(error),
      );
    } else {
      this.auditoria.registrar({
        accion: AccionAuditada.AUTENTICACION_FALLIDA,
        traceId: randomUUID(),
        recursoAfectado: 'auth/google',
        // El motivo, nunca el correo: es dato personal y la fila no se borra.
        metadata: { via: 'GOOGLE', motivo: codigo },
      });
    }

    return codigo;
  }

  /**
   * Renovacion del par de tokens.
   *
   * Rate limiting: 10 por minuto y por IP, mas holgado que el login porque un
   * cliente legitimo con varias pestanas abiertas puede renovar a la vez, y mas
   * estricto que el limite global porque el endpoint acepta una credencial.
   *
   * Lleva CsrfGuard como el resto de metodos mutantes: el refresh token viaja
   * en cookie, asi que el navegador lo adjunta tambien en peticiones originadas
   * por terceros. Sin el guard, un sitio atacante podria forzar la rotacion y
   * dejar al usuario sin sesion.
   */
  @Post('refresh')
  @Publico()
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async refresh(
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<{ accessToken: string }> {
    const cookies = peticion.cookies as Record<string, string> | undefined;
    const refreshToken = cookies?.[COOKIE_REFRESH];

    // Cookie ausente: mismo error de dominio que un token caducado o revocado.
    // El cliente no necesita saber cual de los dos fue, y quien sondea el
    // endpoint tampoco (ver TokenInvalidoError).
    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw new TokenInvalidoError();
    }

    const resultado = await this.refrescarTokenUseCase.ejecutar({
      refreshToken,
    });

    // Rotacion: la cookie se reescribe con el token nuevo. El anterior ya esta
    // revocado en la base, asi que aunque el navegador conservara una copia no
    // serviria de nada.
    this.escribirCookieRefresh(
      respuesta,
      resultado.refreshTokenPlano.exponer(),
      resultado.refreshTokenDuracionSegundos,
    );

    // El access token se reescribe tambien en su cookie HttpOnly, por el mismo
    // motivo que en login: si viajara solo en el cuerpo, el cliente acabaria
    // guardandolo donde un XSS pueda leerlo.
    respuesta.cookie(COOKIE_SESION, resultado.accessToken, {
      ...this.opcionesCookieBase(),
      httpOnly: true,
      maxAge: resultado.duracionSegundos * 1000,
    });

    // Mismo contrato que /auth/login: el access token va en la cookie y ademas
    // en el cuerpo, para que el cliente pueda encadenar una llamada inmediata
    // sin esperar al ciclo de cookies. El refresh token no aparece aqui.
    return { accessToken: resultado.accessToken };
  }

  /**
   * Cierre de sesion.
   *
   * Revoca el refresh token en la base ANTES de limpiar las cookies. Si solo
   * se limpiaran, el token seguiria siendo canjeable para quien conservara una
   * copia: el navegador lo habria olvidado, pero el servidor no.
   *
   * Una falla de persistencia permite reintentar antes de borrar las cookies.
   */
  @Post('logout')
  @Publico()
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(CsrfGuard)
  async logout(
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<void> {
    const cookies = peticion.cookies as Record<string, string> | undefined;

    await this.cerrarSesionUseCase.ejecutar({
      refreshToken: cookies?.[COOKIE_REFRESH],
    });

    respuesta.clearCookie(COOKIE_SESION, this.opcionesCookieBase());
    respuesta.clearCookie(CSRF_COOKIE, this.opcionesCookieBase());
    respuesta.clearCookie(COOKIE_REFRESH, this.opcionesCookieRefresh());
    this.borrarCookieRefreshAnterior(respuesta);
  }

  private escribirCookieRefresh(
    respuesta: Response,
    token: string,
    duracionSegundos: number,
  ): void {
    respuesta.cookie(
      COOKIE_REFRESH,
      token,
      this.opcionesCookieRefresh(duracionSegundos),
    );
    this.borrarCookieRefreshAnterior(respuesta);
  }

  private borrarCookieRefreshAnterior(respuesta: Response): void {
    respuesta.clearCookie(COOKIE_REFRESH, {
      ...this.opcionesCookieRefresh(),
      path: RUTA_COOKIE_REFRESH_ANTERIOR,
    });
  }

  private opcionesCookieBase(): CookieOptions {
    return opcionesDeCookiesDeAuth(this.config.get<string>('NODE_ENV') === 'production');
  }

  /**
   * Opciones de la cookie de refresh.
   *
   * Hereda de opcionesCookieBase() a proposito, para que secure y sameSite no
   * puedan divergir de la cookie de sesion: si manana se relaja sameSite por un
   * flujo cross-site, se relaja en un unico sitio y ambas cookies lo siguen.
   *
   * Lo unico que cambia es el path, que se estrecha a RUTA_COOKIE_REFRESH, y httpOnly,
   * que aqui es innegociable: a diferencia de la cookie CSRF, ningun cliente
   * legitimo necesita leer el refresh token desde JavaScript.
   *
   * Sin maxAge la cookie es de sesion y muere al cerrar el navegador; se pasa
   * al escribirla tras una renovacion y se omite al borrarla en logout, porque
   * clearCookie solo necesita que coincidan nombre, path y dominio.
   */
  private opcionesCookieRefresh(duracionSegundos?: number): CookieOptions {
    return {
      ...this.opcionesCookieBase(),
      httpOnly: true,
      path: RUTA_COOKIE_REFRESH,
      ...(duracionSegundos === undefined
        ? {}
        : { maxAge: duracionSegundos * 1000 }),
    };
  }
}
