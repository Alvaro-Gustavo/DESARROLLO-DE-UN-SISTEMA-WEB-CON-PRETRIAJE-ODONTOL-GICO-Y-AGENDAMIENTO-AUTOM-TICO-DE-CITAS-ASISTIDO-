/**
 * Sanitizador de PII: minimizacion ANTES de que el texto salga hacia el LLM.
 *
 * POR QUE EXISTE Y DONDE SE APLICA
 *
 * Todo lo que se manda a un proveedor externo sale del perimetro del sistema y
 * deja de estar bajo su control: puede registrarse en los logs del proveedor,
 * retenerse, o usarse para entrenar segun el contrato. ASVS V8.3.2 pide
 * minimizar antes de esa frontera, no despues.
 *
 * Se aplica en el UNICO punto por el que pasa todo: el gateway al LLM. Dejarlo
 * a criterio de cada caso de uso garantizaria que tarde o temprano uno se lo
 * salte.
 *
 * LO QUE ESTE SANITIZADOR NO HACE, Y HAY QUE SABERLO
 *
 * No detecta nombres propios. No hay forma fiable de hacerlo con expresiones
 * regulares —"Rosa" es un nombre y una flor, "Leon" es un nombre y una ciudad—
 * y fingir que si lo hace seria peor que no intentarlo: daria una falsa
 * sensacion de seguridad sobre un texto que sigue llevando identidades.
 *
 * La consecuencia practica es una regla de producto, no de codigo: al paciente
 * se le pide que describa SU SINTOMA, no que cuente su caso. Y el prompt del
 * sistema se lo recuerda. Esa limitacion esta declarada arriba a proposito para
 * que quien lea esto no asuma una garantia que no existe.
 */

/** Categorias que si se detectan de forma fiable. */
export const CategoriaPii = {
  EMAIL: 'EMAIL',
  TELEFONO: 'TELEFONO',
  DOCUMENTO: 'DOCUMENTO',
  URL: 'URL',
  FECHA: 'FECHA',
} as const;

export type CategoriaPii = (typeof CategoriaPii)[keyof typeof CategoriaPii];

export interface ResultadoSanitizacion {
  /** Texto con los hallazgos sustituidos por marcadores. */
  readonly texto: string;
  /**
   * Cuantos hallazgos de cada categoria se sustituyeron.
   *
   * Se devuelve el RECUENTO, nunca el valor encontrado: sirve para auditar que
   * la sanitizacion ocurrio sin volver a escribir el dato en ningun sitio.
   */
  readonly redacciones: Readonly<Record<CategoriaPii, number>>;
  /** `true` si se sustituyo algo. Util para registrar el hecho. */
  readonly huboRedacciones: boolean;
}

/**
 * Orden deliberado: de lo mas especifico a lo mas general.
 *
 * El correo se busca ANTES que la URL porque `ana@clinica.com` contiene algo
 * que un patron de dominio tambien reconoce; si fuera al reves, el correo
 * quedaria partido y el marcador seria confuso. Igual con el telefono antes que
 * el documento: ambos son secuencias de digitos y el telefono es mas estrecho.
 */
const PATRONES: ReadonlyArray<{
  categoria: CategoriaPii;
  patron: RegExp;
}> = [
  {
    categoria: CategoriaPii.EMAIL,
    patron: /[\w.+-]+@[\w-]+\.[\w.-]+/gu,
  },
  {
    categoria: CategoriaPii.URL,
    patron: /\bhttps?:\/\/\S+/giu,
  },
  {
    /*
      Telefono boliviano: movil de 8 digitos que empieza por 6 o 7, o fijo de 7
      a 8, con prefijo +591 opcional y separadores habituales. No se usa un
      `\d{7,8}` a secas: chocaria con cualquier cantidad y con los numeros de
      pieza dental, que son precisamente lo que el clasificador necesita leer.
    */
    categoria: CategoriaPii.TELEFONO,
    patron: /(?:\+?591[\s-]?)?[67]\d{7}\b|\b\+\d{1,3}[\s-]?\d{6,12}\b/gu,
  },
  {
    /*
      Cedula de identidad boliviana: 5 a 10 digitos, con extension opcional de
      una o dos letras (`1234567 LP`). Va DESPUES del telefono para no comerselo.
    */
    categoria: CategoriaPii.DOCUMENTO,
    patron: /\b\d{5,10}(?:\s?-?\s?[A-Z]{1,2})?\b/gu,
  },
  {
    categoria: CategoriaPii.FECHA,
    patron: /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/gu,
  },
];

const MARCADOR: Readonly<Record<CategoriaPii, string>> = {
  EMAIL: '[CORREO]',
  TELEFONO: '[TELEFONO]',
  DOCUMENTO: '[DOCUMENTO]',
  URL: '[ENLACE]',
  FECHA: '[FECHA]',
};

/**
 * Sustituye la PII detectable por marcadores.
 *
 * Se sustituye en vez de borrar para que el texto siga siendo legible por el
 * modelo: "me duele desde [FECHA]" conserva la estructura de la frase, mientras
 * que borrar dejaria "me duele desde" y cambiaria el significado.
 */
export function sanitizarPii(entrada: string): ResultadoSanitizacion {
  const redacciones: Record<CategoriaPii, number> = {
    EMAIL: 0,
    TELEFONO: 0,
    DOCUMENTO: 0,
    URL: 0,
    FECHA: 0,
  };

  let texto = entrada;

  for (const { categoria, patron } of PATRONES) {
    texto = texto.replace(new RegExp(patron.source, patron.flags), () => {
      redacciones[categoria] += 1;
      return MARCADOR[categoria];
    });
  }

  return {
    texto,
    redacciones,
    huboRedacciones: Object.values(redacciones).some((n) => n > 0),
  };
}
