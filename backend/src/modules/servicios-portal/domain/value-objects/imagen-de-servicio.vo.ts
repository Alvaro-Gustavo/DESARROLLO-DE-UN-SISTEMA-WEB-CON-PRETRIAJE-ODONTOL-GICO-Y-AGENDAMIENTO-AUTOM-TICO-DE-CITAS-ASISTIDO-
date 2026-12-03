import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Que es una imagen aceptable para el portal, y como se comprueba de verdad.
 *
 * LA LECCION CENTRAL DE ESTE ARCHIVO: el `Content-Type` de una parte multipart
 * LO ELIGE EL CLIENTE. Es una cadena en la cabecera de la peticion, no una
 * propiedad del archivo. Quien sube un `.exe` declarandolo `image/png` pasa
 * cualquier validacion que mire solo ese campo — y el `fileFilter` de multer no
 * ve nada mas que ese campo.
 *
 * Por eso aqui hay DOS comprobaciones, y solo la segunda es una garantia:
 *
 *   1. `mimeDeclaradoEsAdmisible` — filtro BARATO sobre lo que dice el cliente.
 *      Sirve para rechazar en la puerta, antes de escribir un byte en disco. No
 *      prueba nada sobre el contenido.
 *   2. `tipoRealDe` — lee los PRIMEROS BYTES y los compara con la firma de cada
 *      formato. Eso si es una propiedad del archivo, y es lo que decide si se
 *      conserva o se borra.
 *
 * LA EXTENSION SE DERIVA DE LA FIRMA, NUNCA DEL NOMBRE ORIGINAL. Dos razones: el
 * nombre que envia el cliente es texto arbitrario —`../../.env` es un nombre
 * valido dentro de un multipart— y ademas podria no corresponder al contenido.
 * Guardar `retrato.png` cuando los bytes son WebP produce una imagen que algunos
 * navegadores no pintan.
 *
 * NO SE USA UNA LIBRERIA (`file-type`, `sharp`). Tres formatos con firmas de 12
 * bytes no justifican una dependencia nueva: `file-type` es ESM puro —el mismo
 * problema que obligo a fijar `@nestjs/schedule` en la 6.1.3— y `sharp` arrastra
 * binarios nativos por plataforma. Las firmas de PNG, JPEG y WebP estan
 * estandarizadas y no cambian.
 */

/** Formatos admitidos. WebP entra porque pesa la mitad a igual calidad. */
export enum FormatoDeImagen {
  PNG = 'PNG',
  JPEG = 'JPEG',
  WEBP = 'WEBP',
}

/**
 * Tipos MIME que el cliente puede DECLARAR.
 *
 * `image/jpg` no existe como tipo registrado —el correcto es `image/jpeg`— pero
 * algunos clientes lo envian. Se admite en la declaracion porque rechazarlo
 * daria un 400 a un archivo perfectamente valido; lo que decide es la firma, y
 * ahi no hay ambiguedad.
 */
export const MIMES_ADMITIDOS: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
];

/** Extension canonica por formato. La decide la firma, no el nombre recibido. */
const EXTENSIONES: Readonly<Record<FormatoDeImagen, string>> = {
  [FormatoDeImagen.PNG]: '.png',
  [FormatoDeImagen.JPEG]: '.jpg',
  [FormatoDeImagen.WEBP]: '.webp',
};

/**
 * Tope de tamano: 2 MiB.
 *
 * Es una imagen de tarjeta, no una radiografia. A 2 MiB entra de sobra una foto
 * de 1600 px bien comprimida, y el limite tiene dos funciones distintas: evita
 * que el portal cargue lento para el visitante, y acota lo que un unico POST
 * puede escribir en el disco del servidor. Lo segundo es lo que importa en un
 * endpoint de escritura: sin tope, N peticiones llenan el volumen.
 */
export const TAMANO_MAXIMO_BYTES = 2 * 1024 * 1024;

/** Minimo util: por debajo no cabe ni la cabecera de un PNG valido. */
export const TAMANO_MINIMO_BYTES = 64;

/**
 * ¿El tipo que DECLARA el cliente esta en la lista?
 *
 * Filtro de puerta, no garantia. Se compara en minusculas y sin parametros
 * (`image/png; charset=binary` llega asi desde algunos clientes).
 */
export const mimeDeclaradoEsAdmisible = (mime: string | undefined): boolean => {
  if (typeof mime !== 'string') {
    return false;
  }

  return MIMES_ADMITIDOS.includes(mime.split(';')[0].trim().toLowerCase());
};

/**
 * El formato REAL, leido de los primeros bytes. `null` si no es ninguno.
 *
 * Las firmas:
 *
 *   PNG   89 50 4E 47 0D 0A 1A 0A            (8 bytes fijos)
 *   JPEG  FF D8 FF                            (3 bytes; el cuarto varia segun
 *                                              variante: E0 JFIF, E1 Exif, DB)
 *   WebP  52 49 46 46 ?? ?? ?? ?? 57 45 42 50
 *         ("RIFF" + 4 bytes de longitud + "WEBP")
 *
 * El caso de WebP es el que justifica leer 12 bytes y no 8: los bytes 4-7 son la
 * longitud del contenedor RIFF y hay que SALTARLOS. Comparar los 12 seguidos
 * rechazaria todos los WebP validos.
 */
export const tipoRealDe = (bytes: Uint8Array): FormatoDeImagen | null => {
  const empiezaCon = (firma: readonly number[], desde = 0): boolean =>
    bytes.length >= desde + firma.length &&
    firma.every((b, i) => bytes[desde + i] === b);

  if (empiezaCon([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return FormatoDeImagen.PNG;
  }

  if (empiezaCon([0xff, 0xd8, 0xff])) {
    return FormatoDeImagen.JPEG;
  }

  // "RIFF" en 0..3 y "WEBP" en 8..11. Los bytes 4..7 son la longitud: se salta.
  if (
    empiezaCon([0x52, 0x49, 0x46, 0x46]) &&
    empiezaCon([0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return FormatoDeImagen.WEBP;
  }

  return null;
};

export const extensionDe = (formato: FormatoDeImagen): string =>
  EXTENSIONES[formato];

/**
 * Una imagen ya VERIFICADA: su formato sale de los bytes, no de lo declarado.
 *
 * Construirla es la unica via de obtener el nombre con el que se guardara, y por
 * eso `crear` lanza en vez de devolver `null`: un fallo aqui no es un caso que el
 * llamante pueda tratar de otra forma, es un archivo que no debe quedarse.
 */
export class ImagenDeServicio {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  private constructor(
    readonly formato: FormatoDeImagen,
    readonly tamanoBytes: number,
  ) {}

  static crear(bytes: Uint8Array): ImagenDeServicio {
    if (bytes.length < TAMANO_MINIMO_BYTES) {
      throw new ValorInvalidoError(
        'El archivo esta vacio o es demasiado pequeno para ser una imagen',
      );
    }

    if (bytes.length > TAMANO_MAXIMO_BYTES) {
      throw new ValorInvalidoError(
        `La imagen no puede exceder ${TAMANO_MAXIMO_BYTES / 1024 / 1024} MB`,
      );
    }

    const real = tipoRealDe(bytes);

    if (real === null) {
      /*
        EL MENSAJE NOMBRA LOS FORMATOS, no dice «archivo invalido».

        Quien suba un PDF o un HEIC del movil necesita saber a que convertirlo, y
        es el error mas probable de este endpoint. Un mensaje generico obligaria
        a recepcion a adivinar o a llamar a soporte.

        Lo que el mensaje NO dice es que se inspeccionaron los bytes: no hay
        razon para explicarle a quien lo intenta por que no funciono.
      */
      throw new ValorInvalidoError(
        'El archivo no es una imagen valida. Se admiten PNG, JPEG y WebP',
      );
    }

    /*
      LA DISCREPANCIA ENTRE LO DECLARADO Y LO REAL *NO* ES UN ERROR APARTE.

      Si los bytes son de un PNG valido, da igual que el cliente lo declarara
      `image/jpeg`: la imagen es buena y se guarda con extension `.png`.
      Rechazarla anadiria un fallo que no protege de nada —el contenido ya se
      verifico— y romperia clientes que declaran mal el tipo, que son muchos.

      La declaracion solo sirvio para rechazar en la puerta. Llegados aqui, manda
      la firma.
    */
    return new ImagenDeServicio(real, bytes.length);
  }

  /**
   * Nombre con el que se escribe en disco.
   *
   * EL IDENTIFICADOR LO PONE EL SERVIDOR Y DEBE SER UN UUID. Nada del nombre
   * original sobrevive, y esa es la defensa contra el recorrido de rutas:
   * `../../.env` es un nombre de archivo valido dentro de un multipart, y
   * concatenarlo a una carpeta escribe donde no debe. Aqui el nombre es
   * `<uuid><extension>` y no hay forma de que contenga una barra ni dos puntos.
   */
  nombreDeArchivo(identificador: string): string {
    if (!ImagenDeServicio.PATRON_UUID.test(identificador)) {
      throw new ValorInvalidoError(
        'El identificador de la imagen debe ser un UUID generado por el servidor',
      );
    }

    return `${identificador}${extensionDe(this.formato)}`;
  }
}
