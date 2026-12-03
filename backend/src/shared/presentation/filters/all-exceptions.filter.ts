import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

import {
  CodigoMfaInvalidoError,
  CorreoFederadoNoVerificadoError,
  CredencialesInvalidasError,
  CuentaBloqueadaError,
  CuentaInactivaError,
  IdentidadFederadaInvalidaError,
  TokenInvalidoError,
} from '../../../modules/auth/domain/errors/auth.errors';
import type { UsuarioAutenticado } from '../../../modules/auth/presentation/peticion-autenticada';
import {
  ConflictoDeEstadoError,
  DomainError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  RespuestaExternaInvalidaError,
  ServicioExternoNoDisponibleError,
} from '../../domain/errors/domain.error';
import {
  AccionAuditada,
  AUDITORIA_PORT,
  type AuditoriaPort,
} from '../../domain/ports/auditoria.port';

interface RespuestaError {
  readonly statusCode: number;
  readonly message: string;
  readonly traceId: string;
  readonly timestamp: string;
}

/**
 * Filtro global de excepciones.
 *
 * Principio: el cliente recibe QUE fallo; el log del servidor guarda POR QUE.
 * Un stack trace o un mensaje de Prisma en la respuesta le regala al atacante
 * nombres de tabla, columnas y version del ORM (ASVS V7.4.1).
 *
 * El `traceId` es lo que une ambos mundos: el usuario lo ve y lo reporta, y
 * el equipo lo busca en los logs para ver el detalle real.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  catch(excepcion: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const respuesta = ctx.getResponse<Response>();
    const peticion = ctx.getRequest<Request>();
    const traceId = randomUUID();

    const { status, mensajePublico } = this.clasificar(excepcion);

    // Detalle completo SOLO al log del servidor.
    this.logger.error(
      `[${traceId}] ${peticion.method} ${peticion.url} -> ${status}`,
      excepcion instanceof Error ? excepcion.stack : String(excepcion),
    );

    /*
      Defensa en profundidad. El adaptador ya captura sus propios fallos, asi
      que este try no deberia activarse nunca — y por eso esta. Este filtro es
      lo ultimo que se ejecuta antes de responder: si algo lanzara aqui, Express
      se quedaria sin respuesta que enviar y el cliente veria un cuelgue en vez
      del error que habia provocado. Auditar no puede, en ningun escenario,
      empeorar el fallo que se estaba reportando.
    */
    try {
      this.auditar(excepcion, status, traceId, peticion);
    } catch (fallo) {
      this.logger.error(
        `[${traceId}] La auditoria lanzo y se ignoro para no romper la respuesta`,
        fallo instanceof Error ? fallo.stack : String(fallo),
      );
    }

    const cuerpo: RespuestaError = {
      statusCode: status,
      message: mensajePublico,
      traceId,
      timestamp: new Date().toISOString(),
    };

    respuesta.status(status).json(cuerpo);
  }

  /**
   * Persiste el evento si entra en el alcance auditado.
   *
   * Va DESPUES del log de consola y ANTES de responder, pero no retrasa la
   * respuesta: `registrar` devuelve `void` por contrato del puerto y la
   * escritura ocurre fuera de este ciclo.
   *
   * Hasta ahora el `traceId` moria en el log de consola y el
   * `idx_auditoria_trace_id` estaba construido para un cruce que nunca podia
   * hacerse. Esta llamada es la que cierra ese hueco.
   */
  private auditar(
    excepcion: unknown,
    status: number,
    traceId: string,
    peticion: Request,
  ): void {
    const accion = this.accionAuditable(excepcion, status);

    if (accion === undefined) {
      return;
    }

    const usuario = (peticion as Request & { usuario?: UsuarioAutenticado })
      .usuario;

    this.auditoria.registrar({
      accion,
      traceId,
      usuarioId: usuario?.id,
      // `peticion.path` y NO `peticion.url`: `url` arrastra el query string, y
      // el query string es texto que escribe el cliente. Un `?email=...` o un
      // filtro con datos personales acabaria en una tabla que despues no se
      // puede borrar. La ruta basta para saber que se intentaba hacer; el
      // detalle completo vive en el log del servidor, localizable por traceId.
      recursoAfectado: `${peticion.method} ${peticion.path}`,
      metadata: {
        status,
        // Nombre de la clase, no el mensaje: el mensaje puede llevar datos del
        // dominio y aqui solo interesa la categoria del fallo.
        tipo: excepcion instanceof Error ? excepcion.constructor.name : 'Desconocido',
      },
    });
  }

  /**
   * Decide si el fallo se audita, y como.
   *
   * ALCANCE CERRADO A PROPOSITO. `auditoria_logs` no admite borrado: cada fila
   * de ruido es permanente y degrada la selectividad de
   * `idx_auditoria_accion_fecha`. Un 404 o un 400 del ValidationPipe son
   * errores del cliente, ocurren constantemente y no dicen nada de seguridad.
   *
   * LIMITACION CONOCIDA, declarada en vez de disimulada: `TokenInvalidoError`
   * NO se audita. Esa clase cubre las cinco causas que el propio filtro unifica
   * —cookie ausente, formato invalido, inexistente, caducado o revocado— y la
   * primera se da en cada visita sin sesion. Auditarla inundaria la tabla con
   * trafico rutinario. El coste es real: un token forjado produce esa misma
   * clase y por tanto no queda registrado. Separarlo exige un error de dominio
   * distinto para el fallo de verificacion de firma, que hoy no existe.
   */
  private accionAuditable(
    excepcion: unknown,
    status: number,
  ): AccionAuditada | undefined {
    /*
      EXCEPCION AL CRITERIO DE ABAJO. Un 503 por dependencia externa caida es
      formalmente un 5xx, pero NO es un incidente del sistema: es un estado de
      configuracion o una caida ajena, y se repite identico en cada peticion
      mientras dure. Auditarlo llenaria una tabla que no se puede limpiar con
      miles de filas que dicen lo mismo y no describen ningun fallo propio.

      Va ANTES de la comprobacion de 5xx precisamente para ganarle la mano.
    */
    if (excepcion instanceof ServicioExternoNoDisponibleError) {
      return undefined;
    }

    /*
      El 502 por salida invalida del proveedor queda fuera por la misma razon:
      no es un fallo propio —el sistema hizo exactamente lo que debia, rechazar
      en la frontera— y si el modelo cambia de comportamiento se repetiria en
      cada llamada. El rastro no se pierde: el caso de uso ya registra en el log
      del servidor los codigos de validacion que fallaron.
    */
    if (excepcion instanceof RespuestaExternaInvalidaError) {
      return undefined;
    }

    // 1. Errores de servidor. Es el motivo original de este criterio.
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      return AccionAuditada.ERROR_SERVIDOR;
    }

    // 2. Fallos de autenticacion graves. Contrasena erronea, cuenta bloqueada
    //    por intentos fallidos y cuenta desactivada que intenta entrar: los
    //    tres son senal de ataque o de cuenta comprometida.
    if (
      excepcion instanceof CredencialesInvalidasError ||
      excepcion instanceof CuentaBloqueadaError ||
      excepcion instanceof CuentaInactivaError ||
      // Los dos del acceso federado: una identidad externa que no verifica y un
      // correo sin confirmar son senales de ataque tanto como una contrasena
      // erronea.
      excepcion instanceof IdentidadFederadaInvalidaError ||
      excepcion instanceof CorreoFederadoNoVerificadoError ||
      // Un codigo de segundo factor erroneo: quien llega aqui ya acerto la
      // contrasena, asi que una serie de estos es la senal mas clara de todas.
      excepcion instanceof CodigoMfaInvalidoError
    ) {
      return AccionAuditada.AUTENTICACION_FALLIDA;
    }

    // 3. Acceso denegado con identidad conocida. Cubre tanto el
    //    `ForbiddenException` de RolesGuard —violacion de rol— como
    //    `OperacionNoPermitidaError`, que es la comprobacion de pertenencia del
    //    recurso en el caso de uso (ASVS V4.1.3). Un 403 significa que alguien
    //    autenticado intento algo que no le corresponde, y eso siempre importa.
    if (status === HttpStatus.FORBIDDEN) {
      return AccionAuditada.ACCESO_DENEGADO;
    }

    return undefined;
  }

  private clasificar(excepcion: unknown): {
    status: number;
    mensajePublico: string;
  } {
    // Errores de dominio -> codigo HTTP, decidido aqui y no en el dominio.
    if (excepcion instanceof CredencialesInvalidasError) {
      // 401 con mensaje generico: no revela si el email existe (ASVS V3.2.3).
      return {
        status: HttpStatus.UNAUTHORIZED,
        mensajePublico: 'Credenciales invalidas',
      };
    }
    if (excepcion instanceof CodigoMfaInvalidoError) {
      return {
        status: HttpStatus.UNAUTHORIZED,
        mensajePublico: 'Codigo de verificacion invalido',
      };
    }
    if (excepcion instanceof TokenInvalidoError) {
      // 401 y mensaje unico para las cinco causas —cookie ausente, formato
      // invalido, inexistente, caducado o revocado—. Distinguirlas le diria al
      // atacante si el token que probo existio alguna vez; al cliente legitimo
      // no le aporta nada, porque su reaccion es la misma: volver a
      // autenticarse. El detalle real queda en el log del servidor, localizable
      // por traceId.
      return {
        status: HttpStatus.UNAUTHORIZED,
        mensajePublico: 'Sesion expirada. Vuelva a iniciar sesion.',
      };
    }
    if (
      excepcion instanceof IdentidadFederadaInvalidaError ||
      excepcion instanceof CorreoFederadoNoVerificadoError
    ) {
      // 401 y mensaje unico para ambos, igual que TokenInvalidoError: detallar
      // que parte de un token falso acerto ayuda a quien sondea el endpoint.
      return {
        status: HttpStatus.UNAUTHORIZED,
        mensajePublico: 'No se pudo verificar su identidad con el proveedor externo',
      };
    }
    if (excepcion instanceof CuentaBloqueadaError) {
      return {
        status: HttpStatus.TOO_MANY_REQUESTS,
        mensajePublico:
          'Cuenta bloqueada temporalmente por intentos fallidos. Intente mas tarde.',
      };
    }
    if (excepcion instanceof CuentaInactivaError) {
      return {
        status: HttpStatus.FORBIDDEN,
        mensajePublico: 'La cuenta esta inactiva',
      };
    }

    // Categorias compartidas por todos los modulos de negocio. Se clasifican
    // por su clase base, asi que un modulo nuevo queda cubierto en cuanto
    // extiende de ellas: no hay que volver a tocar este filtro.
    if (excepcion instanceof RecursoNoEncontradoError) {
      return {
        status: HttpStatus.NOT_FOUND,
        mensajePublico: 'Recurso no encontrado',
      };
    }
    if (excepcion instanceof ConflictoDeEstadoError) {
      return {
        status: HttpStatus.CONFLICT,
        mensajePublico:
          'La operacion entra en conflicto con el estado actual del recurso',
      };
    }
    if (excepcion instanceof OperacionNoPermitidaError) {
      // 403 y NO 404: aqui el solicitante ya sabe que el recurso existe —suele
      // ser suyo—, asi que ocultarlo no protege nada y solo le haria creer que
      // su registro desaparecio. A diferencia del resto de categorias, el
      // mensaje del dominio SI sale al cliente: explica que accion concreta no
      // se permite, que es lo unico accionable. Esos mensajes se redactan sin
      // identificadores ni datos de terceros.
      return {
        status: HttpStatus.FORBIDDEN,
        mensajePublico: (excepcion as OperacionNoPermitidaError).message,
      };
    }

    if (excepcion instanceof ServicioExternoNoDisponibleError) {
      // 503: el servicio existe, no responde ahora. El mensaje del dominio SI
      // sale al cliente —como en OperacionNoPermitidaError— porque es lo unico
      // accionable; se redacta sin nombrar proveedor ni configuracion.
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        mensajePublico: (excepcion as ServicioExternoNoDisponibleError).message,
      };
    }

    if (excepcion instanceof RespuestaExternaInvalidaError) {
      // 502: el proveedor contesto, pero con algo inutilizable. El mensaje del
      // dominio sale al cliente porque dice lo accionable —reintentar— y se
      // redacta sin repetir lo que devolvio el proveedor.
      return {
        status: HttpStatus.BAD_GATEWAY,
        mensajePublico: (excepcion as RespuestaExternaInvalidaError).message,
      };
    }

    if (excepcion instanceof HttpException) {
      const status = excepcion.getStatus();
      const cuerpo = excepcion.getResponse();

      // Los 4xx los provoca el cliente y su mensaje es seguro de devolver
      // (incluye los del ValidationPipe). Los 5xx se ocultan siempre.
      if (status < HttpStatus.INTERNAL_SERVER_ERROR) {
        return {
          status,
          mensajePublico:
            typeof cuerpo === 'string'
              ? cuerpo
              : ((cuerpo as { message?: string | string[] }).message !==
                  undefined
                  ? String((cuerpo as { message: string | string[] }).message)
                  : excepcion.message),
        };
      }
      return {
        status,
        mensajePublico: 'Error interno del servidor',
      };
    }

    // Cualquier DomainError no contemplado arriba sigue siendo culpa del
    // cliente, no del servidor.
    if (excepcion instanceof DomainError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        mensajePublico: 'Solicitud invalida',
      };
    }

    // Desconocido: errores de Prisma, bugs, fallos de red. Nada sale fuera.
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      mensajePublico: 'Error interno del servidor',
    };
  }
}
