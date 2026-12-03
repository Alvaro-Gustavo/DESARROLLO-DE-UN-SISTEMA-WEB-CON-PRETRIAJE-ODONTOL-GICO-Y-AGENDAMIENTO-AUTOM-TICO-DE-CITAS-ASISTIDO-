/**
 * Tipos del contrato con el backend de Duodent.
 *
 * Se escriben a mano y no se generan: el backend no publica OpenAPI todavia.
 * Cada tipo de este archivo corresponde a una interfaz `*Respuesta` real de
 * `duodent-backend-v2` (commit `c9cb15c`), no a una suposicion sobre ella.
 */

/**
 * UN IMPORTE MONETARIO, SIEMPRE COMO CADENA. Nunca `number`.
 *
 * Es la regla mas importante de este archivo y la que mas facil es romper sin
 * darse cuenta, porque `number` compila igual de bien.
 *
 * El backend representa el dinero en centavos enteros (`bigint`) dentro del
 * value object `Dinero`, y lo serializa como texto —"150.00"— precisamente para
 * no entregarselo al cliente como flotante. Un `number` en JSON es un IEEE 754
 * de doble precision: `0.1 + 0.2` da `0.30000000000000004`. Convertirlo aqui
 * reintroduciria en el navegador el error de redondeo que el servidor se tomo
 * la molestia de evitar, y el sintoma seria un total que no cuadra con la suma
 * de sus lineas por unos centavos que nadie sabe explicar.
 *
 * El alias no anade seguridad de tipos por si mismo —es `string`— pero hace que
 * un `number` en un campo de importe sea VISIBLE al leer el codigo. Para
 * mostrar un importe se usa `formatearImporte`, que recibe y devuelve texto.
 */
export type ImporteDecimal = string;

/** Marca de tiempo ISO 8601 tal y como la emite el backend. */
export type FechaISO = string;

export type RolUsuario =
  | 'SUPERADMIN'
  | 'RECEPCIONISTA'
  | 'ODONTOLOGO'
  | 'PACIENTE';

/**
 * Cuerpo de error uniforme que emite `AllExceptionsFilter`.
 *
 * `traceId` es lo unico que hace accionable un 500: el detalle real queda en el
 * log del servidor y este identificador es el que permite encontrarlo. Se
 * muestra al usuario en los errores internos, no se descarta.
 */
export interface RespuestaError {
  readonly statusCode: number;
  readonly message: string;
  readonly traceId: string;
  readonly timestamp: FechaISO;
}

/** Envoltorio de todos los listados paginados del backend. */
export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  readonly totalPaginas: number;
}

// ---------------------------------------------------------------------------
// Identidad
// ---------------------------------------------------------------------------

/**
 * Lo que devuelve `GET /perfil`.
 *
 * SOLO `id` y `rol`: es `UsuarioAutenticado`, la identidad que JwtAuthGuard
 * resuelve desde el token, no la fila completa del usuario. El email NO viaja
 * aqui —verificado sobre `peticion-autenticada.ts`— asi que la interfaz no puede
 * saludar por nombre sin pedir el perfil concreto del rol
 * (`/doctores/mi-perfil`, `/pacientes/mi-ficha`, ...).
 */
export interface PerfilRespuesta {
  readonly id: string;
  readonly rol: RolUsuario;
}

/**
 * Una cuenta tal y como la publica `GET /usuarios` (solo SUPERADMIN).
 *
 * Sin `passwordHash` ni contador de intentos: el backend declara la respuesta
 * campo a campo para que la credencial no pueda salir por accidente.
 */
export interface UsuarioCuenta {
  readonly id: string;
  readonly email: string;
  readonly rol: RolUsuario;
  readonly activo: boolean;
  readonly mfaActivo: boolean;
  /** Hay un bloqueo temporal vigente por intentos fallidos. */
  readonly bloqueado: boolean;
  readonly bloqueadoHasta: FechaISO | null;
}

/** Cuerpo de `POST /usuarios`. La contrasena inicial la elige el administrador. */
export interface CrearUsuario {
  readonly email: string;
  readonly rol: RolUsuario;
  readonly password: string;
}

/** Lo que devuelve `POST /auth/login`. El refresh token NUNCA sale en el cuerpo. */
/**
 * Lo que responde `POST /auth/login`: la sesion, o el aviso de que la cuenta
 * tiene verificacion en dos pasos y falta el codigo. En el segundo caso el
 * backend solo deja una cookie intermedia (HttpOnly, 5 minutos).
 */
export type LoginRespuesta =
  | { readonly accessToken: string }
  | { readonly mfaRequerido: true };

/** Paso 1 del alta del MFA (`POST /auth/mfa/activar`). */
export interface AltaDeMfa {
  readonly otpauthUrl: string;
  /** El QR como data URL PNG, listo para un `<img>`. */
  readonly qrDataUrl: string;
  /** El secreto en base32, para teclearlo si la camara no lee el QR. */
  readonly secreto: string;
}

/** Paso 2 (`POST /auth/mfa/confirmar`): se muestran UNA sola vez. */
export interface ConfirmacionDeMfa {
  readonly codigosDeRecuperacion: readonly string[];
}

export interface CredencialesLogin {
  readonly email: string;
  readonly password: string;
}

// ---------------------------------------------------------------------------
// Catalogo de tratamientos
// ---------------------------------------------------------------------------

export interface TipoTratamientoRespuesta {
  readonly id: string;
  readonly doctorId: string;
  readonly nombre: string;
  /** Importe: cadena decimal. Ver ImporteDecimal. */
  readonly precioBase: ImporteDecimal;
  readonly duracionMinutos: number;
  /** Baja logica: un tratamiento retirado no se borra, se desactiva. */
  readonly activo: boolean;
  /**
   * Portada de la tarjeta: `/uploads/tratamientos/<uuid>.<ext>` o null. Ruta
   * del backend servida por el proxy, igual que las imagenes del portal.
   */
  readonly imagenUrl: string | null;
  /**
   * Lo que el paciente lee en «Ver detalles» al reservar. La redacta el
   * odontologo en su catalogo; null si aun no lo hizo.
   */
  readonly descripcion: string | null;
}

/**
 * Cuerpo de `POST /tipos-tratamiento`.
 *
 * NI `doctorId` NI `activo`, y ninguna de las dos ausencias es un olvido.
 *
 * `doctorId` lo resuelve el backend desde el token: si el cliente pudiera
 * enviarlo, un odontologo podria publicar precios en el catalogo de un colega.
 * `activo` no se acepta porque todo tratamiento nace ofertable; se retira
 * despues con el PATCH.
 *
 * El backend valida con `forbidNonWhitelisted: true`, asi que mandar cualquier
 * campo de mas NO se ignora: responde 400. Por eso este tipo es exacto y no un
 * `Partial` comodo.
 */
export interface CrearTipoTratamiento {
  readonly nombre: string;
  readonly precioBase: ImporteDecimal;
  readonly duracionMinutos: number;
  readonly descripcion?: string | null;
}

/**
 * Cuerpo de `PATCH /tipos-tratamiento/:id`. Todos los campos opcionales.
 *
 * Se envia SOLO lo que cambia. Reenviar el objeto entero convertiria el PATCH en
 * un PUT de facto y pisaria con valores leidos hace rato un campo que otro pudo
 * cambiar mientras tanto.
 *
 * `activo: false` es la baja logica: sustituye al DELETE, que no existe en este
 * recurso.
 */
export interface ActualizarTipoTratamiento {
  readonly nombre?: string;
  readonly precioBase?: ImporteDecimal;
  readonly duracionMinutos?: number;
  readonly activo?: boolean;
  /** `null` borra la descripcion. */
  readonly descripcion?: string | null;
}

// ---------------------------------------------------------------------------
// Cuadro profesional
// ---------------------------------------------------------------------------

/**
 * Lo que devuelve `GET /doctores/mi-perfil`.
 *
 * Hace falta para el catalogo: `GET /perfil` solo trae `{ id, rol }`, y el
 * `id` de ahi es el del USUARIO, mientras que `tipos_tratamiento.doctor_id`
 * apunta a la tabla `doctores`, que es otra cosa. Sin esta llamada no se puede
 * filtrar "mi catalogo" sin confundir ambos identificadores.
 *
 * Responde 404 a quien no tiene perfil de doctor —recepcion, un paciente—, y esa
 * es la respuesta correcta, no un error.
 */
export interface DoctorRespuesta {
  readonly id: string;
  readonly usuarioId: string;
  readonly especialidad: string;
  readonly numeroColegiatura: string;
  readonly creadoEn: FechaISO;
  /** Perfil publico que redacta el propio doctor. Null si aun no lo hizo. */
  readonly nombrePublico: string | null;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;
}

/** Cuerpo de `PATCH /doctores/mi-perfil`. `null` o vacio borra el campo. */
export interface ActualizarMiPerfilPublico {
  readonly nombrePublico?: string | null;
  readonly descripcionCorta?: string | null;
}

/**
 * Estado de cuenta de un paciente (`GET /pacientes/:id/estado-cuenta`).
 *
 * SUPERFICIE CERRADA Y SIN NADA CLINICO: del paciente, id y nombre; de cada
 * movimiento, su importe y, si cuelga de una cita, la fecha y el tratamiento
 * que se cobra. Importes en cadena decimal; `saldo` con signo (negativo = a
 * favor del paciente).
 */
export interface EstadoDeCuentaRespuesta {
  readonly paciente: { readonly id: string; readonly nombreCompleto: string };
  readonly costoTotal: ImporteDecimal;
  readonly abonado: ImporteDecimal;
  readonly reembolsado: ImporteDecimal;
  readonly ajustes: ImporteDecimal;
  readonly saldo: ImporteDecimal;
  readonly movimientos: ReadonlyArray<{
    readonly id: string;
    readonly tipoMovimiento: TipoMovimientoFinanciero;
    readonly monto: ImporteDecimal;
    readonly registradoEn: FechaISO;
    readonly cita: {
      readonly id: string;
      readonly fechaHoraInicio: FechaISO;
      readonly tratamiento: string;
    } | null;
  }>;
  /** Total de movimientos de la cuenta; se listan los ultimos 100. */
  readonly totalMovimientos: number;
}

/** Cuerpo de `POST /pagos`. Importe POSITIVO. */
export interface RegistrarAbono {
  readonly pacienteId: string;
  readonly citaId?: string;
  readonly monto: ImporteDecimal;
}

/** QR de cobro vigente (`GET /configuracion/qr`). */
export interface QrDeCobroRespuesta {
  /** Ruta de la imagen (`/uploads/sistema/<uuid>.png`), o `null` sin configurar. */
  readonly qrUrl: string | null;
  readonly actualizadoEn: string | null;
}

/**
 * Un profesional del directorio publico (`GET /portal/equipo`).
 *
 * SIN PRECIOS: el catalogo publico dice que se ofrece y cuanto dura; el precio
 * lo ve el paciente al reservar, identificado.
 */
export interface ProfesionalPublico {
  readonly id: string;
  readonly nombrePublico: string | null;
  readonly especialidad: string;
  readonly especialidadEtiqueta: string;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;
  readonly tratamientos: readonly {
    readonly id: string;
    readonly nombre: string;
    readonly duracionMinutos: number;
    readonly imagenUrl: string | null;
  }[];
}

// ---------------------------------------------------------------------------
// Citas
// ---------------------------------------------------------------------------

/**
 * SIETE estados, no cinco.
 *
 * CORRECCION DE UN ERROR PROPIO: este tipo se escribio con cinco valores y el
 * enum real de `schema.prisma` tiene siete — faltaban `CHECKIN` y `EN_ATENCION`.
 * Verificado sobre el enum y sobre una respuesta real, que devuelve
 * `transicionesPermitidas: ["CONFIRMADA","CHECKIN","CANCELADA","NO_ASISTIO"]`.
 *
 * No era inofensivo: la agenda de recepcion pinta sus botones a partir de
 * `transicionesPermitidas`, asi que un estado ausente del tipo habria dejado sin
 * representar el momento en que el paciente llega al mostrador.
 *
 * Recorrido normal:
 * AGENDADA -> CONFIRMADA -> CHECKIN -> EN_ATENCION -> COMPLETADA.
 */
export type EstadoCita =
  /**
   * RN-05. El paciente tomo el hueco por su cuenta y el adelanto del 30% esta
   * pendiente de verificacion por recepcion.
   *
   * SE AÑADIO EN EL CIERRE DE LA FASE 4, junto con EXPIRADA. Faltaban desde que
   * el backend las incorporo al enum, y la ausencia no era inofensiva: el
   * `Record<EstadoCita, string>` que traduce estados a texto para el paciente
   * compilaba sin ellas, asi que una reserva se habria pintado con `undefined`
   * donde deberia decir «Pendiente de pago».
   */
  | 'RESERVADA'
  | 'AGENDADA'
  | 'CONFIRMADA'
  | 'CHECKIN'
  | 'EN_ATENCION'
  | 'COMPLETADA'
  | 'CANCELADA'
  | 'NO_ASISTIO'
  /** RN-05. El plazo vencio sin pago y la franja volvio a ofertarse. */
  | 'EXPIRADA';

export interface CitaRespuesta {
  /** Solo se entrega al odontólogo asignado, nunca a recepción. */
  readonly triaje?: {
    readonly referencia: string;
    readonly descripcionOriginal: string | null;
    readonly urgencia: UrgenciaTriaje;
    readonly especialidadSugerida: string;
    readonly razonamientoOrientativo: string;
    readonly clasificadoEn: string;
  };
  readonly recepcion?: {
    readonly nombrePaciente: string;
    readonly telefono: string | null;
    readonly profesional: string | null;
    readonly especialidad: string;
    readonly tratamiento: string;
    readonly precioBase: string;
    readonly nota: string | null;
    readonly observacion: string | null;
    readonly medioPago: string | null;
    readonly pagoReportado: boolean;
  };
  /** Titular o recepción autorizada, cuando existe constancia del pago verificado. */
  readonly confirmacion?: FichaConfirmacionCita | null;
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  readonly fechaHoraInicio: FechaISO;
  readonly fechaHoraFin: FechaISO;
  readonly duracionMinutos: number;
  readonly estado: EstadoCita;
  /**
   * Estados alcanzables desde el actual, calculados por el backend.
   *
   * La interfaz pinta SOLO estos botones en vez de replicar la maquina de
   * estados. Duplicarla en el cliente es como las dos copias acaban divergiendo,
   * y la divergencia se manifiesta como un boton que existe y siempre falla.
   */
  readonly transicionesPermitidas: readonly EstadoCita[];
  /** Si sigue ocupando la franja del doctor. Refleja el EXCLUDE parcial. */
  readonly ocupaAgenda: boolean;
  /**
   * RN-05: hasta cuando esta retenida la franja. `null` si no es una reserva.
   *
   * ES EL DATO MAS ACCIONABLE QUE RECIBE EL PACIENTE AL RESERVAR: sin el no sabe
   * cuanto tiempo tiene para pagar, y su reserva se expiraria sin aviso. Es el
   * equivalente al reloj de una compra en linea.
   */
  readonly reservaExpiraEn: FechaISO | null;
  readonly creadoPor: string;
  readonly creadoEn: FechaISO;
}

export interface FichaConfirmacionCita {
  readonly porcentaje?: number;
  readonly paciente: string;
  readonly tratamiento: string;
  readonly profesional: string | null;
  readonly especialidad: string;
  readonly total: ImporteDecimal | null;
  readonly adelanto: ImporteDecimal | null;
  readonly saldo: ImporteDecimal | null;
  readonly verificadoEn: FechaISO;
}

/**
 * Respuesta de `PATCH /citas/:id/confirmacion-de-pago` (RN-06, RN-07).
 *
 * La usa el mostrador, no el portal: el paciente no confirma su propio pago.
 */
export interface ConfirmacionDePagoRespuesta {
  readonly cita: CitaRespuesta;
  /** El adelanto exigido, en POSITIVO. El signo del ledger no sale a la API. */
  readonly adelanto: string;
  readonly precioBase: string;
  readonly porcentajeAplicado: number;
  readonly transaccionId: string | null;
  /** `true` si la peticion no ejecuto nada porque la clave ya se habia usado. */
  readonly repetida: boolean;
}

/**
 * Cuerpo de `POST /citas`.
 *
 * NI `creadoPor` NI `estado`. El primero lo resuelve el backend desde el token
 * —si el cliente pudiera enviarlo, se podria falsear quien ocupo la franja—; el
 * segundo lo fija el DEFAULT de la columna, y aceptarlo permitiria crear una
 * cita ya COMPLETADA saltandose la maquina de estados entera.
 *
 * `fechaHoraFin` LA CALCULA EL CLIENTE, y es el campo delicado de este tipo: el
 * backend NO la deriva de la duracion del tratamiento, la acepta tal cual. Una
 * franja mal calculada se guarda sin error. Por eso se construye siempre con
 * `finDeLaCita()` y se muestra en pantalla antes de enviar.
 */
export interface AgendarCita {
  /**
   * OPCIONAL desde el cierre de la fase 4.
   *
   * Un paciente que reserva para si mismo NO lo envia: el backend lo IMPONE
   * desde el token. Y si enviara uno ajeno recibiria 403, asi que omitirlo no es
   * una comodidad — es la unica forma correcta de reservar desde el portal.
   * Recepcion si lo declara, porque su token no identifica a ningun paciente.
   */
  readonly pacienteId?: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  /**
   * La sesion de pretriaje que origina la cita, si la hubo. El backend exige que
   * sea del paciente de la cita y responde 404 si no lo es.
   */
  readonly triajeSesionId?: string;
  /** ISO 8601 CON zona explicita: la columna es `timestamptz`. */
  readonly fechaHoraInicio: FechaISO;
  readonly fechaHoraFin: FechaISO;
}

// ---------------------------------------------------------------------------
// Pacientes
// ---------------------------------------------------------------------------

export interface PacienteRespuesta {
  readonly id: string;
  readonly usuarioId: string;
  readonly nombreCompleto: string;
  readonly fechaNacimiento: FechaISO;
  readonly telefonoContacto: string | null;
  readonly edad: number;
  readonly esMenorDeEdad: boolean;
  readonly creadoEn: FechaISO;
}

/**
 * Cuerpo del alta de paciente (`POST /pacientes`).
 *
 * `usuarioId` ES OBLIGATORIO Y NO LO CREA ESTE FORMULARIO. Una ficha de paciente
 * se cuelga de una cuenta de `usuarios` que ya debe existir. Desde el
 * 2026-10-03 la crea administracion (`POST /usuarios`); hasta entonces solo
 * podia crearse por SQL o por el seed, porque no habia modulo de identidad.
 *
 * Un SUPERADMIN la elige de una lista (`GET /usuarios?sinPerfil=true`); una
 * recepcionista, que no puede listar cuentas, escribe el identificador.
 *
 * `fechaNacimiento` viaja como `YYYY-MM-DD` sin hora ni zona: es una fecha de
 * calendario y el backend la valida con `@IsISO8601({ strict: true })`.
 */
export interface CrearPaciente {
  readonly usuarioId: string;
  readonly nombreCompleto: string;
  readonly fechaNacimiento: string;
  /** `null` es legitimo: el paciente no dio telefono. */
  readonly telefonoContacto: string | null;
}

/**
 * Cuerpo de la rectificacion (`PATCH /pacientes/:id`).
 *
 * TODO OPCIONAL, y la distincion entre ausente y `null` es semantica del
 * backend que hay que respetar aqui: un campo ausente significa "no tocar" y
 * `telefonoContacto: null` significa "borrarlo". Aplanar las dos cosas haria
 * que corregir solo el nombre borrase el telefono del paciente.
 *
 * `usuarioId` NO esta, igual que en el DTO del backend: reasignar una ficha
 * clinica a otra cuenta no puede colarse por el endpoint que corrige un
 * telefono.
 */
export interface ActualizarPaciente {
  readonly nombreCompleto?: string;
  readonly fechaNacimiento?: string;
  readonly telefonoContacto?: string | null;
}

// ---------------------------------------------------------------------------
// Doctores
// ---------------------------------------------------------------------------

export interface DoctorListadoRespuesta {
  readonly id: string;
  readonly usuarioId: string;
  readonly especialidad: string;
  readonly numeroColegiatura: string;
  readonly creadoEn: FechaISO;
  /** Perfil publico que redacta el propio doctor. Null si aun no lo hizo. */
  readonly nombrePublico: string | null;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;
}

// ---------------------------------------------------------------------------
// Recepcionistas
// ---------------------------------------------------------------------------

/**
 * Lo que devuelve `GET /recepcionistas`.
 *
 * TRES CAMPOS, Y NINGUNO ES EL NOMBRE. No es una omision de este tipo: el
 * backend lo declara asi a proposito —«el nombre de la persona vive en su
 * Usuario y no se duplica en el perfil»— y no publica ninguna proyeccion que
 * cruce ambas tablas.
 *
 * Consecuencia para la interfaz: una lista de recepcionistas solo puede
 * identificar a cada persona por un UUID. La pantalla lo declara en lugar de
 * inventar un nombre o dejar la columna en blanco.
 */
export interface RecepcionistaRespuesta {
  readonly id: string;
  readonly usuarioId: string;
  readonly creadoEn: FechaISO;
}

/** Cuerpo del alta de recepcionista. Mismo limite que `CrearPaciente`: la cuenta debe existir ya. */
export interface CrearRecepcionista {
  readonly usuarioId: string;
}

// ---------------------------------------------------------------------------
// Fichas clinicas y odontograma
// ---------------------------------------------------------------------------

export type EstadoPieza =
  | 'SANA'
  | 'CARIES'
  | 'OBTURADA'
  | 'AUSENTE'
  | 'CORONA'
  | 'ENDODONCIA'
  | 'EXTRACCION_INDICADA';

/**
 * Un acto clinico ya firmado.
 *
 * `diagnostico` y `notas` viajan **descifrados** en la respuesta, pero en la base
 * son columnas `BYTEA` cifradas con AES-256-GCM en la capa de aplicacion. Que
 * lleguen legibles aqui no los convierte en dato ordinario: son categoria
 * especial (salud). No se guardan en `localStorage`, no se registran en consola
 * y no salen de la pantalla que los pide.
 *
 * Llegan como `null` cuando el acto no los llevaba, no cuando estan ocultos: el
 * backend niega la ficha entera —con 404— a quien no debe verla.
 */
export interface FichaClinicaRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly citaId: string | null;
  readonly diagnostico: string | null;
  readonly notas: string | null;
  readonly creadoEn: FechaISO;
}

/**
 * El odontograma de UNA consulta, tal como lo devuelve el historial.
 *
 * Misma forma que `OdontogramaRespuesta` sin `pacienteId`, para pintarlo con el
 * mismo componente. Solo trae las piezas ANOTADAS EN ESA FICHA —la radiografia
 * de ese dia—, no el acumulado: una pieza ausente aqui no se miro en esa
 * consulta, que no es lo mismo que estar sana.
 */
export interface OdontogramaDeConsultaRespuesta {
  readonly piezasRegistradas: number;
  readonly piezasAusentes: number;
  readonly piezasQueRequierenTratamiento: number;
  /** Filas escritas, repeticiones incluidas. */
  readonly anotaciones: number;
  readonly piezas: readonly PiezaVigenteRespuesta[];
}

/** Una ficha de `GET /fichas-clinicas`: el acto y el odontograma de su consulta. */
export interface FichaDelHistorialRespuesta extends FichaClinicaRespuesta {
  readonly odontograma: OdontogramaDeConsultaRespuesta;
}

/** Una anotacion concreta sobre una pieza, tal y como se registro. */
export interface OdontogramaPiezaRespuesta {
  readonly id: string;
  readonly fichaClinicaId: string;
  readonly numeroPieza: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
  readonly registradoEn: FechaISO;
}

/**
 * El estado VIGENTE de una pieza en el odontograma consolidado.
 *
 * `cuadrante`, `ausente` y `requiereTratamiento` los calcula el backend para que
 * el cliente no replique ni la notacion FDI ni la clasificacion de estados —la
 * misma razon por la que una cita trae `transicionesPermitidas`.
 *
 * OJO CON `observacion`: puede ser `null` porque la anotacion no llevaba
 * ninguna, **o porque la firmo otro profesional y el backend la oculta**. La
 * respuesta no distingue los dos casos, asi que la interfaz no debe afirmar que
 * no hay observacion.
 */
export interface PiezaVigenteRespuesta {
  readonly numeroPieza: number;
  readonly cuadrante: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
  readonly registradoEn: FechaISO;
  readonly fichaClinicaId: string;
  readonly ausente: boolean;
  readonly requiereTratamiento: boolean;
}

/**
 * Odontograma consolidado de un paciente.
 *
 * NO SE PAGINA y no hace falta: como mucho trae 32 filas, una por pieza
 * permanente. Solo incluye las piezas **con alguna anotacion**; las demas no
 * aparecen, y la interfaz las pinta como "sin registro".
 *
 * Cruza doctores a proposito: una pieza extraida por un colega debe verse, o el
 * mapa tendria huecos falsos y eso es riesgo clinico, no privacidad.
 */
export interface OdontogramaRespuesta {
  readonly pacienteId: string;
  readonly piezasRegistradas: number;
  readonly piezasAusentes: number;
  readonly piezasQueRequierenTratamiento: number;
  readonly piezas: readonly PiezaVigenteRespuesta[];
}

/**
 * Cuerpo de `POST /fichas-clinicas`.
 *
 * `doctorId` NO ESTA: lo resuelve el backend desde el token. Si el cliente
 * pudiera enviarlo, se podria atribuir un diagnostico a un colega que nunca lo
 * emitio — y sobre una tabla que no admite correccion.
 *
 * Ambos textos son opcionales en el DTO, pero una ficha sin diagnostico ni notas
 * no documenta nada: esa regla la impone esta pantalla, no la API.
 */
export interface RegistrarFichaClinica {
  readonly pacienteId: string;
  readonly citaId?: string;
  readonly diagnostico?: string;
  readonly notas?: string;
}

/**
 * Cuerpo de `POST /fichas-clinicas/:id/piezas`.
 *
 * Cada anotacion es un EVENTO NUEVO en un ledger append-only, nunca una
 * sobrescritura del estado anterior. Los triggers de la base rechazan `UPDATE`
 * y `DELETE` con SQLSTATE 23001.
 */
export interface RegistrarEstadoPieza {
  readonly numeroPieza: number;
  readonly estado: EstadoPieza;
  readonly observacion?: string;
}

// ---------------------------------------------------------------------------
// Presupuestos
// ---------------------------------------------------------------------------

export type EstadoPresupuesto =
  | 'BORRADOR'
  | 'ENVIADO'
  | 'ACEPTADO'
  | 'RECHAZADO'
  | 'VENCIDO';

export interface PresupuestoItemRespuesta {
  readonly id: string;
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  readonly precioUnitario: ImporteDecimal;
  readonly subtotal: ImporteDecimal;
}

export interface PresupuestoRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  /**
   * Estado VIGENTE, que puede no ser el almacenado: si la vigencia expiro, aqui
   * llega VENCIDO aunque la columna siga diciendo ENVIADO.
   */
  readonly estado: EstadoPresupuesto;
  /** Estado tal y como esta en la base. Se expone porque son cosas distintas. */
  readonly estadoAlmacenado: EstadoPresupuesto;
  readonly vencido: boolean;
  readonly fechaVencimiento: FechaISO | null;
  readonly transicionesPermitidas: readonly EstadoPresupuesto[];
  readonly total: ImporteDecimal;
  readonly items: readonly PresupuestoItemRespuesta[];
  readonly creadoEn: FechaISO;
}

// ---------------------------------------------------------------------------
// Ledger financiero
// ---------------------------------------------------------------------------

export type TipoMovimientoFinanciero =
  | 'CARGO'
  | 'PAGO'
  | 'AJUSTE'
  | 'REEMBOLSO';

/**
 * Cuerpo de `POST /transacciones`.
 *
 * `tipoMovimiento` NO admite `AJUSTE`: ese va por `POST /transacciones/ajustes`
 * y esta reservado a SUPERADMIN. El backend usa `@IsIn` y no `@IsEnum`
 * precisamente para que intentarlo devuelva un mensaje explicito.
 *
 * `monto` VIAJA CON SIGNO y el signo no es libre: CARGO y REEMBOLSO exigen
 * positivo, PAGO exige negativo. Se construye siempre con `montoConSigno()`.
 *
 * NO HAY `metodoPago`. Verificado sobre `schema.prisma`: la tabla no tiene esa
 * columna y el DTO no acepta el campo, asi que enviarlo daria 400 por
 * `forbidNonWhitelisted`. La caja no puede distinguir efectivo de transferencia.
 */
export interface RegistrarMovimiento {
  readonly pacienteId: string;
  readonly citaId?: string;
  readonly tipoMovimiento: Exclude<TipoMovimientoFinanciero, 'AJUSTE'>;
  readonly monto: ImporteDecimal;
}

export interface TransaccionRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly citaId: string | null;
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  /**
   * Monto CON SIGNO: "500.00" o "-500.00".
   *
   * El signo es informacion, no adorno. El saldo es lo que el paciente debe, asi
   * que positivo aumenta la deuda y negativo la reduce. Quitar el guion para
   * "mostrarlo bonito" invierte el significado del asiento: use `importe`.
   */
  readonly monto: ImporteDecimal;
  /** La magnitud sin signo, ya calculada por el backend. */
  readonly importe: ImporteDecimal;
  readonly registradoPor: string;
  readonly registradoEn: FechaISO;
  readonly transaccionCorregidaId: string | null;
  readonly esCorrectivo: boolean;
}

// ---------------------------------------------------------------------------
// MODULO 6 — INTELIGENCIA OPERATIVA
//
// Lo que estos tipos tienen en comun, y conviene leerlo antes de usarlos: NADA
// de lo que devuelve el modelo es una decision. El triaje ORIENTA el
// agendamiento y la documentacion asistida PROPONE candidatos que el odontologo
// confirma. Los campos `esOrientativo` y `requiereConfirmacion` son literales
// `true` a proposito: el backend los emite siempre, y tenerlos en el tipo impide
// escribir una pantalla que olvide decirlo.
// ---------------------------------------------------------------------------

/** Los tres niveles del enum `urgencia_triaje` de PostgreSQL. */
export type UrgenciaTriaje = 'BAJA' | 'MEDIA' | 'ALTA';

/** Los ocho valores del enum `especialidad_sugerida`. */
export type EspecialidadSugerida =
  | 'ODONTOLOGIA_GENERAL'
  | 'ENDODONCIA'
  | 'PERIODONCIA'
  | 'ORTODONCIA'
  | 'CIRUGIA_ORAL'
  | 'ODONTOPEDIATRIA'
  | 'PROTESIS'
  | 'ESTETICA_DENTAL';

/**
 * Peticion de clasificacion.
 *
 * `descripcion` la transcribe recepcion de lo que cuenta el paciente. Minimo 10
 * caracteres y maximo 1000, impuestos por el DTO del backend: el minimo evita
 * gastar una llamada facturada en "duele", y el maximo acota el coste.
 *
 * `pacienteId` es OPCIONAL porque el triaje se hace muchas veces por telefono,
 * antes de saber si quien llama esta dado de alta. La sesion se guarda igual.
 */
export interface ClasificarTriaje {
  readonly descripcion: string;
  readonly pacienteId?: string;
}

/**
 * Una sesion de triaje ya clasificada.
 *
 * `urgencia` y `especialidadSugerida` llegan como `string` desde el backend
 * —asi los declara `TriajeRespuesta`— y aqui se estrechan a los enums reales.
 * Es seguro: el backend valida contra el mismo vocabulario con Zod antes de
 * persistir, y la columna es un enum de PostgreSQL que rechazaria otra cosa.
 *
 * `id` es lo que despues se envia como `triajeSesionId` al agendar, y es lo que
 * hace EVALUABLE al clasificador: la tasa de aceptacion sale de cruzar las
 * sesiones con las citas que las referencian.
 */
export interface TriajeRespuesta {
  readonly id: string;
  readonly pacienteId: string | null;
  readonly urgencia: UrgenciaTriaje;
  readonly especialidadSugerida: EspecialidadSugerida;
  /** Texto breve del modelo. NO es un diagnostico y no debe presentarse como tal. */
  readonly razonamientoOrientativo: string;
  /** Siempre `true`. La pantalla tiene que decirlo. */
  readonly esOrientativo: true;
  readonly creadoEn: FechaISO;
}

/** Dictado libre del odontologo. Entre 20 y 4000 caracteres. */
export interface ExtraerDocumentacion {
  readonly dictado: string;
}

/**
 * Respuesta de `POST /documentacion-clinica/transcribir`: solo el texto.
 *
 * Sin identificador ni procedencia: es un borrador que va al `<textarea>` del
 * dictado, el odontologo lo corrige y lo que viaja despues a `/extraer` es su
 * version, no esta.
 */
export interface TranscripcionRespuesta {
  readonly texto: string;
}

/** Un hallazgo que el modelo propone y el dominio ya valido contra la notacion FDI. */
export interface HallazgoPropuestoRespuesta {
  readonly numeroPieza: number;
  readonly cuadrante: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
}

/**
 * La propuesta del modelo.
 *
 * NO TIENE `id`, y ese hueco es intencional: no se guardo en ninguna parte y no
 * hay forma de volver a pedirla. Es un borrador que vive en memoria del
 * navegador hasta que el odontologo confirma.
 *
 * `piezasDescartadas` son numeros que el modelo propuso y `NumeroPieza` rechazo
 * por no existir en notacion FDI. Hay que MOSTRARLOS: si el dictado mencionaba
 * una pieza y no aparece, el odontologo debe saber que se perdio algo para
 * anadirlo a mano.
 */
export interface PropuestaDocumentacionRespuesta {
  readonly hallazgos: readonly HallazgoPropuestoRespuesta[];
  readonly notas: string;
  readonly piezasDescartadas: readonly number[];
  /** Siempre `true`. Nada se ha guardado todavia. */
  readonly requiereConfirmacion: true;
  readonly modelo: string;
  readonly versionPrompt: string;
  /** Recuentos de PII retirada del dictado, por categoria. Nunca los valores. */
  readonly redacciones: Readonly<Record<string, number>>;
}

/**
 * Lo que el odontologo confirma.
 *
 * `diagnostico` NO viene de la propuesta: el contrato de extraccion no tiene ese
 * campo, porque el modelo no diagnostica. Lo escribe la persona.
 */
export interface ConfirmarDocumentacion {
  readonly pacienteId: string;
  readonly citaId?: string;
  readonly diagnostico?: string;
  readonly notas?: string;
  readonly hallazgos: ReadonlyArray<{
    readonly numeroPieza: number;
    readonly estado: EstadoPieza;
    readonly observacion?: string;
  }>;
}

/**
 * La ficha sucesora ya escrita, con sus anotaciones.
 *
 * DEFINITIVA: `fichas_clinicas` y `odontograma_piezas` son append-only. No hay
 * edicion ni borrado posterior, ni por API ni por SQL.
 */
export interface DocumentacionConfirmadaRespuesta {
  readonly ficha: FichaClinicaRespuesta;
  readonly piezas: readonly OdontogramaPiezaRespuesta[];
}

// ---------------------------------------------------------------------------
// MODULO 6 — PREDICCION DE INASISTENCIA (funcion 3) Y FAQ (funcion 4)
// ---------------------------------------------------------------------------

/**
 * Nivel de riesgo de que el paciente no acuda.
 *
 * `DESCONOCIDO` NO ES UN NIVEL BAJO NI UN ERROR: significa que el paciente no
 * tiene desenlaces registrados —ninguna cita COMPLETADA ni NO_ASISTIO— y por
 * tanto no hay nada sobre lo que predecir. Existe porque sin el, el suavizado de
 * Laplace devolvia 0.5 para un historial vacio, que cae justo en el umbral de
 * ALTO: un paciente nuevo aparecia como alto riesgo. La pantalla debe tratarlo
 * como "sin datos", nunca como una advertencia.
 */
export type NivelRiesgo = 'DESCONOCIDO' | 'BAJO' | 'MEDIO' | 'ALTO';

/** Cuanta evidencia sostiene el score. Se deriva del numero de citas evaluadas. */
export type ConfianzaRiesgo = 'INSUFICIENTE' | 'BAJA' | 'MEDIA' | 'ALTA';

export interface FactorDeRiesgo {
  readonly codigo: string;
  readonly descripcion: string;
  readonly contribucion: number;
}

/**
 * Prediccion de inasistencia.
 *
 * SIN LLM: es calculo estadistico sobre el historial de citas, con suavizado de
 * Laplace. No cuesta dinero por llamada y no puede devolver 503 por falta de
 * proveedor — a diferencia del resto del Modulo 6.
 *
 * El backend devuelve el objeto de dominio TAL CUAL, sin mapeador de respuesta.
 * Es la unica ruta del sistema que lo hace.
 */
export interface RiesgoInasistenciaRespuesta {
  /** Probabilidad estimada, 0 a 1. Se muestra como porcentaje, nunca como decimal. */
  readonly score: number;
  readonly nivel: NivelRiesgo;
  readonly confianza: ConfianzaRiesgo;
  /** Citas con desenlace. Solo cuentan COMPLETADA y NO_ASISTIO. */
  readonly citasEvaluadas: number;
  readonly factores: readonly FactorDeRiesgo[];
}

/** Consulta a la FAQ. `doctorId` solo puede omitirlo un ODONTOLOGO. */
export interface ConsultarFaq {
  readonly pregunta: string;
  readonly doctorId?: string;
}

/**
 * Respuesta de la FAQ de tratamientos.
 *
 * `respuesta` viene GARANTIZADA SIN CIFRAS: el contrato del backend rechaza
 * cualquier digito en ese texto. Los importes y duraciones estan en
 * `tratamientos`, y salen de la base de datos sin pasar por el modelo. La
 * pantalla debe mostrar ambas cosas juntas: el texto solo no responde nada.
 */
export interface FaqRespuesta {
  readonly hayRespuesta: boolean;
  readonly respuesta: string;
  readonly tratamientos: readonly TipoTratamientoRespuesta[];
  readonly doctorId: string;
  readonly esInformativo: true;
  readonly modelo: string;
  readonly versionPrompt: string;
  readonly tratamientosEnContexto: number;
  readonly redacciones: Readonly<Record<string, number>>;
}

// ---------------------------------------------------------------------------
// CREACION DE PRESUPUESTOS
// ---------------------------------------------------------------------------

/**
 * Una linea del presupuesto a emitir.
 *
 * `precioUnitario` VIAJA COMO CADENA, no como numero, y el backend lo exige con
 * un regex: `^(0|[1-9]\d*)(\.\d{1,2})?$`. Un `number` en JSON es un flotante
 * IEEE 754 y "150.10" no se representa exacto; el dominio trabaja en centavos
 * enteros justamente para evitarlo.
 *
 * Se envia aunque el catalogo ya tenga un precio base, y no es redundante: la
 * linea CONGELA su propio precio. Si manana sube la tarifa, las ofertas ya
 * emitidas siguen diciendo lo que se ofrecio aquel dia.
 */
export interface ItemPresupuesto {
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  readonly precioUnitario: string;
}

/**
 * Presupuesto nuevo.
 *
 * NO LLEVA `doctorId` NI `fechaVencimiento`. El doctor se resuelve de los
 * tratamientos —todos deben ser del mismo catalogo— y el vencimiento lo calcula
 * el backend desde su reloj. Enviar una fecha permitiria emitir una oferta ya
 * vencida o eterna.
 *
 * Tampoco lleva `estado`: nace en BORRADOR o ENVIADO segun decida el dominio, y
 * VENCIDO nunca se almacena porque se deriva del reloj al leer.
 */
export interface CrearPresupuesto {
  readonly pacienteId: string;
  readonly items: readonly ItemPresupuesto[];
}

// ---------------------------------------------------------------------------
// HORARIOS LABORALES, EXCEPCIONES Y DISPONIBILIDAD (RF-18, RF-06)
// ---------------------------------------------------------------------------

/** `HH:MM` en la zona del consultorio, siempre alineado a :00 o :30 (RN-01). */
export type HoraLocal = string;

/** `YYYY-MM-DD` natural del consultorio, sin hora ni zona. */
export type FechaNatural = string;

export type DiaSemana =
  | 'LUNES'
  | 'MARTES'
  | 'MIERCOLES'
  | 'JUEVES'
  | 'VIERNES'
  | 'SABADO'
  | 'DOMINGO';

export interface BandaRespuesta {
  readonly horaInicio: HoraLocal;
  readonly horaFin: HoraLocal;
}

export interface DiaDeJornadaRespuesta {
  readonly dia: DiaSemana;
  readonly bandas: readonly BandaRespuesta[];
}

/**
 * Jornada semanal de un profesional (`GET /horarios/:doctorId`).
 *
 * `minutosSemanales` lo calcula el backend. No se recalcula en el cliente aunque
 * sea una suma trivial: dos implementaciones de la misma cuenta acaban
 * discrepando, y la que manda es la del dominio.
 */
export interface JornadaRespuesta {
  readonly doctorId: string;
  readonly dias: readonly DiaDeJornadaRespuesta[];
  readonly minutosSemanales: number;
}

/**
 * Cuerpo de `PUT /horarios/:doctorId`.
 *
 * REEMPLAZO COMPLETO, no parcial: se envia la semana entera. La invariante de no
 * solapamiento es del conjunto, asi que no hay forma de anadir una banda sin
 * declarar las demas.
 */
export interface DefinirJornada {
  readonly bandas: readonly {
    readonly dia: DiaSemana;
    readonly horaInicio: HoraLocal;
    readonly horaFin: HoraLocal;
  }[];
}

export interface ExcepcionHorarioRespuesta {
  readonly id: string;
  readonly doctorId: string;
  readonly fecha: FechaNatural;
  /** `false` cierra, `true` abre de forma extraordinaria. */
  readonly disponible: boolean;
  readonly horaInicio: HoraLocal | null;
  readonly horaFin: HoraLocal | null;
  readonly motivo: string | null;
  /**
   * Lo calcula el backend desde la ausencia de tramo.
   *
   * Viene aunque sea derivable de `horaInicio === null`: el dominio ya lo decide
   * con `esDeDiaCompleto()`, y que el cliente lo reinfiera seria una segunda
   * implementacion de la misma regla.
   */
  readonly diaCompleto: boolean;
  readonly creadoEn: FechaISO;
}

/**
 * Cuerpo de `POST /excepciones-horario`.
 *
 * El tramo es opcional SOLO para los cierres: un cierre sin tramo cierra el dia
 * completo, pero una apertura sin tramo abriria de 00:00 a 24:00, que no es lo
 * que nadie quiere expresar. El backend lo impone con un CHECK.
 */
export interface RegistrarExcepcion {
  readonly doctorId: string;
  readonly fecha: FechaNatural;
  readonly disponible: boolean;
  readonly horaInicio?: HoraLocal;
  readonly horaFin?: HoraLocal;
  readonly motivo?: string;
}

/** Por que un dia no tiene huecos. `null` cuando si los tiene. */
export type MotivoSinHuecos =
  | 'FUERA_DE_JORNADA'
  | 'CERRADO_POR_EXCEPCION'
  | 'AGENDA_COMPLETA'
  | 'ANTICIPACION_INSUFICIENTE'
  | 'DURACION_NO_CABE';

export interface HuecoRespuesta {
  readonly inicio: HoraLocal;
  readonly fin: HoraLocal;
  /** Instante real del inicio. Es lo que viajara en la reserva (fase 4). */
  readonly inicioUtc: FechaISO;
  readonly finUtc: FechaISO;
}

export interface DiaDeDisponibilidadRespuesta {
  readonly fecha: FechaNatural;
  readonly huecos: readonly HuecoRespuesta[];
  readonly motivoSinHuecos: MotivoSinHuecos | null;
}

/**
 * Rejilla de huecos ofertables (`GET /disponibilidad`).
 *
 * `duracionEfectivaMinutos` es lo que de verdad ocupa cada hueco tras redondear a
 * bloques de 30 (RN-01): se pide 45 y ocupa 60. Viaja en la respuesta para que el
 * cliente no tenga que replicar el redondeo, que es regla de negocio.
 *
 * Los dias SIN huecos tambien vienen, con su motivo: un calendario tiene que
 * pintar el dia cerrado igual que el abierto.
 */
export interface DisponibilidadRespuesta {
  readonly doctorId: string;
  readonly duracionEfectivaMinutos: number;
  readonly zona: string;
  readonly dias: readonly DiaDeDisponibilidadRespuesta[];
}

// ---------------------------------------------------------------------------
// Contenido del portal (mini-CMS)
// ---------------------------------------------------------------------------

/**
 * Servicio que la clinica publica en su portal informativo.
 *
 * LO LEE TAMBIEN QUIEN NO TIENE SESION: `GET /servicios-portal` es el unico
 * endpoint publico del sistema que no pertenece a autenticacion. Por eso la
 * superficie es deliberadamente estrecha —no salen `creadoEn` ni
 * `actualizadoEn`— y por eso no hay en ella ningun identificador de doctor,
 * paciente ni tratamiento: la tabla que la respalda no tiene una sola clave
 * foranea.
 */
export interface ServicioPortalRespuesta {
  readonly id: string;
  readonly titulo: string;
  /** Lo que se lee en la tarjeta. Maximo 280 caracteres. */
  readonly descripcionCorta: string;
  /** Lo que se lee en la ventana modal. Maximo 4000 caracteres. */
  readonly descripcionLarga: string;
  /**
   * Ruta RELATIVA servida por el backend, p. ej. `/uploads/servicios/<uuid>.webp`.
   * `null` si el servicio todavia no tiene foto.
   *
   * Relativa y no absoluta a proposito: el backend se alcanza por distintos
   * origenes —localhost en desarrollo, un dominio en produccion— y una URL
   * absoluta funcionaria hoy y rompería el portal el dia del despliegue. El
   * proxy 1:1 de `next.config.ts` hace que esta ruta resuelva desde el navegador
   * sin configuracion extra.
   */
  readonly imagenUrl: string | null;
  /** Posicion en la rejilla. No es unico: el desempate lo hace el titulo. */
  readonly orden: number;
  /**
   * `false` es un borrador. En la vitrina publica SIEMPRE es `true` —el backend
   * no devuelve otra cosa—; solo el panel de recepcion ve los despublicados.
   */
  readonly activo: boolean;
}

/**
 * Cuerpo del alta y de la edicion de un servicio.
 *
 * `imagenUrl` NO ESTA, y es la omision importante: la ruta la decide el servidor
 * al recibir el archivo. Si el cliente pudiera enviarla, podria apuntar una
 * tarjeta del portal publico a un dominio ajeno. El backend lo rechaza con 400
 * (`forbidNonWhitelisted`) y su columna lo rechaza con un CHECK.
 */
export interface GuardarServicioPortal {
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  readonly orden?: number;
  readonly activo?: boolean;
}

/** Cambios parciales. `undefined` significa «no tocar este campo». */
export type CambiosServicioPortal = Partial<GuardarServicioPortal>;

// ---------------------------------------------------------------------------
// REPROGRAMACIONES (Fase 5 — RN-12, RN-13, RF-11, RF-12)
// ---------------------------------------------------------------------------

/** Los tres valores del enum `estado_solicitud` de PostgreSQL. */
export type EstadoSolicitudReprogramacion =
  | 'PENDIENTE'
  | 'APROBADA'
  | 'RECHAZADA';

/**
 * Lo que devuelve `POST /citas/:id/reprogramaciones` al paciente.
 *
 * NO TRAE `solicitadoPor` NI `observacion` NI `resueltoPor`, y el backend lo
 * razona: el unico que lee esta respuesta es quien acaba de crear la solicitud,
 * asi que su propio identificador no le aporta nada, y los tres campos de
 * resolucion son NULL por construccion mientras el tramite siga PENDIENTE
 * (`chk_resolucion_coherente`). Exponer nulos fijos invita a programar contra
 * ellos.
 *
 * `citaNuevaId` SI VIAJA aunque hoy sea siempre `null` en esta respuesta: es el
 * dato que el portal mirara el dia que pueda consultar sus tramites.
 */
export interface SolicitudReprogramacionRespuesta {
  readonly id: string;
  readonly citaId: string;
  readonly motivo: string;
  readonly estado: EstadoSolicitudReprogramacion;
  readonly citaNuevaId: string | null;
  readonly creadoEn: FechaISO;
}

/**
 * Una solicitud propia vista en el portal (`GET /reprogramaciones/mias`): la de
 * siempre mas su desenlace, para que el paciente sepa si el cambio se hizo y,
 * si no, por que.
 */
export interface MiSolicitudReprogramacion extends SolicitudReprogramacionRespuesta {
  /** La explicacion de recepcion; obligatoria al rechazar. */
  readonly observacion: string | null;
  readonly resueltoEn: FechaISO | null;
}

/**
 * Una fila de la bandeja de recepcion (`GET /reprogramaciones`).
 *
 * TRAE MAS QUE LA RESPUESTA DEL PACIENTE, y la diferencia es de audiencia: al
 * titular se le devuelve su propio tramite, que ya conoce; a recepcion hay que
 * decirle de quien es, a que hora era y cuantas veces se movio ya, porque es lo
 * que necesita para llamar al odontologo con la informacion completa.
 *
 * NO HAY `duracionMinutos`, al contrario que en `CitaRespuesta`, y eso obliga a
 * la pantalla a deducir la duracion de `citaFin − citaInicio` para poder pedir
 * huecos donde quepa. Es correcto —el rango es exactamente la franja— pero es la
 * unica resta de fechas que el cliente hace sobre un intervalo semiabierto, y
 * esta declarada en `duracionDeLaSolicitud`.
 */
export interface SolicitudPendienteRespuesta {
  readonly id: string;
  readonly citaId: string;
  readonly motivo: string;
  readonly solicitadaEn: FechaISO;
  readonly nombrePaciente: string;
  readonly doctorId: string;
  readonly citaInicio: FechaISO;
  readonly citaFin: FechaISO;
  readonly citaEstado: EstadoCita;
  /** RN-13: cuantas veces se movio ya. El tope lo decide el backend. */
  readonly vecesReprogramada: number;
  /**
   * Derivado por el servidor a partir de su propio tope.
   *
   * LA PANTALLA USA ESTE CAMPO Y NO UN `< 2` PROPIO. Si replicara el limite,
   * el dia que RN-13 cambiara la bandeja seguiria avisando con el numero viejo
   * mientras el backend aplicaria el nuevo.
   */
  readonly admiteOtraReprogramacion: boolean;
}

/**
 * Cuerpo de `PATCH /reprogramaciones/:id/resolucion`.
 *
 * `fechaHoraFin` NO EXISTE, y no es un olvido: la duracion sale de la cita
 * original. Aceptar un fin distinto permitiria convertir una limpieza de 30 min
 * en una de 3 h al reprogramarla, sin pasar por el catalogo ni por el precio.
 * Reprogramar es mover, no renegociar; el backend lo rechaza con 400.
 */
export interface ResolverReprogramacion {
  readonly decision: 'APROBADA' | 'RECHAZADA';
  /** Solo al aprobar. Inicio de la franja ya acordada con el odontologo. */
  readonly fechaHoraInicio?: FechaISO;
  /** Obligatoria al rechazar; opcional al aprobar. */
  readonly observacion?: string;
}

/**
 * Lo que recepcion recibe al resolver.
 *
 * `citaNuevaId` ES EL DATO QUE IMPORTA de una aprobacion: identifica la cita que
 * acaba de existir, y es lo que permite llevar a recepcion a la agenda de ese dia
 * para comprobar como quedo. En un rechazo es `null`.
 */
export interface ResolucionRespuesta {
  readonly solicitud: SolicitudReprogramacionRespuesta;
  readonly citaNuevaId: string | null;
}
