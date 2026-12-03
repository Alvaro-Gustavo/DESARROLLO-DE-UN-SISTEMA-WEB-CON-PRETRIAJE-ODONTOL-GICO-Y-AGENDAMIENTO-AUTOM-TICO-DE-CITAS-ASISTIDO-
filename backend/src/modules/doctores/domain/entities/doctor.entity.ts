import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { Especialidad } from '../value-objects/especialidad.vo';
import { NumeroColegiatura } from '../value-objects/numero-colegiatura.vo';

export interface DoctorProps {
  readonly id: string;
  readonly usuarioId: string;
  readonly especialidad: Especialidad;
  readonly numeroColegiatura: NumeroColegiatura;
  readonly creadoEn: Date;
  /**
   * Perfil publico (directorio «Nuestro equipo»). OPCIONALES en las props: un
   * doctor nace sin perfil redactado y lo completa el mismo desde su CMS.
   */
  readonly nombrePublico?: string | null;
  readonly descripcionCorta?: string | null;
  readonly fotoUrl?: string | null;
}

/**
 * Cambios del perfil publico. `undefined` = no tocar; `null` o texto en blanco
 * = borrarlo. Es lo que permite un PATCH que solo cambia la descripcion.
 */
export interface CambiosPerfilPublico {
  readonly nombrePublico?: string | null;
  readonly descripcionCorta?: string | null;
}

/** Limites que tambien imponen las columnas (VARCHAR 120 y 280). */
export const NOMBRE_PUBLICO_MAXIMO = 120;
export const DESCRIPCION_CORTA_MAXIMA = 280;

/**
 * Datos para dar de alta a un doctor.
 *
 * No lleva `id` ni `creadoEn` porque ninguno de los dos los decide el dominio:
 * el id lo genera PostgreSQL con gen_random_uuid() y la marca de tiempo su
 * DEFAULT now(). Por eso el repositorio devuelve el Doctor ya identificado en
 * lugar de recibirlo completo. Simetrico a DatosNuevoPaciente.
 */
export interface DatosNuevoDoctor {
  readonly usuarioId: string;
  readonly especialidad: Especialidad;
  readonly numeroColegiatura: NumeroColegiatura;
}

/**
 * Cambios admitidos sobre un perfil existente.
 *
 * Aqui NO aparece la distincion `undefined` / `null` que si tiene
 * CambiosPaciente, y es una diferencia deliberada verificada contra el esquema:
 * en `doctores`, tanto `especialidad` como `numero_colegiatura` son NOT NULL.
 * No existe ningun campo que se pueda "limpiar", asi que admitir `null` dejaria
 * expresar una intencion que la base rechazaria despues con un error opaco de
 * constraint. `undefined` conserva su significado: no tocar ese campo.
 *
 * `usuarioId` no esta: el vinculo con la cuenta es la identidad del perfil, no
 * un dato editable. Reasignar la credencial profesional de un odontologo a otra
 * cuenta cambia quien firma los tratamientos, y no puede colarse por el mismo
 * endpoint que corrige una especialidad.
 */
export interface CambiosDoctor {
  readonly especialidad?: Especialidad;
  readonly numeroColegiatura?: NumeroColegiatura;
}

/**
 * Entidad de dominio Doctor.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * Es el PERFIL profesional de un Usuario, no una persona suelta: la FK
 * usuario_id es NOT NULL y UNIQUE, de modo que todo doctor tiene cuenta y
 * ninguna cuenta tiene dos perfiles. El nombre de la persona vive en su Usuario
 * y NO se duplica aqui — si estuviera en ambos sitios, una rectificacion
 * actualizaria uno y dejaria el otro mintiendo.
 *
 * Inmutable: todo cambio devuelve una instancia nueva, igual que Paciente. Asi
 * ningun consumidor puede alterar un perfil a medio camino entre el caso de uso
 * y el repositorio.
 *
 * Constructor PRIVADO con dos vias de entrada, que es la diferencia respecto a
 * Paciente:
 *
 *   - `crear`        valida las invariantes. Es la unica puerta para un perfil
 *                    nuevo o modificado.
 *   - `reconstituir` mapea una fila ya escrita SIN revalidar.
 *
 * La separacion importa por lo mismo que en FechaNacimiento.desdePersistencia:
 * si la lectura validara, endurecer manana una regla convertiria a los doctores
 * ya registrados en registros ilegibles, imposibles incluso de corregir. La
 * validacion es responsabilidad de la escritura; la lectura solo mapea.
 */
export class Doctor {
  /**
   * Forma de un UUID v4, que es lo que genera gen_random_uuid(). Se comprueba
   * en el dominio porque un `usuarioId` con basura no falla al construir el
   * objeto: falla mucho despues, como violacion de FK, con un error opaco del
   * motor y una transaccion ya abierta.
   */
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly usuarioId: string;
  readonly especialidad: Especialidad;
  readonly numeroColegiatura: NumeroColegiatura;
  readonly creadoEn: Date;
  readonly nombrePublico: string | null;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;

  private constructor(props: DoctorProps) {
    this.id = props.id;
    this.usuarioId = props.usuarioId;
    this.especialidad = props.especialidad;
    this.numeroColegiatura = props.numeroColegiatura;
    this.creadoEn = props.creadoEn;
    this.nombrePublico = props.nombrePublico ?? null;
    this.descripcionCorta = props.descripcionCorta ?? null;
    this.fotoUrl = props.fotoUrl ?? null;
  }

  /**
   * Unica via para construir un Doctor validado.
   *
   * Las invariantes de formato de especialidad y colegiatura las garantizan sus
   * value objects: si los props llegan tipados, ya pasaron por sus factories.
   * Lo que queda por comprobar aqui es lo que ningun VO puede ver, porque son
   * campos primitivos que el sistema no modela como valor propio: que el perfil
   * tenga identidad y este vinculado a una cuenta real.
   */
  static crear(props: DoctorProps): Doctor {
    if (!Doctor.PATRON_UUID.test(props.id)) {
      throw new ValorInvalidoError(
        'El identificador del doctor no es un UUID valido',
      );
    }
    if (!Doctor.PATRON_UUID.test(props.usuarioId)) {
      // Un doctor sin cuenta no puede existir: la columna es NOT NULL y UNIQUE.
      throw new ValorInvalidoError(
        'El doctor debe estar vinculado a una cuenta de usuario valida',
      );
    }
    if (Number.isNaN(props.creadoEn.getTime())) {
      throw new ValorInvalidoError(
        'La fecha de creacion del doctor no es valida',
      );
    }

    return new Doctor(props);
  }

  /**
   * Mapea una fila existente. NO valida: ver la nota de la clase.
   *
   * La usa exclusivamente el adaptador de persistencia. Un caso de uso que la
   * invoque se estaria saltando las invariantes a proposito.
   */
  static reconstituir(props: DoctorProps): Doctor {
    return new Doctor(props);
  }

  /**
   * Rectificacion de datos profesionales. Devuelve un perfil nuevo.
   *
   * No se usa `??` sino una comprobacion explicita contra `undefined`: aunque
   * hoy ningun campo de CambiosDoctor admite `null`, `??` haria que el dia que
   * se anada un campo opcional —un telefono de consulta, una firma digital— el
   * borrado dejara de funcionar en silencio. La comprobacion explicita
   * sobrevive a ese cambio.
   */
  actualizarDatosProfesionales(cambios: CambiosDoctor): Doctor {
    return Doctor.crear({
      ...this.props(),
      especialidad:
        cambios.especialidad === undefined
          ? this.especialidad
          : cambios.especialidad,
      numeroColegiatura:
        cambios.numeroColegiatura === undefined
          ? this.numeroColegiatura
          : cambios.numeroColegiatura,
    });
  }

  /**
   * ¿Es el perfil profesional de esta cuenta?
   *
   * Lo consultara la autorizacion por recurso de la Fase 2, por el mismo motivo
   * que en Pacientes: un guard sabe si un ODONTOLOGO puede entrar al endpoint,
   * pero no si el perfil que pide es el suyo (ASVS V4.1.3).
   */
  /**
   * Aplica cambios al perfil publico y devuelve una instancia nueva.
   *
   * Recorta espacios y convierte el texto vacio en `null`: la columna lo exige
   * con un CHECK, y una tarjeta con una descripcion de espacios se veria vacia.
   * La foto NO pasa por aqui: tiene su propio endpoint multipart.
   */
  conPerfilPublico(cambios: CambiosPerfilPublico): Doctor {
    const nombrePublico = Doctor.normalizar(
      cambios.nombrePublico,
      this.nombrePublico,
      NOMBRE_PUBLICO_MAXIMO,
      'El nombre publico',
    );
    const descripcionCorta = Doctor.normalizar(
      cambios.descripcionCorta,
      this.descripcionCorta,
      DESCRIPCION_CORTA_MAXIMA,
      'La descripcion corta',
    );

    return Doctor.reconstituir({
      ...this.props(),
      nombrePublico,
      descripcionCorta,
    });
  }

  private static normalizar(
    nuevo: string | null | undefined,
    actual: string | null,
    maximo: number,
    campo: string,
  ): string | null {
    if (nuevo === undefined) {
      return actual;
    }

    const limpio = nuevo?.trim() ?? '';
    if (limpio.length === 0) {
      return null;
    }
    if (limpio.length > maximo) {
      throw new ValorInvalidoError(
        `${campo} no puede superar ${maximo} caracteres`,
      );
    }

    return limpio;
  }

  perteneceA(usuarioId: string): boolean {
    return this.usuarioId === usuarioId;
  }

  private props(): DoctorProps {
    return {
      id: this.id,
      usuarioId: this.usuarioId,
      especialidad: this.especialidad,
      numeroColegiatura: this.numeroColegiatura,
      creadoEn: this.creadoEn,
      nombrePublico: this.nombrePublico,
      descripcionCorta: this.descripcionCorta,
      fotoUrl: this.fotoUrl,
    };
  }
}
