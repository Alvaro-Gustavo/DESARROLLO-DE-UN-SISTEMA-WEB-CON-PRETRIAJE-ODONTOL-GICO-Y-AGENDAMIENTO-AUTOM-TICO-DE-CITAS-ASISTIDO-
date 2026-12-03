/**
 * Puerto de auditoria: registro append-only de eventos criticos (ASVS V7.1.4).
 *
 * POR QUE `registrar` DEVUELVE `void` Y NO `Promise<void>`
 *
 * No es un descuido de tipado: es el contrato. Devolver una promesa invitaria a
 * que una capa la esperase, y entonces el tiempo de respuesta HTTP al cliente
 * pasaria a depender de una escritura que no le importa. Peor: un fallo de la
 * base de datos en la auditoria tumbaria la peticion que se estaba auditando.
 *
 * Al devolver `void` el compilador impide `await auditoria.registrar(...)`, asi
 * que la propiedad "auditar nunca bloquea ni rompe la operacion principal" queda
 * garantizada por el tipo y no por la disciplina de quien escribe el codigo.
 *
 * La contrapartida es que el llamante no puede saber si la fila se escribio. Por
 * eso existe `vaciarPendientes()`: el unico punto donde el resultado importa.
 */

export const AUDITORIA_PORT = Symbol('AuditoriaPort');

/**
 * Acciones auditadas. Valor literal que se guarda en `auditoria_logs.accion`
 * (VARCHAR(100)), no un enum de PostgreSQL: el catalogo crece a medida que se
 * auditan mas operaciones, y ampliar un enum de base de datos exige migracion.
 *
 * El alcance es deliberadamente corto. Auditar de mas es tan daniño como
 * auditar de menos: una tabla que no se puede borrar y recibe ruido deja de ser
 * consultable, y el `idx_auditoria_accion_fecha` pierde selectividad.
 */
export const AccionAuditada = {
  /** 5xx no controlado. Persiste el `traceId` que el cliente ve en la respuesta. */
  ERROR_SERVIDOR: 'ERROR_SERVIDOR',
  /** 403: identidad conocida a la que no le corresponde el recurso. */
  ACCESO_DENEGADO: 'ACCESO_DENEGADO',
  /** Credenciales erroneas, cuenta bloqueada o cuenta inactiva. Ver la nota del filtro. */
  AUTENTICACION_FALLIDA: 'AUTENTICACION_FALLIDA',
  /** Unica operacion destructiva del sistema, y se audita al confirmarse. */
  RECEPCIONISTA_ELIMINADO: 'RECEPCIONISTA_ELIMINADO',
  /*
    Administracion de cuentas. Las cinco cambian QUIEN puede entrar y QUE puede
    hacer dentro: son las operaciones de mayor privilegio del sistema, y por eso
    entran en un registro que no admite borrado. `metadata` lleva el rol
    anterior y el nuevo cuando aplica; nunca la contrasena ni su hash.
  */
  USUARIO_CREADO: 'USUARIO_CREADO',
  USUARIO_ROL_CAMBIADO: 'USUARIO_ROL_CAMBIADO',
  USUARIO_DESACTIVADO: 'USUARIO_DESACTIVADO',
  USUARIO_REACTIVADO: 'USUARIO_REACTIVADO',
  USUARIO_PASSWORD_RESTABLECIDA: 'USUARIO_PASSWORD_RESTABLECIDA',
  /*
    Cambia la cuenta a la que pagan los pacientes. Un QR sustituido por el de
    otra cuenta es un fraude que solo se descubre cuando falta el dinero:
    `metadata` lleva la ruta anterior y la nueva, y los archivos viejos no se
    borran, de modo que siempre se puede ver que QR estaba activo y cuando.
  */
  QR_DE_COBRO_REEMPLAZADO: 'QR_DE_COBRO_REEMPLAZADO',
  /*
    Ciclo de vida de las sesiones. `metadata` lleva el `sesionId` y el metodo
    (PASSWORD o GOOGLE), nunca la IP: la IP vive en `sesiones`, que se puede
    depurar segun la politica de conservacion; esta tabla no se borra nunca.
  */
  LOGIN_EXITOSO: 'LOGIN_EXITOSO',
  LOGOUT: 'LOGOUT',
  /** Cierre forzado: por un SUPERADMIN o por reutilizacion de un token. */
  SESION_REVOCADA: 'SESION_REVOCADA',
  /*
    Cambios del segundo factor. El secreto y los codigos nunca van en
    `metadata`; solo el hecho y, al activar, cuantos codigos se emitieron.
  */
  MFA_ACTIVADO: 'MFA_ACTIVADO',
  MFA_CODIGO_RECUPERACION_USADO: 'MFA_CODIGO_RECUPERACION_USADO',
} as const;

export type AccionAuditada =
  (typeof AccionAuditada)[keyof typeof AccionAuditada];

/**
 * Evento a registrar.
 *
 * `metadata` es `unknown` a proposito: obliga a serializar valores simples. Lo
 * que NO puede contener lo fija el COMMENT de la tabla —password_hash, tokens en
 * claro, contenido clinico textual— y lo vigila cada llamante, porque un tipo no
 * puede impedir que alguien meta una contrasena en un campo libre.
 */
export interface EventoAuditable {
  readonly accion: AccionAuditada;
  /** UUID v4. En un 5xx es el mismo que viaja al cliente, y ese es el cruce que habilita `idx_auditoria_trace_id`. */
  readonly traceId: string;
  /** Quien la ejecuto. Ausente en un login fallido: ahi todavia no hay identidad. */
  readonly usuarioId?: string;
  /** Sobre que. Texto corto; se recorta a 150 caracteres antes de insertar. */
  readonly recursoAfectado?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AuditoriaPort {
  /** Encola la escritura. No bloquea, no lanza, no se puede esperar (ver cabecera). */
  registrar(evento: EventoAuditable): void;

  /**
   * Espera a que terminen las escrituras encoladas.
   *
   * Existe para dos casos concretos, y para ninguno mas:
   *   - el apagado del proceso, donde perder los eventos en vuelo seria perder
   *     justo los de la ultima peticion antes de caerse;
   *   - las pruebas, que necesitan un punto determinista donde afirmar que la
   *     fila existe sin recurrir a esperas por tiempo.
   */
  vaciarPendientes(): Promise<void>;
}
