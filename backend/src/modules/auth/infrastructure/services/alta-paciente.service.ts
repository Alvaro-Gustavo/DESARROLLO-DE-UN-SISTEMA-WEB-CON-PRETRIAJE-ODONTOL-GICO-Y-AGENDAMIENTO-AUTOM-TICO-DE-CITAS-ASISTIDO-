import {
  BadRequestException, ConflictException, Inject, Injectable,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';

import { AUDITORIA_PORT, AccionAuditada, AuditoriaPort } from '../../../../shared/domain/ports/auditoria.port';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { TRANSPORTE_DE_CORREO, TransporteDeCorreoPort } from '../../../notificaciones/domain/ports/transporte-de-correo.port';
import { FechaNacimiento } from '../../../pacientes/domain/value-objects/fecha-nacimiento.vo';
import { PASSWORD_HASHER, PasswordHasherPort } from '../../domain/ports/password-hasher.port';
import { AccesoFederadoSoloPacientesError, CorreoFederadoNoVerificadoError } from '../../domain/errors/auth.errors';
import type { IdentidadFederada } from '../../domain/ports/verificador-identidad-federada.port';
import { Email } from '../../domain/value-objects/email.vo';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';

const AUDIENCIA_GOOGLE = 'duodent-alta-google';
const AUDIENCIA_CORREO = 'duodent-alta-correo';
export const DURACION_ALTA_GOOGLE = 600;
const DURACION_ALTA_CORREO = 1800;

interface DatosPerfil {
  nombres: string;
  apellidos: string;
  fechaNacimiento: string;
  celular: string;
}

interface PerfilPersistible {
  nombreCompleto: string;
  fechaNacimiento: Date;
  telefonoContacto: string;
}

@Injectable()
export class AltaPacienteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasherPort,
    @Inject(TRANSPORTE_DE_CORREO) private readonly correo: TransporteDeCorreoPort,
  ) {}

  async registrar(datos: DatosPerfil & { email: string; password: string }): Promise<void> {
    const origen = this.config.get<string>('URL_PUBLICA_FRONTEND');
    if (!this.correo.configurado || !origen) {
      throw new ServiceUnavailableException('El registro por correo no está disponible en este entorno');
    }

    const perfil = this.validarPerfil(datos);
    const email = Email.crear(datos.email).valor;
    const passwordHash = await this.hasher.hashear(PasswordPlana.crear(datos.password));
    const id = randomUUID();
    const token = await this.jwt.signAsync(
      { sub: id }, { audience: AUDIENCIA_CORREO, expiresIn: DURACION_ALTA_CORREO },
    );

    await this.prisma.altaPacientePendiente.deleteMany({ where: { expiraEn: { lte: new Date() } } });
    await this.prisma.altaPacientePendiente.create({
      data: { id, email, passwordHash, ...perfil, expiraEn: this.expiracion(DURACION_ALTA_CORREO) },
    });

    const enlace = new URL('/registro/confirmar', origen);
    enlace.hash = token;
    try {
      await this.correo.enviar({
        para: email,
        asunto: 'Confirma tu registro en Duodent',
        texto: `Abre este enlace para confirmar tu cuenta: ${enlace.href}`,
        html: '',
        adjuntos: [],
      });
    } catch {
      await this.prisma.altaPacientePendiente.deleteMany({ where: { id } });
      throw new ServiceUnavailableException('No se pudo enviar la confirmación de registro');
    }
  }

  async confirmarRegistro(token: string, password: string): Promise<void> {
    const alta = await this.leerAlta(token, AUDIENCIA_CORREO);
    if (!alta.passwordHash || !alta.nombreCompleto || !alta.fechaNacimiento || !alta.telefonoContacto) {
      throw new UnauthorizedException('Confirmación inválida o vencida');
    }

    if (!(await this.hasher.verificar(alta.passwordHash, PasswordPlana.crear(password)))) {
      throw new UnauthorizedException('Confirmación inválida o contraseña incorrecta');
    }

    await this.finalizar(alta, alta.passwordHash, {
      nombreCompleto: alta.nombreCompleto,
      fechaNacimiento: alta.fechaNacimiento,
      telefonoContacto: alta.telefonoContacto,
    });
  }

  async prepararGoogle(identidad: IdentidadFederada) {
    if (!identidad.emailVerificado) {
      throw new CorreoFederadoNoVerificadoError();
    }
    if (!identidad.subject) {
      throw new UnauthorizedException('Identidad de Google inválida');
    }

    const vinculada = await this.prisma.usuario.findUnique({
      where: { googleSubject: identidad.subject },
      select: { email: true, rol: true },
    });
    if (vinculada) {
      if (vinculada.rol !== 'PACIENTE') {
        throw new UnauthorizedException('Identidad de Google inválida');
      }
      return { email: vinculada.email } as const;
    }

    const email = Email.crear(identidad.email).valor;
    const existente = await this.prisma.usuario.findUnique({ where: { email }, select: { rol: true } });
    if (existente && existente.rol !== 'PACIENTE') {
      throw new AccesoFederadoSoloPacientesError();
    }
    if (existente) {
      throw new ConflictException('La cuenta requiere vinculación antes de acceder con Google');
    }

    await this.prisma.altaPacientePendiente.deleteMany({ where: { expiraEn: { lte: new Date() } } });
    const id = randomUUID();
    await this.prisma.altaPacientePendiente.create({
      data: {
        id, email, googleSubject: identidad.subject,
        nombreCompleto: identidad.nombre?.slice(0, 200),
        expiraEn: this.expiracion(DURACION_ALTA_GOOGLE),
      },
    });
    const token = await this.jwt.signAsync(
      { sub: id }, { audience: AUDIENCIA_GOOGLE, expiresIn: DURACION_ALTA_GOOGLE },
    );
    return { token } as const;
  }

  async consultarGoogle(token: string) {
    const alta = await this.leerAlta(token, AUDIENCIA_GOOGLE);
    return { nombreSugerido: alta.nombreCompleto };
  }

  async completarGoogle(token: string, datos: DatosPerfil) {
    const alta = await this.leerAlta(token, AUDIENCIA_GOOGLE);
    const perfil = this.validarPerfil(datos);
    const passwordHash = await this.hasher.hashear(
      PasswordPlana.crear(randomBytes(48).toString('base64url')),
    );
    return this.finalizar(alta, passwordHash, perfil);
  }

  private async leerAlta(token: string, audience: string) {
    let id: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(token, { audience, algorithms: ['HS256'] });
      id = payload.sub;
    } catch {
      throw new UnauthorizedException('El enlace o la sesión de registro venció');
    }

    const alta = await this.prisma.altaPacientePendiente.findUnique({ where: { id } });
    const esGoogle = audience === AUDIENCIA_GOOGLE;
    if (!alta || alta.expiraEn <= new Date() || esGoogle !== (alta.googleSubject !== null)) {
      throw new UnauthorizedException('El enlace o la sesión de registro venció');
    }
    return alta;
  }

  private async finalizar(
    alta: { id: string; email: string; googleSubject: string | null },
    passwordHash: string,
    perfil: PerfilPersistible,
  ) {
    try {
      const creada = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.altaPacientePendiente.deleteMany({
          where: { id: alta.id, expiraEn: { gt: new Date() } },
        });
        if (count !== 1) {
          throw new UnauthorizedException('El enlace o la sesión de registro venció');
        }

        const usuario = await tx.usuario.create({
          data: { email: alta.email, passwordHash, googleSubject: alta.googleSubject, rol: 'PACIENTE' },
          select: { id: true, email: true },
        });
        await tx.paciente.create({
          data: { usuarioId: usuario.id, responsableUsuarioId: usuario.id, ...perfil },
        });
        return usuario;
      });
      this.auditoria.registrar({
        accion: AccionAuditada.USUARIO_CREADO,
        traceId: randomUUID(),
        usuarioId: creada.id,
        recursoAfectado: `usuarios/${creada.id}`,
        metadata: { rol: 'PACIENTE', origen: alta.googleSubject ? 'GOOGLE' : 'AUTOSERVICIO' },
      });
      return creada;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('No se pudo completar el registro. Intenta iniciar sesión');
      }
      throw error;
    }
  }

  private validarPerfil(datos: DatosPerfil): PerfilPersistible {
    const nombres = datos.nombres.trim();
    const apellidos = datos.apellidos.trim();
    const ahora = new Date();
    const fecha = FechaNacimiento.crear(datos.fechaNacimiento, ahora);
    if (!nombres || !apellidos || datos.celular.replace(/\D/g, '').length < 7) {
      throw new BadRequestException('Completa tus nombres, apellidos y celular');
    }
    if (fecha.edadEnAnios(ahora) < 18) {
      throw new BadRequestException('El registro de menores debe realizarse mediante un tutor');
    }
    return { nombreCompleto: `${nombres} ${apellidos}`, fechaNacimiento: fecha.valor, telefonoContacto: datos.celular };
  }

  private expiracion(segundos: number): Date {
    return new Date(Date.now() + segundos * 1000);
  }
}
