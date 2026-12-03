import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Codigos del catalogo cerrado de especialidades.
 *
 * Enum propio del dominio, NO el `EspecialidadOdontologica` de @prisma/client.
 * Mismo criterio que RolUsuario y EstadoCita: la capa de negocio no depende de
 * un tipo generado por el ORM, y el mapeo entre ambos vive en el repositorio,
 * que es la frontera.
 *
 * Los ocho valores y su orden replican el enum `especialidad_odontologica` de la
 * migracion. Un test de arquitectura vigila que no diverjan.
 */
export enum CodigoEspecialidad {
  ODONTOLOGIA_GENERAL = 'ODONTOLOGIA_GENERAL',
  ENDODONCIA = 'ENDODONCIA',
  PERIODONCIA = 'PERIODONCIA',
  ORTODONCIA = 'ORTODONCIA',
  CIRUGIA_ORAL = 'CIRUGIA_ORAL',
  ODONTOPEDIATRIA = 'ODONTOPEDIATRIA',
  PROTESIS = 'PROTESIS',
  ESTETICA_DENTAL = 'ESTETICA_DENTAL',
}

/**
 * Etiqueta legible de cada codigo. Es lo que se muestra al paciente cuando
 * elige por especialidad (RN-23); el codigo es lo que se almacena y compara.
 *
 * Separar ambos es lo que permite corregir una redaccion —"Cirugia oral y
 * maxilofacial" en lugar de "Cirugia oral"— sin migrar ni una fila, porque lo
 * guardado es el codigo.
 */
const ETIQUETAS: Readonly<Record<CodigoEspecialidad, string>> = {
  [CodigoEspecialidad.ODONTOLOGIA_GENERAL]: 'Odontologia general',
  [CodigoEspecialidad.ENDODONCIA]: 'Endodoncia',
  [CodigoEspecialidad.PERIODONCIA]: 'Periodoncia',
  [CodigoEspecialidad.ORTODONCIA]: 'Ortodoncia',
  [CodigoEspecialidad.CIRUGIA_ORAL]: 'Cirugia oral',
  [CodigoEspecialidad.ODONTOPEDIATRIA]: 'Odontopediatria',
  [CodigoEspecialidad.PROTESIS]: 'Protesis',
  [CodigoEspecialidad.ESTETICA_DENTAL]: 'Estetica dental',
};

/**
 * Especialidad odontologica del doctor. CATALOGO CERRADO desde RN-25.
 *
 * HISTORIA DE ESTE VALUE OBJECT, que importa para no repetir el problema:
 *
 * Nacio envolviendo un `VARCHAR(100)` libre y su propia documentacion declaraba
 * la limitacion: normalizaba mayusculas, acentos y espacios, pero no podia
 * resolver el fondo, porque sin catalogo el conjunto de valores validos no
 * existia en ninguna parte del sistema. "Ortodoncia", "ortodoncia" y
 * "Ortodoncía" eran tres especialidades distintas para cualquier informe, y
 * nada impedia dar de alta a un doctor con la especialidad "asdf".
 *
 * El efecto practico no era estetico: con la columna libre, un filtro por
 * especialidad devolvia resultados INCOMPLETOS por diferencias de escritura, y
 * el paciente concluia que no habia profesional disponible cuando si lo habia.
 * Por eso RN-25 declara el catalogo cerrado como PRERREQUISITO de RN-23, el
 * filtro por especialidad.
 *
 * La migracion 20261005120100_agenda_reservas convirtio la columna al enum
 * `especialidad_odontologica` —el MISMO tipo que ya usaba la salida del triaje,
 * no uno gemelo—, de modo que el conjunto de valores validos pasa a existir en
 * el motor y no solo aqui. Este VO ya no mitiga: valida contra el catalogo.
 *
 * SIGUE SIENDO UNA CLASE y no un enum suelto, por coherencia con el resto del
 * dominio —NombreCompleto, NumeroColegiatura, Telefono— y porque hay dos cosas
 * que un enum no hace: aceptar entrada tolerante (el cliente puede enviar
 * "Endodoncia" o "ENDODONCIA") y resolver la etiqueta de presentacion.
 */
export class Especialidad {
  /** Los ocho codigos del catalogo, en el orden del enum de la base. */
  static readonly VALORES: readonly CodigoEspecialidad[] = Object.values(
    CodigoEspecialidad,
  );

  private constructor(public readonly valor: CodigoEspecialidad) {}

  /**
   * Unica via de construccion validada.
   *
   * Acepta el codigo canonico ('ENDODONCIA') o su etiqueta ('Endodoncia'), con
   * tolerancia a mayusculas, acentos y espacios sobrantes. Esa tolerancia es de
   * ENTRADA, no de almacenamiento: lo que se guarda es siempre el codigo, asi
   * que las tres escrituras que antes producian tres especialidades distintas
   * ahora convergen en una sola fila comparable.
   *
   * Cualquier otro valor se rechaza. Es la diferencia con la version anterior:
   * antes "asdf" entraba porque no habia con que contrastarlo.
   */
  static crear(entrada: string): Especialidad {
    const clave = Especialidad.normalizar(entrada);

    const encontrado = Especialidad.VALORES.find(
      (codigo) =>
        Especialidad.normalizar(codigo) === clave ||
        Especialidad.normalizar(ETIQUETAS[codigo]) === clave,
    );

    if (encontrado === undefined) {
      throw new ValorInvalidoError(
        `La especialidad no pertenece al catalogo. Valores admitidos: ${Especialidad.VALORES.join(', ')}`,
      );
    }

    return new Especialidad(encontrado);
  }

  /**
   * Reconstruye desde la base sin revalidar. Ver NumeroColegiatura.
   *
   * No valida a proposito, y aqui el motivo es mas fuerte que en los demas VO:
   * la columna es un enum de PostgreSQL, de modo que una fila almacenada ya
   * pertenece al catalogo por construccion. Revalidar seria comprobar lo que el
   * motor garantiza.
   */
  static desdePersistencia(valor: string): Especialidad {
    return new Especialidad(valor as CodigoEspecialidad);
  }

  /** Etiqueta legible, para mostrar. Nunca para comparar ni almacenar. */
  get etiqueta(): string {
    return ETIQUETAS[this.valor];
  }

  equals(otra: Especialidad): boolean {
    return this.valor === otra.valor;
  }

  toString(): string {
    return this.valor;
  }

  /**
   * ¿Coincide la etiqueta o el codigo con un texto de busqueda libre?
   *
   * Sostiene la busqueda por texto del listado de doctores: recepcion escribe
   * "endo" y espera encontrar a quien hace endodoncias. Se resuelve en memoria
   * sobre los ocho codigos del catalogo y NO con un ILIKE en la base, porque
   * una columna de tipo enum no admite `contains`: PostgreSQL no compara un
   * enum con un patron de texto.
   *
   * Que el catalogo tenga ocho valores fijos es lo que hace trivial este
   * calculo. Con una tabla de cientos de filas haria falta otra via.
   */
  static coincidenConTexto(texto: string): readonly CodigoEspecialidad[] {
    const buscado = Especialidad.normalizar(texto);
    if (buscado.length === 0) {
      return [];
    }

    return Especialidad.VALORES.filter(
      (codigo) =>
        Especialidad.normalizar(codigo).includes(buscado) ||
        Especialidad.normalizar(ETIQUETAS[codigo]).includes(buscado),
    );
  }

  /**
   * Clave de comparacion insensible a mayusculas, acentos, espacios y guiones
   * bajos.
   *
   * El guion bajo se neutraliza para que 'ODONTOLOGIA_GENERAL' y 'odontologia
   * general' compartan clave: son el codigo y su etiqueta, y el cliente puede
   * enviar cualquiera de los dos.
   */
  private static normalizar(entrada: string): string {
    return entrada
      .trim()
      .toLocaleLowerCase('es')
      .normalize('NFD')
      // Elimina los diacriticos ya separados por NFD, de modo que
      // "Ortodoncía" y "Ortodoncia" compartan clave.
      .replace(/\p{Diacritic}/gu, '')
      .replace(/[\s_]+/gu, ' ');
  }
}
