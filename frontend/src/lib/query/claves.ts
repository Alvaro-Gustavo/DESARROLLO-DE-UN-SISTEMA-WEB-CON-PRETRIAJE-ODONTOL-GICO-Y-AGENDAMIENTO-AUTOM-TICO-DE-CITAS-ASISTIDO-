import type { QueryKey } from '@tanstack/react-query';

/**
 * Claves de cache de TanStack Query, en un solo sitio.
 *
 * No es orden por gusto. Una clave escrita a mano en el `useQuery` y otra en el
 * `setQueryData` de la mutacion compilan igual de bien y fallan en silencio: la
 * actualizacion optimista escribe en una entrada de cache que nadie lee, la
 * pantalla no se mueve, y el sintoma es "a veces no se actualiza". Declararlas
 * aqui hace que ambos lados no puedan discrepar.
 */
export const claves = {
  /** Perfil de doctor del usuario autenticado (`GET /doctores/mi-perfil`). */
  miPerfilDoctor: ['doctor', 'mi-perfil'] as const satisfies QueryKey,

  /**
   * Catalogo completo de UN doctor.
   *
   * Lleva el `doctorId` dentro a proposito: si dos sesiones distintas
   * compartieran clave, el catalogo de un odontologo se pintaria con el del
   * otro al cambiar de usuario sin recargar.
   */
  catalogoDeDoctor: (doctorId: string) =>
    ['tipos-tratamiento', 'doctor', doctorId] as const satisfies QueryKey,

  /**
   * Catalogo ofertable de un doctor, para el selector de agendamiento.
   *
   * CLAVE DISTINTA a `catalogoDeDoctor` aunque el recurso sea el mismo, porque
   * el contenido no lo es: aquella trae el catalogo completo —incluido lo
   * retirado, que el odontologo necesita para reactivarlo— y esta solo lo
   * ofertable. Compartir clave haria que administrar el catalogo cambiara lo que
   * recepcion puede agendar, o al reves.
   */
  catalogoOfertable: (doctorId: string) =>
    ['tipos-tratamiento', 'ofertable', doctorId] as const satisfies QueryKey,

  /** Agenda de un dia completo, con todos los doctores. */
  agendaDelDia: (claveDelDia: string) =>
    ['citas', 'dia', claveDelDia] as const satisfies QueryKey,

  doctores: ['doctores'] as const satisfies QueryKey,

  busquedaDePacientes: (texto: string) =>
    ['pacientes', 'busqueda', texto] as const satisfies QueryKey,

  /**
   * Una pagina del padron (`GET /pacientes?texto=&pagina=`).
   *
   * CLAVE DISTINTA de `busquedaDePacientes` aunque el endpoint sea el mismo, y
   * no es redundancia: aquella trae 10 filas para elegir una en el selector de
   * agendamiento y esta trae la pagina completa del padron. Compartir clave
   * haria que abrir el padron dejara al selector con veinte resultados, o que
   * teclear en el selector recortara la tabla a diez.
   *
   * El texto y la pagina van DENTRO: sin la pagina, avanzar a la 2
   * sobrescribiria la 1 en cache y volver atras dispararia otra peticion por
   * algo ya traido.
   */
  padron: (texto: string, pagina: number) =>
    ['pacientes', 'padron', texto, pagina] as const satisfies QueryKey,

  paciente: (id: string) => ['pacientes', id] as const satisfies QueryKey,

  /** Una pagina del directorio de recepcion (`GET /recepcionistas`). */
  recepcionistas: (pagina: number) =>
    ['recepcionistas', pagina] as const satisfies QueryKey,

  presupuestos: (pacienteId: string | undefined) =>
    ['presupuestos', pacienteId ?? 'todos'] as const satisfies QueryKey,

  /** Extracto del ledger de un paciente. */
  extracto: (pacienteId: string) =>
    ['transacciones', 'paciente', pacienteId] as const satisfies QueryKey,

  /**
   * Una pagina de la tabla de cuentas (`GET /usuarios`), con sus filtros.
   *
   * Todos los filtros van DENTRO: sin ellos, filtrar por rol sobrescribiria en
   * cache la vista sin filtro y volver a ella pintaria la lista equivocada.
   */
  usuarios: (filtro: {
    texto: string;
    rol: string;
    activo: string;
    pagina: number;
  }) =>
    [
      'usuarios',
      'tabla',
      filtro.texto,
      filtro.rol,
      filtro.activo,
      filtro.pagina,
    ] as const satisfies QueryKey,

  /**
   * Cuentas de un rol todavia sin perfil: el selector del alta de paciente y de
   * recepcionista. Mismo prefijo `usuarios` para que un alta de cuenta lo
   * invalide junto con la tabla.
   */
  cuentasSinPerfil: (rol: string) =>
    ['usuarios', 'sin-perfil', rol] as const satisfies QueryKey,

  /** Identidad del usuario autenticado (`GET /perfil`). */
  perfilActual: ['perfil'] as const satisfies QueryKey,

  /**
   * Historial clinico de un paciente, por pagina.
   *
   * La pagina va DENTRO de la clave: sin ella, pasar a la pagina 2
   * sobrescribiria en cache la 1, y volver atras dispararia otra peticion por
   * algo que ya se habia traido.
   */
  historialClinico: (pacienteId: string, pagina: number) =>
    ['fichas-clinicas', pacienteId, pagina] as const satisfies QueryKey,

  /** Odontograma consolidado de un paciente. */
  odontograma: (pacienteId: string) =>
    ['odontogramas', pacienteId] as const satisfies QueryKey,

  /**
   * Una sesion de triaje ya clasificada (`GET /triaje/:id`).
   *
   * NO HAY CLAVE PARA "CLASIFICAR", y la ausencia es deliberada: clasificar es
   * una mutacion —crea una fila en `triaje_sesiones`, que es append-only— y no
   * un dato de servidor que se pueda revalidar. Cachearla invitaria a
   * reintentarla, y cada reintento seria una llamada facturada y una fila mas
   * que no se puede borrar.
   *
   * La documentacion asistida no aparece aqui por lo mismo, y con mas razon: su
   * propuesta no se persiste en ninguna parte, asi que no hay nada que cachear
   * ni que volver a pedir.
   */
  sesionDeTriaje: (id: string) =>
    ['triaje', id] as const satisfies QueryKey,

  /**
   * Riesgo de inasistencia de un paciente (`GET /citas/riesgo-inasistencia/:id`).
   *
   * ESTA SI ES UNA CONSULTA, a diferencia del resto del Modulo 6, y la
   * diferencia tiene una causa concreta: es la unica funcion que **no usa modelo
   * de lenguaje**. Es calculo estadistico sobre el historial, asi que
   * revalidarla no cuesta dinero ni escribe nada. Cachearla es correcto; en las
   * otras tres seria una factura.
   */
  riesgoInasistencia: (pacienteId: string) =>
    ['citas', 'riesgo', pacienteId] as const satisfies QueryKey,

  /**
   * Jornada semanal de un profesional (`GET /horarios/:doctorId`).
   *
   * El `doctorId` va dentro por la misma razon que en el catalogo: dos sesiones
   * distintas pintarian la jornada del otro al cambiar de usuario sin recargar.
   */
  jornadaDeDoctor: (doctorId: string) =>
    ['horarios', 'doctor', doctorId] as const satisfies QueryKey,

  /**
   * Excepciones de calendario de un profesional en una VENTANA concreta.
   *
   * Las dos fechas van dentro de la clave, y es obligatorio: el endpoint no
   * acepta listados sin acotar, asi que dos ventanas distintas son dos recursos
   * distintos. Sin ellas, mover el calendario un mes sobrescribiria en cache el
   * mes anterior y volver atras pediria de nuevo algo ya traido.
   */
  excepcionesDeDoctor: (doctorId: string, desde: string, hasta: string) =>
    ['excepciones-horario', doctorId, desde, hasta] as const satisfies QueryKey,

  /**
   * Rejilla de huecos ofertables (`GET /disponibilidad`).
   *
   * Lleva la duracion dentro porque la respuesta depende de ella: con 30 min
   * salen todos los inicios y con 90 solo los que caben. Compartir clave haria
   * que elegir un tratamiento largo mostrara los huecos de uno corto — y el
   * paciente elegiria una hora que el backend rechazaria despues.
   *
   * SE INVALIDA al crear o retirar una excepcion: un cierre nuevo cambia los
   * huecos del dia, y una rejilla cacheada seguiria ofertando lo que acaba de
   * cerrarse.
   */
  disponibilidad: (
    doctorId: string,
    desde: string,
    hasta: string,
    duracionMinutos: number,
  ) =>
    [
      'disponibilidad',
      doctorId,
      desde,
      hasta,
      duracionMinutos,
    ] as const satisfies QueryKey,

  /**
   * Claves del autoservicio del paciente (cierre de la fase 4).
   *
   * SEPARADAS DE LAS DEL PERSONAL aunque consulten los mismos endpoints, y no por
   * orden: la respuesta NO es la misma. Al paciente se le impone `activo = true`
   * en el catalogo, asi que compartir clave con la pantalla del odontologo —que
   * ve tambien lo retirado— haria que una de las dos mostrara la cache de la otra.
   * Dos superficies distintas necesitan dos entradas distintas.
   */
  autoservicio: {
    /** Profesionales entre los que el paciente elige (`GET /doctores`). */
    profesionales: () =>
      ['autoservicio', 'profesionales'] as const satisfies QueryKey,

    /** Catalogo OFERTABLE de un profesional. */
    tratamientos: (doctorId: string) =>
      ['autoservicio', 'tratamientos', doctorId] as const satisfies QueryKey,

    /**
     * Huecos de un dia para un tratamiento concreto.
     *
     * La duracion va dentro porque la respuesta depende de ella, igual que en la
     * clave del personal: con 30 min salen todos los inicios y con 90 solo los
     * que caben.
     */
    huecos: (doctorId: string, fecha: string, duracionMinutos: number) =>
      [
        'autoservicio',
        'huecos',
        doctorId,
        fecha,
        duracionMinutos,
      ] as const satisfies QueryKey,

    /** Las citas del propio titular, que la reserva invalida. */
    misCitas: () => ['autoservicio', 'mis-citas'] as const satisfies QueryKey,
  },

  /**
   * Contenido del portal (mini-CMS).
   *
   * DOS CLAVES PARA DOS RESPUESTAS DISTINTAS, no por orden: la vitrina publica
   * devuelve solo lo activo y el panel devuelve tambien los borradores.
   * Compartir clave haria que la portada mostrara la cache del panel —con los
   * servicios despublicados dentro— en cuanto recepcion hubiera entrado a
   * editar en la misma sesion del navegador.
   *
   * LAS MUTACIONES DEL PANEL INVALIDAN LAS DOS, porque publicar o editar cambia
   * lo que ve el visitante.
   */
  /**
   * Todas las citas en un estado concreto, sin acotar por dia.
   *
   * CLAVE DISTINTA DE `agendaDelDia` aunque el endpoint sea el mismo, y no es
   * redundancia: aquella trae un dia completo de todos los estados y esta trae un
   * estado de todos los dias. Compartir clave haria que abrir el panel dejara la
   * agenda del dia pintada solo con las reservas, o al reves.
   *
   * SIN LIMITES DE FECHA A PROPOSITO. El panel de recepcion cuenta las reservas
   * pendientes de pago, y esas no son «las de hoy»: una reserva de la semana que
   * viene tambien tiene su reloj corriendo (RN-05) y tambien hay que cobrarla
   * antes de que expire. Acotarla al dia ocultaria justo las que mas margen
   * quedan de salvar.
   */
  citasPorEstado: (estado: string) =>
    ['citas', 'estado', estado] as const satisfies QueryKey,

  /**
   * Bandeja de reprogramaciones pendientes (`GET /reprogramaciones`).
   *
   * LA PAGINA VA DENTRO, igual que en el padron y en el historial clinico: sin
   * ella, avanzar a la 2 sobrescribiria la 1 en cache y volver atras dispararia
   * otra peticion por algo ya traido.
   *
   * NO HAY CLAVE PARA «UNA SOLICITUD», y la ausencia es del contrato, no una
   * decision de cache: el backend no publica `GET /reprogramaciones/:id`. La
   * pantalla de resolucion trabaja sobre la fila que la bandeja ya trajo.
   *
   * TAMPOCO HAY CLAVE PARA LAS SOLICITUDES DEL PACIENTE. No existe un `GET` que
   * un PACIENTE pueda llamar: el portal sabe lo que acaba de enviar en esta
   * sesion y nada mas. Esta anotado donde se nota, en `solicitar-reprogramacion`.
   */
  reprogramacionesPendientes: (pagina: number) =>
    ['reprogramaciones', 'pendientes', pagina] as const satisfies QueryKey,

  /** Prefijo para invalidar la bandeja entera tras resolver una solicitud. */
  reprogramaciones: () => ['reprogramaciones'] as const satisfies QueryKey,

  /** Las del paciente en su portal (`GET /reprogramaciones/mias`). */
  misReprogramaciones: () =>
    ['reprogramaciones', 'mias'] as const satisfies QueryKey,

  /**
   * Directorio publico «Nuestro equipo». Clave propia y no bajo `portal`: se
   * invalida cuando un doctor guarda su perfil, no cuando recepcion edita la
   * vitrina.
   */
  equipo: () => ['equipo', 'publico'] as const satisfies QueryKey,

  /** Estado de cuenta calculado por el backend (solo recepcion). */
  estadoDeCuenta: (pacienteId: string) =>
    ['estado-de-cuenta', pacienteId] as const satisfies QueryKey,

  /** QR de cobro vigente (`GET /configuracion/qr`): portal y panel de recepcion. */
  qrDeCobro: () => ['configuracion', 'qr'] as const satisfies QueryKey,

  portal: {
    vitrina: () => ['portal', 'vitrina'] as const satisfies QueryKey,
    panel: () => ['portal', 'panel'] as const satisfies QueryKey,
    /** Prefijo para invalidar ambas de una vez tras una escritura. */
    todo: () => ['portal'] as const satisfies QueryKey,
  },
} as const;
