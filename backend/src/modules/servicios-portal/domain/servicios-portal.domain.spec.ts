import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { LIMITES, ServicioPortal } from './entities/servicio-portal.entity';
import {
  FormatoDeImagen,
  ImagenDeServicio,
  MIMES_ADMITIDOS,
  TAMANO_MAXIMO_BYTES,
  TAMANO_MINIMO_BYTES,
  extensionDe,
  mimeDeclaradoEsAdmisible,
  tipoRealDe,
} from './value-objects/imagen-de-servicio.vo';

/*
  PRUEBAS DEL DOMINIO DEL GESTOR DE CONTENIDOS.

  El peso de este archivo esta en la verificacion de imagenes, y no por gusto: es
  el unico punto del sistema donde un usuario sube un archivo al servidor. La
  entidad, en cambio, es texto con limites, y sus pruebas son breves a proposito
  — inventar casos para que parezca importante seria ceremonia.

  LO QUE ESTAS PRUEBAS DEMUESTRAN DE VERDAD: que el tipo que el cliente DECLARA
  no decide nada. Un `.exe` con `Content-Type: image/png` pasa el filtro de
  multer y es rechazado por la firma.
*/

// --------------------------------------------------------------- utilidades

/** Rellena hasta el tamano minimo valido para que el tope no sea lo que falle. */
const conCuerpo = (cabecera: readonly number[], total = 256): Uint8Array => {
  const bytes = new Uint8Array(total);
  bytes.set(cabecera, 0);
  return bytes;
};

const PNG = conCuerpo([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = conCuerpo([0xff, 0xd8, 0xff, 0xe0]);

/** WebP: "RIFF" + 4 bytes de longitud + "WEBP". Los del medio son arbitrarios. */
const WEBP = conCuerpo([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x10, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

const UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

// ------------------------------------------------------- firmas de archivo

describe('tipoRealDe — la firma manda, no el nombre ni el Content-Type', () => {
  it.each([
    ['PNG', PNG, FormatoDeImagen.PNG],
    ['JPEG', JPEG, FormatoDeImagen.JPEG],
    ['WebP', WEBP, FormatoDeImagen.WEBP],
  ])('reconoce un %s por sus primeros bytes', (_n, bytes, esperado) => {
    expect(tipoRealDe(bytes)).toBe(esperado);
  });

  /*
    EL CASO QUE JUSTIFICA LEER 12 BYTES Y NO 8.

    En un WebP los bytes 4-7 son la LONGITUD del contenedor RIFF y varian con cada
    archivo. Una comprobacion que exigiera 12 bytes consecutivos fijos rechazaria
    todos los WebP del mundo. Esta prueba usa tres longitudes distintas.
  */
  it('reconoce WebP sea cual sea la longitud del contenedor RIFF', () => {
    for (const longitud of [
      [0x00, 0x00, 0x00, 0x00],
      [0xff, 0xff, 0xff, 0xff],
      [0x7b, 0x2c, 0x01, 0x00],
    ]) {
      const bytes = conCuerpo([
        0x52, 0x49, 0x46, 0x46,
        ...longitud,
        0x57, 0x45, 0x42, 0x50,
      ]);

      expect(tipoRealDe(bytes)).toBe(FormatoDeImagen.WEBP);
    }
  });

  /*
    JPEG VARIA EN EL CUARTO BYTE segun la variante: E0 es JFIF, E1 es Exif (lo que
    produce cualquier camara de movil), DB es un JPEG sin cabecera de aplicacion.
    Comprobar cuatro bytes rechazaria las fotos de los telefonos.
  */
  it.each([0xe0, 0xe1, 0xe2, 0xdb, 0xee])(
    'reconoce JPEG con cuarto byte 0x%s',
    (cuarto) => {
      expect(tipoRealDe(conCuerpo([0xff, 0xd8, 0xff, cuarto]))).toBe(
        FormatoDeImagen.JPEG,
      );
    },
  );

  /*
    LA PRUEBA CENTRAL DE SEGURIDAD: archivos que NO son imagenes, con firmas
    reales de formatos peligrosos o simplemente no admitidos.
  */
  it.each([
    ['un ejecutable de Windows (MZ)', [0x4d, 0x5a, 0x90, 0x00]],
    ['un ejecutable de Linux (ELF)', [0x7f, 0x45, 0x4c, 0x46]],
    ['un PDF', [0x25, 0x50, 0x44, 0x46, 0x2d]],
    ['un ZIP o un .docx', [0x50, 0x4b, 0x03, 0x04]],
    ['un script de shell', [0x23, 0x21, 0x2f, 0x62]],
    ['HTML con un script', [0x3c, 0x73, 0x63, 0x72, 0x69, 0x70, 0x74]],
    ['un SVG, que puede llevar JavaScript', [0x3c, 0x73, 0x76, 0x67]],
    ['un GIF, no admitido', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
    ['un BMP, no admitido', [0x42, 0x4d]],
    ['texto plano', [0x68, 0x6f, 0x6c, 0x61]],
  ])('rechaza %s', (_n, cabecera) => {
    expect(tipoRealDe(conCuerpo(cabecera))).toBeNull();
  });

  /*
    EL SVG MERECE SU PROPIA NOTA, no solo una fila de la tabla: es un formato de
    IMAGEN legitimo que los navegadores pintan, y ademas puede contener
    `<script>`. Servido desde el dominio del backend se ejecutaria con su origen.
    Dejarlo fuera de la lista de formatos admitidos no es una omision, es la
    decision.
  */
  it('un SVG valido se rechaza aunque sea una imagen de verdad', () => {
    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );

    expect(tipoRealDe(svg)).toBeNull();
    expect(() => ImagenDeServicio.crear(svg)).toThrow(ValorInvalidoError);
  });

  it('un archivo mas corto que la firma no revienta: devuelve null', () => {
    for (const n of [0, 1, 2, 3, 7, 11]) {
      expect(tipoRealDe(new Uint8Array(n))).toBeNull();
    }
  });

  /*
    EL PREFIJO PARCIAL. Un archivo que empieza como PNG pero se corta antes de
    completar la firma no es un PNG. Sin la comprobacion de longitud dentro de
    `empiezaCon`, comparar contra `undefined` daria falsos negativos silenciosos.
  */
  it('una firma de PNG incompleta no cuenta como PNG', () => {
    expect(tipoRealDe(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

// ---------------------------------------------- el MIME declarado por el cliente

describe('mimeDeclaradoEsAdmisible — filtro de puerta, no garantia', () => {
  it.each(MIMES_ADMITIDOS)('admite %s', (mime) => {
    expect(mimeDeclaradoEsAdmisible(mime)).toBe(true);
  });

  /*
    `image/jpg` NO EXISTE como tipo registrado —el correcto es `image/jpeg`— pero
    lo envian clientes reales. Se admite en la DECLARACION porque rechazarlo daria
    un 400 a un archivo valido; lo que decide es la firma.
  */
  it('admite el incorrecto pero comun image/jpg', () => {
    expect(mimeDeclaradoEsAdmisible('image/jpg')).toBe(true);
  });

  it('tolera parametros y mayusculas, que algunos clientes envian', () => {
    expect(mimeDeclaradoEsAdmisible('image/png; charset=binary')).toBe(true);
    expect(mimeDeclaradoEsAdmisible('IMAGE/PNG')).toBe(true);
    expect(mimeDeclaradoEsAdmisible('  image/webp  ')).toBe(true);
  });

  it.each([
    'application/pdf',
    'image/svg+xml',
    'image/gif',
    'text/html',
    'application/octet-stream',
    '',
  ])('rechaza %s', (mime) => {
    expect(mimeDeclaradoEsAdmisible(mime)).toBe(false);
  });

  it('rechaza la ausencia de tipo', () => {
    expect(mimeDeclaradoEsAdmisible(undefined)).toBe(false);
  });

  /*
    LA PRUEBA QUE EXPLICA POR QUE ESTA FUNCION NO BASTA.

    Un ejecutable declarado `image/png` pasa este filtro —es lo unico que multer
    puede ver— y es la firma la que lo detiene. Las dos comprobaciones hacen falta
    y hacen cosas distintas: esta ahorra leer el cuerpo, la otra protege.
  */
  it('un ejecutable declarado como PNG pasa este filtro, y la firma lo para', () => {
    const exe = conCuerpo([0x4d, 0x5a, 0x90, 0x00]);

    expect(mimeDeclaradoEsAdmisible('image/png')).toBe(true);
    expect(tipoRealDe(exe)).toBeNull();
    expect(() => ImagenDeServicio.crear(exe)).toThrow(ValorInvalidoError);
  });
});

// ----------------------------------------------------- ImagenDeServicio

describe('ImagenDeServicio — construccion y nombre en disco', () => {
  it('se construye con los tres formatos admitidos', () => {
    expect(ImagenDeServicio.crear(PNG).formato).toBe(FormatoDeImagen.PNG);
    expect(ImagenDeServicio.crear(JPEG).formato).toBe(FormatoDeImagen.JPEG);
    expect(ImagenDeServicio.crear(WEBP).formato).toBe(FormatoDeImagen.WEBP);
  });

  it('conserva el tamano real en bytes', () => {
    expect(ImagenDeServicio.crear(conCuerpo([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 1024)).tamanoBytes).toBe(1024);
  });

  it('rechaza un archivo vacio o demasiado pequeno', () => {
    expect(() => ImagenDeServicio.crear(new Uint8Array(0))).toThrow(
      ValorInvalidoError,
    );
    expect(() =>
      ImagenDeServicio.crear(new Uint8Array(TAMANO_MINIMO_BYTES - 1)),
    ).toThrow(ValorInvalidoError);
  });

  it('rechaza un archivo por encima del tope, aunque sea un PNG valido', () => {
    const enorme = conCuerpo(
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      TAMANO_MAXIMO_BYTES + 1,
    );

    expect(() => ImagenDeServicio.crear(enorme)).toThrow(ValorInvalidoError);
  });

  it('acepta exactamente el tope', () => {
    const justo = conCuerpo(
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      TAMANO_MAXIMO_BYTES,
    );

    expect(ImagenDeServicio.crear(justo).tamanoBytes).toBe(TAMANO_MAXIMO_BYTES);
  });

  it('el mensaje de error nombra los formatos, para que el usuario sepa que convertir', () => {
    expect(() => ImagenDeServicio.crear(conCuerpo([0x25, 0x50, 0x44, 0x46]))).toThrow(
      /PNG, JPEG y WebP/u,
    );
  });

  /*
    LA EXTENSION SALE DE LA FIRMA, NO DE LO DECLARADO. Un archivo cuyos bytes son
    WebP se guarda `.webp` aunque el cliente dijera `image/png`: guardarlo `.png`
    produciria una imagen que algunos navegadores no pintan.
  */
  it('la extension la decide la firma', () => {
    expect(ImagenDeServicio.crear(WEBP).nombreDeArchivo(UUID)).toBe(`${UUID}.webp`);
    expect(ImagenDeServicio.crear(PNG).nombreDeArchivo(UUID)).toBe(`${UUID}.png`);
    expect(ImagenDeServicio.crear(JPEG).nombreDeArchivo(UUID)).toBe(`${UUID}.jpg`);
  });

  it('cada formato tiene una extension canonica', () => {
    expect(extensionDe(FormatoDeImagen.PNG)).toBe('.png');
    expect(extensionDe(FormatoDeImagen.JPEG)).toBe('.jpg');
    expect(extensionDe(FormatoDeImagen.WEBP)).toBe('.webp');
  });

  /*
    LA DEFENSA CONTRA EL RECORRIDO DE RUTAS, en su primera capa.

    El nombre con el que se escribe en disco solo puede ser `<uuid><ext>`. Un
    nombre recibido del cliente —y `../../.env` es un nombre valido dentro de un
    multipart— no puede llegar a construirse.
  */
  it.each([
    '../../.env',
    '../../../etc/passwd',
    'C:\\Windows\\System32\\x',
    'imagen.png',
    'no-es-uuid',
    '',
    '3f2504e0-4f89-41d3-9a0c-0305e82c3301/../x',
  ])('rechaza «%s» como identificador: exige un UUID', (identificador) => {
    expect(() => ImagenDeServicio.crear(PNG).nombreDeArchivo(identificador)).toThrow(
      ValorInvalidoError,
    );
  });

  it('el nombre generado nunca contiene separadores de ruta', () => {
    const nombre = ImagenDeServicio.crear(PNG).nombreDeArchivo(UUID);

    expect(nombre).not.toContain('/');
    expect(nombre).not.toContain('\\');
    expect(nombre).not.toContain('..');
  });
});

// --------------------------------------------------------- la entidad

describe('ServicioPortal — los textos de la vitrina', () => {
  const base = {
    id: UUID,
    titulo: 'Ortodoncia',
    descripcionCorta: 'Alineamos tu mordida.',
    descripcionLarga: 'Texto largo para el modal.',
    imagenUrl: null,
    orden: 0,
    activo: true,
    creadoEn: new Date('2026-10-06T12:00:00.000Z'),
    actualizadoEn: new Date('2026-10-06T12:00:00.000Z'),
  };

  it('se construye con datos validos', () => {
    const servicio = ServicioPortal.crear(base);

    expect(servicio.titulo).toBe('Ortodoncia');
    expect(servicio.esVisible()).toBe(true);
    expect(servicio.tieneImagen()).toBe(false);
  });

  it('un servicio despublicado no es visible', () => {
    expect(ServicioPortal.crear({ ...base, activo: false }).esVisible()).toBe(false);
  });

  it('detecta si tiene imagen', () => {
    expect(
      ServicioPortal.crear({ ...base, imagenUrl: '/uploads/servicios/x.png' }).tieneImagen(),
    ).toBe(true);
    // Cadena vacia cuenta como SIN imagen: pintaria un hueco roto en la tarjeta.
    expect(ServicioPortal.crear({ ...base, imagenUrl: '' }).tieneImagen()).toBe(false);
  });

  it('rechaza un id que no es UUID', () => {
    expect(() => ServicioPortal.crear({ ...base, id: 'x' })).toThrow(ValorInvalidoError);
  });

  /*
    SE RECORTA ANTES DE MEDIR, en los dos sentidos: un texto de solo espacios esta
    vacio, y uno que excede por un espacio final cabe.
  */
  it('un texto de solo espacios cuenta como vacio', () => {
    for (const campo of ['titulo', 'descripcionCorta', 'descripcionLarga'] as const) {
      expect(() => ServicioPortal.exigirTextos({ [campo]: '   ' })).toThrow(
        ValorInvalidoError,
      );
    }
  });

  it('un titulo que excede solo por espacios al final se acepta', () => {
    const justo = 'a'.repeat(LIMITES.TITULO);

    expect(() => ServicioPortal.exigirTextos({ titulo: `${justo}   ` })).not.toThrow();
    expect(() => ServicioPortal.exigirTextos({ titulo: `${justo}a` })).toThrow(
      ValorInvalidoError,
    );
  });

  it.each([
    ['titulo', LIMITES.TITULO],
    ['descripcionCorta', LIMITES.DESCRIPCION_CORTA],
    ['descripcionLarga', LIMITES.DESCRIPCION_LARGA],
  ] as const)('%s respeta su limite de %i caracteres', (campo, limite) => {
    expect(() =>
      ServicioPortal.exigirTextos({ [campo]: 'a'.repeat(limite) }),
    ).not.toThrow();
    expect(() =>
      ServicioPortal.exigirTextos({ [campo]: 'a'.repeat(limite + 1) }),
    ).toThrow(ValorInvalidoError);
  });

  /*
    `undefined` SIGNIFICA «NO TOCAR», y es lo que hace posible la edicion parcial.
    Si se validara como vacio, un PATCH que solo cambia el orden fallaria pidiendo
    un titulo.
  */
  it('un campo ausente no se valida: es una modificacion parcial', () => {
    expect(() => ServicioPortal.exigirTextos({})).not.toThrow();
    expect(() => ServicioPortal.exigirTextos({ titulo: 'Solo esto' })).not.toThrow();
  });

  it.each([-1, 1.5, Number.NaN, LIMITES.ORDEN + 1])(
    'rechaza el orden %s',
    (orden) => {
      expect(() => ServicioPortal.exigirOrden(orden)).toThrow(ValorInvalidoError);
    },
  );

  it('acepta el orden en sus extremos y su ausencia', () => {
    expect(() => ServicioPortal.exigirOrden(0)).not.toThrow();
    expect(() => ServicioPortal.exigirOrden(LIMITES.ORDEN)).not.toThrow();
    expect(() => ServicioPortal.exigirOrden(undefined)).not.toThrow();
  });

  /*
    `reconstituir` NO VALIDA, y hace falta que no lo haga: una fila escrita cuando
    el limite de la descripcion larga era otro tiene que poder leerse, o endurecer
    una regla volveria ilegible —e imposible de corregir— el contenido publicado.
  */
  it('reconstituir mapea una fila que ya existe, sin revalidar', () => {
    const servicio = ServicioPortal.reconstituir({
      ...base,
      id: 'no-es-uuid',
      titulo: 'a'.repeat(500),
    });

    expect(servicio.titulo.length).toBe(500);
  });
});
