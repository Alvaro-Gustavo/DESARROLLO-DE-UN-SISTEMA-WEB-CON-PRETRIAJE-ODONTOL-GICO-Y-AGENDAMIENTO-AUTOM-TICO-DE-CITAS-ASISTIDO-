import { Usuario } from '../entities/usuario.entity';
import { Email } from '../value-objects/email.vo';

/**
 * Puerto de persistencia. El dominio declara QUE necesita; infraestructura
 * decide COMO (Prisma, en memoria para tests, otro ORM manana).
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest:
 * asi el dominio sigue sin importar el framework. Nest lo usa en su modulo
 * con { provide: USUARIO_REPOSITORY, useClass: ... }.
 */
export const USUARIO_REPOSITORY = Symbol('USUARIO_REPOSITORY');

export interface UsuarioRepositoryPort {
  buscarPorEmail(email: Email): Promise<Usuario | null>;
  buscarPorId(id: string): Promise<Usuario | null>;
  /** Incrementa el contador y aplica el umbral bajo bloqueo de la cuenta. */
  registrarIntentoFallido(usuarioId: string, ahora: Date): Promise<void>;

  /** Reinicia los intentos y el bloqueo tras una autenticacion exitosa. */
  actualizarEstadoAutenticacion(usuario: Usuario): Promise<void>;

  /**
   * Reemplaza el hash de la contrasena. Lo usa el re-hash transparente tras un
   * login correcto (ASVS V2.4.1).
   *
   * Recibe id y hash sueltos, y no la entidad como
   * actualizarEstadoAutenticacion: escribir una credencial es la operacion mas
   * delicada del repositorio, y acotar la firma a los dos campos implicados
   * hace imposible que un `usuario` con datos obsoletos en memoria arrastre
   * otros campos a la base sin querer.
   */
  actualizarPasswordHash(usuarioId: string, passwordHash: string): Promise<void>;
}
