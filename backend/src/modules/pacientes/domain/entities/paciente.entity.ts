import { FechaNacimiento } from '../value-objects/fecha-nacimiento.vo';
import { NombreCompleto } from '../value-objects/nombre-completo.vo';
import { TelefonoContacto } from '../value-objects/telefono-contacto.vo';

export interface PacienteProps {
  readonly id: string;
  /**
   * RN-19: ANULABLE. Un menor registrado por su tutor es paciente sin cuenta de
   * acceso propia. Ver la nota de la clase.
   */
  readonly usuarioId: string | null;
  readonly nombreCompleto: NombreCompleto;
  readonly fechaNacimiento: FechaNacimiento;
  readonly telefonoContacto: TelefonoContacto | null;
  readonly creadoEn: Date;
}

/**
 * Datos para dar de alta a un paciente.
 *
 * No lleva `id` ni `creadoEn` porque ninguno de los dos los decide el dominio:
 * el id lo genera PostgreSQL con gen_random_uuid() y la marca de tiempo su
 * DEFAULT now(). Inventarlos aqui obligaria a mantener dos fuentes de verdad
 * para el mismo dato. Por eso el repositorio devuelve el Paciente ya
 * identificado en lugar de recibirlo completo.
 */
export interface DatosNuevoPaciente {
  readonly usuarioId: string | null;
  readonly registroPresencial?: boolean;
  readonly nombreCompleto: NombreCompleto;
  readonly fechaNacimiento: FechaNacimiento;
  readonly telefonoContacto: TelefonoContacto | null;
}

/**
 * Cambios admitidos sobre una ficha existente.
 *
 * La diferencia entre ausente y `null` es intencionada y es la semantica de un
 * PATCH: `undefined` significa "no tocar este campo" y `null` significa
 * "borrarlo". Sin esa distincion, una peticion que solo actualiza el nombre
 * borraria el telefono del paciente sin que nadie lo pidiera.
 *
 * `usuarioId` no esta: el vinculo con la cuenta es la identidad de la ficha,
 * no un dato editable. Reasignar una ficha clinica a otra cuenta es una
 * operacion de otra naturaleza —con auditoria propia— y no puede colarse por
 * el mismo endpoint que corrige un telefono.
 */
export interface CambiosPaciente {
  readonly nombreCompleto?: NombreCompleto;
  readonly fechaNacimiento?: FechaNacimiento;
  readonly telefonoContacto?: TelefonoContacto | null;
}

/**
 * Entidad de dominio Paciente.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * Es el PERFIL clinico-administrativo de una persona atendida. `usuarioId` es
 * UNIQUE pero ANULABLE desde RN-19: hasta entonces era NOT NULL, un 1:1
 * estricto que hacia IMPOSIBLE registrar a un menor, porque habria exigido
 * crearle cuenta de acceso con su propio correo. Un paciente sin cuenta existe;
 * lo que no existe es un paciente sin responsable, y ese vinculo vive en la
 * columna `responsable_usuario_id` de la tabla.
 *
 * CONSECUENCIA DE SEGURIDAD, y conviene no perderla de vista: las
 * comprobaciones de la forma `paciente.usuarioId === solicitante.usuarioId`
 * ahora DENIEGAN el acceso a la ficha de un menor, porque `null` no es igual a
 * ningun identificador. Falla cerrado, que es el sentido correcto: el acceso
 * del tutor es una autorizacion distinta —por responsable— y tiene que
 * concederse de forma explicita, no heredarse de una comparacion que dejo de
 * aplicar.
 *
 * Los datos que guarda estan sujetos a Habeas Data (Art. 130 CPE Bolivia): el
 * titular puede consultarlos y exigir su rectificacion, que es justo lo que
 * habilita actualizarDatosPersonales().
 *
 * Inmutable: todo cambio devuelve una instancia nueva, igual que Usuario. Asi
 * ningun consumidor puede alterar una ficha a medio camino entre el caso de uso
 * y el repositorio.
 */
export class Paciente {
  static readonly MAYORIA_DE_EDAD_ANIOS = 18;

  readonly id: string;
  /** RN-19: nulo en un paciente sin cuenta propia, tipicamente un menor. */
  readonly usuarioId: string | null;
  readonly nombreCompleto: NombreCompleto;
  readonly fechaNacimiento: FechaNacimiento;
  readonly telefonoContacto: TelefonoContacto | null;
  readonly creadoEn: Date;

  constructor(props: PacienteProps) {
    this.id = props.id;
    this.usuarioId = props.usuarioId;
    this.nombreCompleto = props.nombreCompleto;
    this.fechaNacimiento = props.fechaNacimiento;
    this.telefonoContacto = props.telefonoContacto;
    this.creadoEn = props.creadoEn;
  }

  edadEnAnios(ahora: Date): number {
    return this.fechaNacimiento.edadEnAnios(ahora);
  }

  /**
   * Regla de negocio, no un detalle de presentacion: un menor no puede
   * consentir su propio tratamiento. Los modulos de Citas y Consentimientos
   * consultaran esto antes de dar por valida una autorizacion.
   */
  esMenorDeEdad(ahora: Date): boolean {
    return this.edadEnAnios(ahora) < Paciente.MAYORIA_DE_EDAD_ANIOS;
  }

  /** Rectificacion de datos personales. Devuelve una ficha nueva. */
  actualizarDatosPersonales(cambios: CambiosPaciente): Paciente {
    return new Paciente({
      ...this.props(),
      nombreCompleto: cambios.nombreCompleto ?? this.nombreCompleto,
      fechaNacimiento: cambios.fechaNacimiento ?? this.fechaNacimiento,
      // No se usa ?? aqui: `null` es un valor con significado —borrar el
      // telefono— y ?? lo trataria como "no informado", haciendo imposible
      // dejar el campo vacio.
      telefonoContacto:
        cambios.telefonoContacto === undefined
          ? this.telefonoContacto
          : cambios.telefonoContacto,
    });
  }

  private props(): PacienteProps {
    return {
      id: this.id,
      usuarioId: this.usuarioId,
      nombreCompleto: this.nombreCompleto,
      fechaNacimiento: this.fechaNacimiento,
      telefonoContacto: this.telefonoContacto,
      creadoEn: this.creadoEn,
    };
  }
}
