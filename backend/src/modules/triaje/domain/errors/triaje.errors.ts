import {
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * La sesion de triaje pedida no existe.
 *
 * 404 con el mensaje generico de la categoria: un identificador de triaje no
 * enumera nada sensible, pero devolver aqui un mensaje propio lo separaria del
 * resto del sistema sin ganar nada.
 */
export class SesionDeTriajeNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('La sesion de triaje no existe');
  }
}

/**
 * Una cuenta con rol PACIENTE pero sin ficha intenta autotriajarse.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LA DISTINCION ROL / PERFIL, OTRA VEZ, Y AQUI CON UNA SALIDA DISTINTA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Una cuenta puede tener rol PACIENTE sin fila en `pacientes`: la cuenta y la
 * ficha se crean por separado, y recepcion abre la segunda en la primera visita.
 * `SolicitarReprogramacionUseCase` trata ese estado como 403 y aqui se hace lo
 * mismo, **pero por un motivo que merece quedar escrito, porque el triaje es el
 * unico sitio donde se podria haber decidido al contrario**.
 *
 * `triaje_sesiones.paciente_id` es ANULABLE a proposito: el triaje suele ocurrir
 * antes de que exista ficha. Asi que tecnicamente se podria aceptar el
 * autotriaje de una cuenta sin ficha y guardar la sesion como anonima.
 *
 * NO SE HACE, y la razon es que esa sesion seria **inalcanzable para siempre**.
 * El paciente no puede leer `GET /triaje/:id` —ver `visibilidad.ts`— y la sesion
 * no tendria dueño con el que recepcion pudiera encontrarla al agendar. Se
 * gastaria una llamada facturada al modelo para producir una fila que nadie
 * podria volver a usar: el coste de un INSERT en una tabla append-only sin
 * ninguna de sus ventajas.
 *
 * La anulabilidad de la columna existe para el triaje que **recepcion** hace por
 * telefono a quien todavia no es paciente de la clinica. Ese caso sigue
 * funcionando igual, porque recepcion si puede releer la sesion.
 *
 * 403 Y NO 404: la cuenta existe y la sesion es perfectamente posible; lo que
 * falta es el alta. El filtro global deja pasar el mensaje de los 403, asi que
 * el portal puede decirle exactamente que hacer — pedir el alta en recepcion—
 * en vez de mostrar un error de categoria.
 */
export class SolicitanteSinFichaDePacienteError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su ficha de paciente todavia no esta registrada. Recepcion la crea en su primera visita; ' +
        'hasta entonces no se puede registrar un pretriaje a su nombre',
    );
  }
}

/**
 * Un paciente declara un `pacienteId` en el cuerpo, y no es el suyo.
 *
 * SE RECHAZA EN VEZ DE IGNORARSE, y es la misma doctrina que `POST /citas` para
 * el autoservicio de reserva: ignorarlo silenciosamente haria que la peticion
 * «funcionara» con un identificador ajeno dentro, y quien la escribio seguiria
 * creyendo que el campo sirve para algo. El dia que el backend dejara de
 * imponerlo, ese cliente estaria triajando a nombre de otra persona.
 *
 * Se rechaza tambien cuando el identificador COINCIDE con el propio, por la
 * misma razon por la que `reservarCita` no envia `pacienteId`: aceptar el campo
 * cuando acierta es enseñar que el campo existe. La atribucion sale del token y
 * de ningun otro sitio.
 *
 * 403 Y NO 400: no es un cuerpo mal formado —el UUID es valido—, es una
 * atribucion que el solicitante no tiene permitido decidir.
 */
export class AtribucionDeTriajeNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'No declare a quien pertenece el pretriaje: se registra a su nombre a partir de su sesion',
    );
  }
}
