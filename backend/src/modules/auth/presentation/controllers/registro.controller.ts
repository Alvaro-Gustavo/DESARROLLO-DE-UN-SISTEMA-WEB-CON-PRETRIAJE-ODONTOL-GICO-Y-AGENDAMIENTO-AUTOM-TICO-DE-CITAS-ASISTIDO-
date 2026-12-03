import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';

import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { EmisorDeSesion } from '../../application/services/emisor-de-sesion.service';
import { RegistrarCuentaPacienteUseCase } from '../../application/use-cases/registrar-cuenta-paciente.use-case';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import { CorreoYaRegistradoError } from '../../domain/errors/usuarios.errors';
import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import { Email } from '../../domain/value-objects/email.vo';
import { PrismaUsuarioRepository } from '../../infrastructure/persistence/prisma-usuario.repository';
import { FacebookOAuthService } from '../../infrastructure/services/facebook-oauth.service';
import {
  VerificacionDeRegistro,
  VIDA_REGISTRO_SEGUNDOS,
} from '../../infrastructure/services/verificacion-de-registro.service';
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
import {
  ConfirmarRegistroDto,
  SolicitarRegistroDto,
} from '../dtos/registro.dto';

const COOKIE_CODIGO = 'duodent_registro';
const COOKIE_ALTA_FACEBOOK = 'duodent_alta_facebook';
const COOKIE_ESTADO_FACEBOOK = 'duodent_estado_facebook';
const RUTA_REGISTRO = '/auth/registro';
const RUTA_FACEBOOK = '/auth/facebook';
const DESTINO_PORTAL = '/portal-paciente';

@Controller('auth')
@Publico()
@UseGuards(ThrottlerGuard)
export class RegistroController {
  constructor(
    private readonly config: ConfigService,
    private readonly registrar: RegistrarCuentaPacienteUseCase,
    private readonly verificacion: VerificacionDeRegistro,
    private readonly facebook: FacebookOAuthService,
    private readonly usuarios: PrismaUsuarioRepository,
    private readonly emisor: EmisorDeSesion,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenServicePort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfiles: PerfilPacientePort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  @Get('registro/estado')
  @Header('Cache-Control', 'no-store')
  estado(@Req() peticion: Request) {
    return {
      correo: this.verificacion.habilitada,
      facebook: this.facebook.habilitado,
      facebookPendiente: this.altaFacebook(peticion) !== undefined,
    };
  }

  @Post('registro/codigo')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async solicitarCodigo(
    @Body() dto: SolicitarRegistroDto,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<void> {
    const identidad = dto.facebook ? this.altaFacebook(peticion) : undefined;
    if (dto.facebook && identidad === undefined) {
      throw new BadRequestException(
        'Vuelve a conectar tu cuenta de Facebook para continuar.',
      );
    }
    const token = await this.verificacion.enviarCodigo(
      Email.crear(dto.email).valor,
      identidad,
    );
    respuesta.cookie(COOKIE_CODIGO, token, {
      ...this.cookiesDeRegistro(),
      maxAge: VIDA_REGISTRO_SEGUNDOS * 1000,
    });
  }

  @Post('registro/confirmar')
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async confirmar(
    @Body() dto: ConfirmarRegistroDto,
    @Req() peticion: Request,
    @Res({ passthrough: true }) respuesta: Response,
  ): Promise<{ destino: string }> {
    const { email, identidadFacebook } = this.verificacion.verificarCodigo(
      this.cookie(peticion, COOKIE_CODIGO),
      dto.codigo,
    );
    if (
      identidadFacebook !== undefined &&
      this.altaFacebook(peticion) !== identidadFacebook
    ) {
      throw new BadRequestException(
        'Vuelve a conectar tu cuenta de Facebook para continuar.',
      );
    }
    if (identidadFacebook === undefined && dto.password === undefined) {
      throw new BadRequestException(
        'Introduce una contraseña para crear tu cuenta.',
      );
    }

    let usuario: Usuario;
    try {
      usuario = await this.registrar.ejecutar({
        emailVerificado: email,
        credencial:
          identidadFacebook === undefined
            ? { password: dto.password ?? '' }
            : { identidadFacebook },
      });
    } catch (error) {
      if (error instanceof CorreoYaRegistradoError) {
        throw new ConflictException(
          'Ya existe una cuenta con ese correo o Facebook. Entra con el método que usaste al registrarte.',
        );
      }
      throw error;
    }
    await this.abrirSesion(
      usuario,
      identidadFacebook === undefined ? 'PASSWORD' : 'FACEBOOK',
      peticion,
      respuesta,
    );
    respuesta.clearCookie(COOKIE_CODIGO, this.cookiesDeRegistro());
    respuesta.clearCookie(COOKIE_ALTA_FACEBOOK, this.cookiesDeRegistro());
    return { destino: DESTINO_PORTAL };
  }

  @Get('facebook')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  iniciarFacebook(@Res() respuesta: Response): void {
    const estado = randomBytes(32).toString('hex');
    const url = this.facebook.urlDeInicio(estado);
    if (url === null) {
      respuesta.redirect('/login?facebook=desactivado');
      return;
    }
    respuesta.cookie(COOKIE_ESTADO_FACEBOOK, estado, {
      ...this.cookiesDeEstado(),
      maxAge: 10 * 60_000,
    });
    respuesta.redirect(url.href);
  }

  @Get('facebook/callback')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async volverDeFacebook(
    @Req() peticion: Request,
    @Res() respuesta: Response,
  ): Promise<void> {
    const esperado = this.cookie(peticion, COOKIE_ESTADO_FACEBOOK);
    respuesta.clearCookie(COOKIE_ESTADO_FACEBOOK, this.cookiesDeEstado());
    const { state, code, error } = peticion.query;
    if (
      typeof state !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(state) ||
      !/^[a-f0-9]{64}$/u.test(esperado) ||
      !timingSafeEqual(Buffer.from(state, 'hex'), Buffer.from(esperado, 'hex'))
    ) {
      respuesta.redirect('/login?facebook=error');
      return;
    }
    if (typeof code !== 'string' || typeof error === 'string') {
      respuesta.redirect('/login?facebook=cancelado');
      return;
    }

    try {
      const identidad = await this.facebook.resolverIdentidad(code);
      const usuario = await this.usuarios.buscarPorFacebook(identidad);
      respuesta.clearCookie(COOKIE_ALTA_FACEBOOK, this.cookiesDeRegistro());
      respuesta.clearCookie(COOKIE_CODIGO, this.cookiesDeRegistro());
      if (usuario === null) {
        respuesta.cookie(
          COOKIE_ALTA_FACEBOOK,
          await this.verificacion.firmarAltaFacebook(identidad),
          {
            ...this.cookiesDeRegistro(),
            // El navegador viene de una navegación iniciada en Facebook.
            sameSite: 'lax',
            maxAge: VIDA_REGISTRO_SEGUNDOS * 1000,
          },
        );
        respuesta.redirect('/crear-cuenta?facebook=continuar');
        return;
      }

      if (usuario.rol !== RolUsuario.PACIENTE) {
        respuesta.redirect('/login?facebook=solo-pacientes');
        return;
      }
      usuario.asegurarPuedeAutenticarse(this.reloj.ahora());
      if (usuario.mfaActivo) {
        respuesta.cookie(
          COOKIE_MFA,
          await this.tokens.firmarTokenMfa(usuario.id, 'FACEBOOK'),
          {
            ...this.cookiesBase(),
            httpOnly: true,
            path: RUTA_MFA,
            maxAge: this.tokens.duracionTokenMfaSegundos() * 1000,
          },
        );
        respuesta.redirect('/login?paso=mfa');
        return;
      }

      const ficha = await this.perfiles.resolverPacienteIdPorUsuario(
        usuario.id,
      );
      await this.usuarios.actualizarEstadoAutenticacion(
        usuario.registrarAccesoExitoso(),
      );
      await this.abrirSesion(usuario, 'FACEBOOK', peticion, respuesta);
      respuesta.redirect(ficha === null ? DESTINO_PORTAL : '/inicio');
    } catch {
      respuesta.redirect('/login?facebook=error');
    }
  }

  private async abrirSesion(
    usuario: Usuario,
    metodo: 'PASSWORD' | 'FACEBOOK',
    peticion: Request,
    respuesta: Response,
  ): Promise<void> {
    const sesion = await this.emisor.emitir(usuario, {
      ...contextoDeAcceso(peticion),
      metodo,
      conMfa: false,
    });
    const opciones = { ...this.cookiesBase(), httpOnly: true };
    respuesta.cookie(COOKIE_SESION, sesion.accessToken, {
      ...opciones,
      maxAge: sesion.duracionSegundos * 1000,
    });
    respuesta.cookie(COOKIE_REFRESH, sesion.refreshTokenPlano.exponer(), {
      ...opciones,
      path: RUTA_COOKIE_REFRESH,
      maxAge: sesion.refreshTokenDuracionSegundos * 1000,
    });
    respuesta.clearCookie(COOKIE_REFRESH, {
      ...opciones,
      path: RUTA_COOKIE_REFRESH_ANTERIOR,
    });
  }

  private altaFacebook(peticion: Request): string | undefined {
    const identidad = this.verificacion.leerAltaFacebook(
      this.cookie(peticion, COOKIE_ALTA_FACEBOOK),
    );
    return identidad && this.facebook.perteneceAEstaAplicacion(identidad)
      ? identidad
      : undefined;
  }

  private cookie(peticion: Request, nombre: string): string {
    const valor = (peticion.cookies as Record<string, unknown> | undefined)?.[
      nombre
    ];
    return typeof valor === 'string' ? valor : '';
  }

  private cookiesBase() {
    return opcionesDeCookiesDeAuth(
      this.config.get<string>('NODE_ENV') === 'production',
    );
  }

  private cookiesDeRegistro() {
    return { ...this.cookiesBase(), httpOnly: true, path: RUTA_REGISTRO };
  }

  private cookiesDeEstado() {
    return {
      ...this.cookiesBase(),
      httpOnly: true,
      sameSite: 'lax' as const,
      path: RUTA_FACEBOOK,
    };
  }
}
