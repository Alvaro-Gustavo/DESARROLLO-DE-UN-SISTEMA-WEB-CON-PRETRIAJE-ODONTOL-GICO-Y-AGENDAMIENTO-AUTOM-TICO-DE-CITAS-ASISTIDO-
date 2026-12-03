import {
  ArgumentsHost,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import {
  CredencialesInvalidasError,
  CuentaBloqueadaError,
  CuentaInactivaError,
  TokenInvalidoError,
} from '../../../modules/auth/domain/errors/auth.errors';
import { SalidaDelModeloInvalidaError } from '../../../modules/ia/domain/errors/ia.errors';
import { OperacionNoPermitidaError } from '../../domain/errors/domain.error';
import {
  AccionAuditada,
  type AuditoriaPort,
  type EventoAuditable,
} from '../../domain/ports/auditoria.port';
import { AllExceptionsFilter } from './all-exceptions.filter';

/**
 * Pruebas del alcance de auditoria del filtro global.
 *
 * Lo que se verifica no es el formato de la respuesta —eso ya lo cubren las
 * suites E2E— sino la DECISION de que se audita y que no. Es la parte cara de
 * equivocarse: auditar de menos deja un hueco de cumplimiento (ASVS V7.1.4) y
 * auditar de mas llena de ruido permanente una tabla que no se puede limpiar.
 */

class RecursoAjenoError extends OperacionNoPermitidaError {}

describe('AllExceptionsFilter — alcance de auditoria', () => {
  let eventos: EventoAuditable[];
  let auditoria: AuditoriaPort;
  let filtro: AllExceptionsFilter;
  let estado: number | undefined;
  let cuerpo: Record<string, unknown> | undefined;

  function hostConPeticion(
    peticion: Record<string, unknown>,
  ): ArgumentsHost {
    const respuesta = {
      status(codigo: number) {
        estado = codigo;
        return this;
      },
      json(datos: Record<string, unknown>) {
        cuerpo = datos;
        return this;
      },
    };

    return {
      switchToHttp: () => ({
        getResponse: () => respuesta,
        getRequest: () => peticion,
      }),
    } as unknown as ArgumentsHost;
  }

  const peticionBase = {
    method: 'GET',
    url: '/pacientes?email=ana@ejemplo.test',
    path: '/pacientes',
  };

  beforeAll(() => {
    // El filtro registra el detalle real por consola. Silenciarlo mantiene
    // legible la salida de la suite sin alterar el comportamiento probado.
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    eventos = [];
    estado = undefined;
    cuerpo = undefined;
    auditoria = {
      registrar: (evento) => {
        eventos.push(evento);
      },
      vaciarPendientes: () => Promise.resolve(),
    };
    filtro = new AllExceptionsFilter(auditoria);
  });

  describe('eventos que SI se auditan', () => {
    it('audita un 5xx no controlado con el mismo traceId que recibe el cliente', () => {
      filtro.catch(new Error('fallo de conexion con la base'), hostConPeticion(peticionBase));

      expect(estado).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(eventos).toHaveLength(1);
      expect(eventos[0].accion).toBe(AccionAuditada.ERROR_SERVIDOR);

      // El cruce por `idx_auditoria_trace_id` solo funciona si el identificador
      // persistido es EXACTAMENTE el que el usuario puede reportar. Era el hueco
      // que este criterio existia para cerrar.
      expect(eventos[0].traceId).toBe(cuerpo?.traceId);
    });

    it('audita la contrasena erronea como fallo de autenticacion, sin usuario', () => {
      filtro.catch(new CredencialesInvalidasError(), hostConPeticion(peticionBase));

      expect(eventos).toHaveLength(1);
      expect(eventos[0].accion).toBe(AccionAuditada.AUTENTICACION_FALLIDA);
      // Todavia no hay identidad resuelta: la columna admite NULL para esto.
      expect(eventos[0].usuarioId).toBeUndefined();
    });

    it('audita la cuenta bloqueada por intentos fallidos', () => {
      filtro.catch(new CuentaBloqueadaError(new Date()), hostConPeticion(peticionBase));

      expect(eventos[0].accion).toBe(AccionAuditada.AUTENTICACION_FALLIDA);
    });

    it('audita la cuenta inactiva como autenticacion y no como acceso denegado', () => {
      // Se clasifica 403, asi que sin el orden correcto de comprobaciones caeria
      // en ACCESO_DENEGADO. La causa real es una cuenta desactivada intentando
      // entrar, que pertenece al eje de autenticacion.
      filtro.catch(new CuentaInactivaError(), hostConPeticion(peticionBase));

      expect(estado).toBe(HttpStatus.FORBIDDEN);
      expect(eventos[0].accion).toBe(AccionAuditada.AUTENTICACION_FALLIDA);
    });

    it('audita la violacion de rol de RolesGuard con el usuario que la intento', () => {
      const peticion = {
        ...peticionBase,
        method: 'DELETE',
        path: '/recepcionistas/3f2a',
        usuario: { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', rol: 'RECEPCIONISTA' },
      };

      filtro.catch(new ForbiddenException('Acceso denegado'), hostConPeticion(peticion));

      expect(eventos[0].accion).toBe(AccionAuditada.ACCESO_DENEGADO);
      expect(eventos[0].usuarioId).toBe('7c9e6679-7425-40de-944b-e07fc1f90ae7');
      expect(eventos[0].recursoAfectado).toBe('DELETE /recepcionistas/3f2a');
    });

    it('audita tambien la comprobacion de pertenencia del caso de uso (ASVS V4.1.3)', () => {
      filtro.catch(
        new RecursoAjenoError('No puede consultar la ficha de otro paciente'),
        hostConPeticion(peticionBase),
      );

      expect(estado).toBe(HttpStatus.FORBIDDEN);
      expect(eventos[0].accion).toBe(AccionAuditada.ACCESO_DENEGADO);
    });
  });

  describe('eventos que NO se auditan', () => {
    it.each([
      ['404 de recurso inexistente', new NotFoundException('no existe')],
      ['400 del ValidationPipe', new HttpException('campo invalido', HttpStatus.BAD_REQUEST)],
      ['429 del throttler', new HttpException('demasiadas', HttpStatus.TOO_MANY_REQUESTS)],
    ])('ignora el %s: es error del cliente y no dice nada de seguridad', (_caso, excepcion) => {
      filtro.catch(excepcion, hostConPeticion(peticionBase));

      expect(eventos).toHaveLength(0);
    });

    it('ignora TokenInvalidoError — limitacion conocida y declarada', () => {
      // Esa clase cubre tambien "cookie ausente", que ocurre en cada visita sin
      // sesion. Auditarla inundaria la tabla de trafico rutinario. El coste
      // aceptado: un token forjado produce la misma clase y no queda registrado.
      filtro.catch(new TokenInvalidoError(), hostConPeticion(peticionBase));

      expect(eventos).toHaveLength(0);
    });

    it('la salida invalida del modelo es un 502 accionable que no se audita', () => {
      /*
        Fue un 400 hasta el 2026-10-07, y el 400 le decia al cliente que su
        peticion estaba mal y que no reintentara. Es formalmente un 5xx, asi que
        sin la exclusion explicita acabaria en `auditoria_logs` como
        ERROR_SERVIDOR: una fila permanente por cada vez que el modelo divaga.
      */
      filtro.catch(
        new SalidaDelModeloInvalidaError('la clasificacion no encaja'),
        hostConPeticion(peticionBase),
      );

      expect(estado).toBe(HttpStatus.BAD_GATEWAY);
      expect(cuerpo?.message).toContain('Intente de nuevo');
      expect(eventos).toHaveLength(0);
    });
  });

  describe('higiene del dato persistido', () => {
    it('no persiste el query string, que es texto escrito por el cliente', () => {
      filtro.catch(new Error('fallo'), hostConPeticion(peticionBase));

      const serializado = JSON.stringify(eventos[0]);
      expect(serializado).not.toContain('ana@ejemplo.test');
      expect(serializado).not.toContain('?');
      expect(eventos[0].recursoAfectado).toBe('GET /pacientes');
    });

    it('guarda la clase del error, nunca su mensaje', () => {
      // El mensaje puede arrastrar datos del dominio, y la fila no se puede
      // borrar despues si se cuela uno.
      filtro.catch(new Error('paciente Ana Lopez no encontrado'), hostConPeticion(peticionBase));

      expect(eventos[0].metadata).toEqual({ status: 500, tipo: 'Error' });
      expect(JSON.stringify(eventos[0])).not.toContain('Ana Lopez');
    });
  });

  it('responde al cliente aunque la auditoria lance', () => {
    /*
      Regresion del requisito §2: auditar no puede romper la peticion auditada.

      Este caso no lo cubre el adaptador —que ya captura lo suyo— sino el propio
      filtro, que es lo ultimo antes de responder. Sin la proteccion, Express se
      quedaria sin respuesta y el cliente veria un cuelgue en lugar del error
      que habia provocado.
    */
    filtro = new AllExceptionsFilter({
      registrar: () => {
        throw new Error('la tabla de auditoria no esta disponible');
      },
      vaciarPendientes: () => Promise.resolve(),
    });

    expect(() =>
      filtro.catch(new Error('fallo original'), hostConPeticion(peticionBase)),
    ).not.toThrow();

    // Y el cliente recibe su error original intacto, con traceId utilizable.
    expect(estado).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(cuerpo?.message).toBe('Error interno del servidor');
    expect(typeof cuerpo?.traceId).toBe('string');
  });
});
