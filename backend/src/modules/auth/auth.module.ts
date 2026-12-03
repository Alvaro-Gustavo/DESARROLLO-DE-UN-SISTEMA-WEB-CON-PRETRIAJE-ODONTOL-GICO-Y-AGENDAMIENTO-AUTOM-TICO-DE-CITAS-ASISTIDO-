import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { PERFIL_PACIENTE_REPOSITORY } from '../../shared/domain/ports/perfil-paciente.port';
import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaPerfilPacienteRepository } from '../../shared/infrastructure/persistence/prisma-perfil-paciente.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { CIFRADOR } from '../fichas-clinicas/domain/ports/cifrador.port';
import { AesGcmCifrador } from '../fichas-clinicas/infrastructure/services/aes-gcm-cifrador.service';
import { EmisorDeSesion } from './application/services/emisor-de-sesion.service';
import { ActivarMfaUseCase } from './application/use-cases/activar-mfa.use-case';
import { ConfirmarMfaUseCase } from './application/use-cases/confirmar-mfa.use-case';
import {
  ListarSesionesDeUsuarioUseCase,
  RevocarSesionUseCase,
} from './application/use-cases/sesiones-de-usuario.use-cases';
import { VerificarMfaUseCase } from './application/use-cases/verificar-mfa.use-case';
import { MFA_REPOSITORY } from './domain/ports/mfa.repository.port';
import { SESION_REPOSITORY } from './domain/ports/sesion.repository.port';
import { TOTP_PORT } from './domain/ports/totp.port';
import { PrismaMfaRepository } from './infrastructure/persistence/prisma-mfa.repository';
import { PrismaSesionRepository } from './infrastructure/persistence/prisma-sesion.repository';
import { OtplibTotpAdapter } from './infrastructure/services/otplib-totp.adapter';
import { MfaController } from './presentation/controllers/mfa.controller';
import { SesionesController } from './presentation/controllers/sesiones.controller';
import { CambiarEstadoUsuarioUseCase } from './application/use-cases/cambiar-estado-usuario.use-case';
import { CambiarRolUsuarioUseCase } from './application/use-cases/cambiar-rol-usuario.use-case';
import { CerrarSesionUseCase } from './application/use-cases/cerrar-sesion.use-case';
import { CrearUsuarioUseCase } from './application/use-cases/crear-usuario.use-case';
import { ListarUsuariosUseCase } from './application/use-cases/listar-usuarios.use-case';
import { LoginFederadoUseCase } from './application/use-cases/login-federado.use-case';
import { LoginUseCase } from './application/use-cases/login.use-case';
import { RegistrarCuentaPacienteUseCase } from './application/use-cases/registrar-cuenta-paciente.use-case';
import { ObtenerUsuarioUseCase } from './application/use-cases/obtener-usuario.use-case';
import { RefrescarTokenUseCase } from './application/use-cases/refrescar-token.use-case';
import { RestablecerPasswordUsuarioUseCase } from './application/use-cases/restablecer-password-usuario.use-case';
import { ADMINISTRACION_USUARIOS_REPOSITORY } from './domain/ports/administracion-usuarios.repository.port';
import { PASSWORD_HASHER } from './domain/ports/password-hasher.port';
import { REFRESH_TOKEN_REPOSITORY } from './domain/ports/refresh-token.repository.port';
import { TOKEN_HASHER } from './domain/ports/token-hasher.port';
import { TOKEN_SERVICE } from './domain/ports/token-service.port';
import { USUARIO_REPOSITORY } from './domain/ports/usuario.repository.port';
import { PrismaAdministracionUsuariosRepository } from './infrastructure/persistence/prisma-administracion-usuarios.repository';
import { PrismaRefreshTokenRepository } from './infrastructure/persistence/prisma-refresh-token.repository';
import { PrismaUsuarioRepository } from './infrastructure/persistence/prisma-usuario.repository';
import { Argon2PasswordHasherAdapter } from './infrastructure/services/argon2-password-hasher.adapter';
import { CryptoTokenHasher } from './infrastructure/services/crypto-token-hasher.service';
import { AltaPacienteService } from './infrastructure/services/alta-paciente.service';
import { GoogleStrategy } from './infrastructure/services/google.strategy';
import { FacebookOAuthService } from './infrastructure/services/facebook-oauth.service';
import { JwtTokenService } from './infrastructure/services/jwt-token.service';
import { VerificacionDeRegistro } from './infrastructure/services/verificacion-de-registro.service';
import { AuthController } from './presentation/controllers/auth.controller';
import { PerfilController } from './presentation/controllers/perfil.controller';
import { RegistroController } from './presentation/controllers/registro.controller';
import { UsuariosController } from './presentation/controllers/usuarios.controller';
import { googleConfigurado } from './presentation/guards/google-oauth.guards';

/**
 * Cableado de la inversion de dependencias.
 *
 * Aqui es donde los puertos del dominio (Symbols) se atan a sus adaptadores de
 * infraestructura. El caso de uso pide USUARIO_REPOSITORY y recibe
 * PrismaUsuarioRepository sin enterarse: cambiar de ORM es cambiar esta linea.
 */
@Module({
  imports: [
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { algorithm: 'HS256' },
      }),
    }),
  ],
  controllers: [
    AuthController,
    RegistroController,
    PerfilController,
    UsuariosController,
    MfaController,
    SesionesController,
  ],
  providers: [
    AltaPacienteService,
    LoginUseCase,
    LoginFederadoUseCase,
    RegistrarCuentaPacienteUseCase,
    FacebookOAuthService,
    VerificacionDeRegistro,
    RefrescarTokenUseCase,
    CerrarSesionUseCase,
    EmisorDeSesion,
    // Administracion de cuentas (panel de administracion, solo SUPERADMIN).
    ListarUsuariosUseCase,
    ObtenerUsuarioUseCase,
    CrearUsuarioUseCase,
    CambiarRolUsuarioUseCase,
    CambiarEstadoUsuarioUseCase,
    RestablecerPasswordUsuarioUseCase,
    ActivarMfaUseCase,
    ConfirmarMfaUseCase,
    VerificarMfaUseCase,
    ListarSesionesDeUsuarioUseCase,
    RevocarSesionUseCase,
    PrismaService,
    CsrfGuard,
    PrismaUsuarioRepository,
    { provide: USUARIO_REPOSITORY, useExisting: PrismaUsuarioRepository },
    {
      provide: ADMINISTRACION_USUARIOS_REPOSITORY,
      useClass: PrismaAdministracionUsuariosRepository,
    },
    {
      provide: REFRESH_TOKEN_REPOSITORY,
      useClass: PrismaRefreshTokenRepository,
    },
    { provide: PASSWORD_HASHER, useClass: Argon2PasswordHasherAdapter },
    { provide: TOKEN_HASHER, useClass: CryptoTokenHasher },
    { provide: TOKEN_SERVICE, useClass: JwtTokenService },
    { provide: RELOJ, useClass: RelojSistema },
    { provide: MFA_REPOSITORY, useClass: PrismaMfaRepository },
    { provide: SESION_REPOSITORY, useClass: PrismaSesionRepository },
    { provide: TOTP_PORT, useClass: OtplibTotpAdapter },
    /*
      El secreto TOTP se cifra con el MISMO cifrador y la MISMA clave maestra
      que el contenido clinico: una segunda clave seria una segunda cosa que
      rotar, custodiar y olvidar en el despliegue. Se importa la clase del
      modulo de fichas en vez de moverla a `shared` para no tocar ese modulo
      en esta entrega.
    */
    { provide: CIFRADOR, useClass: AesGcmCifrador },
    {
      provide: PERFIL_PACIENTE_REPOSITORY,
      useClass: PrismaPerfilPacienteRepository,
    },
    {
      /*
        Estrategia OAuth 2.0 de Google, creada UNA vez al arrancar y SOLO si
        estan las tres variables (GOOGLE_CLIENT_ID, _SECRET y _CALLBACK_URL).
        Mismo patron que `LLM_PORT` en IaModule: sin ellas el backend levanta
        intacto y `GET /auth/google` devuelve al login con un aviso.
        `passport-oauth2` lanza al construirse sin `clientID`, asi que crearla
        siempre tumbaria el arranque de quien no usa Google.

        Se registra el estado, NUNCA los valores: el secreto no debe tocar un log.
      */
      provide: GoogleStrategy,
      inject: [ConfigService],
      useFactory: (config: ConfigService): GoogleStrategy | null => {
        const logger = new Logger('AuthModule');

        if (!googleConfigurado(config)) {
          logger.warn(
            'Sin GOOGLE_CLIENT_ID/_SECRET/_CALLBACK_URL: el acceso con Google esta desactivado',
          );
          return null;
        }

        logger.log('Acceso con Google (OAuth 2.0) activo');
        return new GoogleStrategy({
          clienteId: (config.get<string>('GOOGLE_CLIENT_ID') as string).trim(),
          secreto: (config.get<string>('GOOGLE_CLIENT_SECRET') as string).trim(),
          urlDeRetorno: (
            config.get<string>('GOOGLE_CALLBACK_URL') as string
          ).trim(),
        });
      },
    },
  ],
  // Ya NO se exporta RELOJ. Su puerto vivia aqui por accidente historico —auth
  // fue el primero en necesitarlo— y eso obligaba a PacientesModule a importar
  // el modulo de identidad por una razon que no tiene que ver con identificar a
  // nadie. Al aparecer el tercer consumidor (Presupuestos, que necesita la hora
  // para decidir si un presupuesto vencio) se cumplio la condicion que quedo
  // escrita en su dia y el puerto se movio a shared/domain/ports/reloj.port.
  // Cada modulo lo provee ahora por su cuenta, igual que hace con PrismaService.
  //
  // TOKEN_SERVICE si sigue exportandose: lo necesita JwtAuthGuard, que AppModule
  // registra como guard global.
  exports: [TOKEN_SERVICE],
})
export class AuthModule {}
