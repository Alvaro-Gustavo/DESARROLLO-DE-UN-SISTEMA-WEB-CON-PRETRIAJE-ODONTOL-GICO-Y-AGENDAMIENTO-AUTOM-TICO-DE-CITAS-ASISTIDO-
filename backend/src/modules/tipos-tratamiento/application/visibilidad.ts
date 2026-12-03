import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien puede leer y quien puede gestionar el catalogo, y por que.
 *
 * NO REUTILIZA `esPersonal()` del nucleo compartido, siguiendo la regla que dejo
 * fijada el bug del modulo de Doctores: cada modulo justifica su propio conjunto
 * en vez de heredar el de otro. Que el conjunto resultante COINCIDA con el de
 * `esPersonal()` no invalida la regla; lo que la regla exige es razonarlo, no
 * que salga distinto.
 */

/**
 * LECTURA — todo el personal, y aqui el conjunto amplio es claramente el correcto.
 *
 *   - RECEPCIONISTA es quien mas lo necesita, y sin acotar por doctor: agenda
 *     citas con los tres odontologos y necesita saber que ofrece cada uno,
 *     cuanto dura y cuanto cuesta para reservar la franja y cobrar.
 *   - ODONTOLOGO consulta el suyo para mantenerlo y el ajeno para derivar un
 *     paciente a un colega con conocimiento de causa.
 *   - SUPERADMIN administra.
 *
 * UN TRATAMIENTO DEL CATALOGO NO ES UN DATO CLINICO. Dice "ofrezco endodoncias a
 * 750 Bs y tardo 90 minutos"; no dice que se le hizo a nadie. Por eso el criterio
 * puede ser mas laxo que el de Fichas Clinicas —donde RECEPCIONISTA queda
 * fuera— sin contradecirlo en absoluto.
 */
export const ROLES_CON_ACCESO_AL_CATALOGO: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
  RolUsuario.ODONTOLOGO,
  /*
    PACIENTE, desde el cierre de la fase 4 — y esto es exactamente lo que la nota
    de alcance del final de este archivo prescribia: «cuando se abra el
    autoservicio, este endpoint, filtrado a activo = true, deberia ser el primero
    en abrirse».

    No ve lo mismo que el personal: `ListarTiposTratamientoUseCase` le IMPONE
    `activo = true`. Ver alli el razonamiento.
  */
  RolUsuario.PACIENTE,
];

/**
 * ¿Ve este solicitante TODO el catalogo, o solo lo ofertable?
 *
 * El personal ve tambien lo retirado: un odontologo necesita encontrar un
 * tratamiento que dio de baja para reactivarlo, y sin eso acabaria creando un
 * duplicado con el nombre ligeramente cambiado. El paciente no: para el, un
 * tratamiento retirado no existe.
 */
export const veSoloLoOfertable = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.PACIENTE;

export const puedeLeerCatalogo = (solicitante: Solicitante): boolean =>
  ROLES_CON_ACCESO_AL_CATALOGO.includes(solicitante.rol);

/**
 * CONSULTA ASISTIDA POR LLM — solo personal, y NO sigue al catalogo.
 *
 * ESTE PREDICADO EXISTE POR UN FALLO QUE ESTE ARCHIVO CAUSO. `ResponderFaqTratamientosUseCase`
 * reutilizaba `puedeLeerCatalogo`, de modo que al añadir PACIENTE alli —para el
 * autoservicio de la fase 4— el rol quedo autorizado tambien en la FAQ con LLM.
 * El endpoint no llego a quedar expuesto, porque su `@Roles` sigue siendo de
 * personal y el guard cierra primero; lo que se rompio fue la SEGUNDA capa de
 * ASVS V4.1.3, que es la que debe sostener la regla si mañana alguien reetiqueta
 * el controlador. Lo detectaron las pruebas unitarias del caso de uso.
 *
 * Es exactamente el error contra el que avisa la cabecera de este archivo —«cada
 * modulo justifica su propio conjunto en vez de heredar el de otro»— cometido
 * dentro del propio modulo: dos operaciones distintas compartiendo predicado
 * porque hoy coincidian.
 *
 * Y NO DEBEN COINCIDIR, por dos razones que el catalogo no tiene:
 *
 *   1. CADA LLAMADA CUESTA DINERO. La FAQ invoca un modelo de lenguaje; `GET
 *      /tipos-tratamiento` lee una tabla. Abrirla al publico es abrir una factura
 *      a un rol que no gestiona la clinica, con un limite de 10/min por usuario
 *      como unica contencion.
 *   2. ES UNA SUPERFICIE DE INYECCION DE PROMPT. La pregunta del usuario entra en
 *      el contexto del modelo. Que entre desde una cuenta de personal —trazable e
 *      interna— no es lo mismo que desde cualquier cuenta de paciente.
 *
 * El paciente no pierde la informacion: `GET /tipos-tratamiento` le da el catalogo
 * con precios y duraciones. Lo que no tiene es el atajo conversacional, que es una
 * comodidad del mostrador.
 */
export const puedeConsultarFaq = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.SUPERADMIN ||
  solicitante.rol === RolUsuario.RECEPCIONISTA ||
  solicitante.rol === RolUsuario.ODONTOLOGO;

/**
 * ESCRITURA — solo ODONTOLOGO, y solo sobre lo suyo.
 *
 * SUPERADMIN QUEDA FUERA, igual que en la emision de presupuestos y en la firma
 * de fichas clinicas. Publicar un tratamiento es decidir que se ofrece, cuanto
 * dura y cuanto cuesta: un juicio clinico y comercial a la vez, que despues
 * determina la franja de agenda que ocupa una cita y el importe que se le
 * presupuesta a un paciente. Un administrador que pudiera hacerlo generaria
 * oferta sin responsable profesional detras.
 *
 * Que el rol sea el correcto no basta: el caso de uso comprueba ademas que el
 * tratamiento sea del catalogo de ESE doctor. `puedeGestionarCatalogo` responde
 * "¿este rol gestiona catalogos?"; `TipoTratamiento.esDelDoctor` responde
 * "¿gestiona ESTE?". Son dos preguntas distintas y hacen falta las dos
 * (ASVS V4.1.3).
 */
export const puedeGestionarCatalogo = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.ODONTOLOGO;

/*
 * NOTA DE ALCANCE — RESUELTA en el cierre de la fase 4 (2026-10-05).
 *
 * Esta nota decia que el paciente no consultaba el catalogo, que era la
 * limitacion «MENOS justificable» del sistema, y que al abrirse el autoservicio
 * este endpoint «deberia ser el primero en abrirse, filtrado a activo = true».
 *
 * Es lo que se hizo, y en los terminos que la propia nota fijaba: PACIENTE esta
 * en `ROLES_CON_ACCESO_AL_CATALOGO` y el caso de uso le impone `activo = true`.
 * Se conserva el texto de la decision porque explica POR QUE se abrio, que es lo
 * que no se deduce leyendo el array.
 *
 * Lo que NO se hizo es volverlo publico. La nota lo apuntaba como probable, y se
 * descarto: `precioBase` es informacion comercial y el listado no esta paginado
 * para trafico anonimo. Exigir sesion no le cuesta nada al autoservicio —el
 * paciente ya esta identificado cuando llega a reservar— y evita publicar la
 * lista de precios de la clinica a un raspador.
 */
