import {
  LIMITES_DEL_SERVICIO,
  TAMANO_MAXIMO_BYTES,
  TIPOS_ACEPTADOS,
  problemaConElArchivo,
  validarServicio,
} from './servicio-portal';

/*
  PRUEBAS DE LA VALIDACION DEL GESTOR DE CONTENIDOS.

  Lo que justifica que exista esta capa: el backend rechaza el texto que excede
  con un 400 cuyo mensaje `AllExceptionsFilter` sustituye por «Solicitud
  invalida». Recepcion no puede saber que recortar. Estas funciones producen el
  unico mensaje accionable, asi que si se equivocan el usuario queda atascado sin
  entender por que.
*/

const valido = {
  titulo: 'Ortodoncia',
  corta: 'Alineamos tus dientes con brackets y seguimiento.',
  larga: 'Texto extenso para la ventana modal del portal.',
  orden: '0',
};

describe('validarServicio — los campos obligatorios', () => {
  it('un borrador correcto no produce problemas', () => {
    expect(validarServicio(valido)).toEqual([]);
  });

  it.each(['titulo', 'corta', 'larga'] as const)(
    'exige %s',
    (campo) => {
      expect(validarServicio({ ...valido, [campo]: '' })).toHaveLength(1);
    },
  );

  /*
    UN TEXTO DE SOLO ESPACIOS ESTA VACIO. El CHECK de la columna usa `btrim`, asi
    que si esta capa lo aceptara el usuario recibiria un 500 por una restriccion
    del motor en vez de un mensaje.
  */
  it('un texto de solo espacios cuenta como vacio', () => {
    expect(validarServicio({ ...valido, titulo: '    ' })).toHaveLength(1);
  });

  /*
    SE DEVUELVEN TODOS LOS PROBLEMAS, NO EL PRIMERO. Un formulario que corrige de
    uno en uno obliga a tantos envios como campos mal rellenados.
  */
  it('informa de los tres campos a la vez si los tres faltan', () => {
    expect(
      validarServicio({ titulo: '', corta: '', larga: '', orden: '0' }),
    ).toHaveLength(3);
  });
});

describe('validarServicio — los limites de longitud', () => {
  it.each([
    ['titulo', LIMITES_DEL_SERVICIO.TITULO],
    ['corta', LIMITES_DEL_SERVICIO.CORTA],
    ['larga', LIMITES_DEL_SERVICIO.LARGA],
  ] as const)('%s acepta exactamente %i caracteres', (campo, limite) => {
    expect(
      validarServicio({ ...valido, [campo]: 'a'.repeat(limite) }),
    ).toEqual([]);
    expect(
      validarServicio({ ...valido, [campo]: 'a'.repeat(limite + 1) }),
    ).toHaveLength(1);
  });

  /*
    EL MENSAJE DICE CUANTO SOBRA, y es la razon de ser de esta capa: «recorte 37»
    es accionable, «solicitud invalida» no.
  */
  it('el mensaje dice cuantos caracteres hay que recortar', () => {
    const problemas = validarServicio({
      ...valido,
      titulo: 'a'.repeat(LIMITES_DEL_SERVICIO.TITULO + 37),
    });

    expect(problemas[0]).toContain('37');
    expect(problemas[0]).toContain(String(LIMITES_DEL_SERVICIO.TITULO));
  });

  /*
    SE MIDE SOBRE EL TEXTO RECORTADO, igual que el backend: un titulo que excede
    solo por espacios al final cabe en la columna, y rechazarlo seria pedantear
    sobre algo que el usuario no ve.
  */
  it('los espacios al final no cuentan para el limite', () => {
    const justo = 'a'.repeat(LIMITES_DEL_SERVICIO.TITULO);

    expect(validarServicio({ ...valido, titulo: `${justo}     ` })).toEqual([]);
  });
});

describe('validarServicio — la posicion', () => {
  it.each(['0', '1', '9999'])('acepta la posicion %s', (orden) => {
    expect(validarServicio({ ...valido, orden })).toEqual([]);
  });

  it.each(['-1', '1.5', 'abc', '', '  ', '10000', 'Infinity', '12,5'])(
    'rechaza la posicion «%s»',
    (orden) => {
      expect(validarServicio({ ...valido, orden })).toHaveLength(1);
    },
  );

  /*
    SE ACEPTA TODO LO QUE `Number()` RESUELVE A UN ENTERO EN RANGO, incluidas la
    notacion cientifica y la hexadecimal. La prueba lo fija en vez de ignorarlo,
    porque la primera version de este archivo daba por hecho que se rechazaban.

    No es laxitud: `'1e3'` es 1000 y `'0x10'` es 16, los dos enteros validos, y el
    backend coincide — su `@Transform` hace el mismo `Number()`. Rechazarlos aqui
    produciria un mensaje de error sobre un valor que el servidor habria aceptado,
    que es la peor clase de validacion de cliente.

    Lo que si se rechaza es lo que `Number()` convierte en `NaN`, en un decimal o
    en algo fuera de rango.
  */
  it('acepta cualquier notacion que resuelva a un entero en rango', () => {
    expect(validarServicio({ ...valido, orden: '1e3' })).toEqual([]);
    expect(validarServicio({ ...valido, orden: '0x10' })).toEqual([]);

    // Y sigue respetando el techo, sea cual sea la notacion.
    expect(validarServicio({ ...valido, orden: '1e5' })).toHaveLength(1);
  });

  it('el limite coincide con el SMALLINT de la columna', () => {
    expect(LIMITES_DEL_SERVICIO.ORDEN).toBe(9999);
  });
});

describe('problemaConElArchivo — lo que el navegador puede saber', () => {
  const archivo = (bytes: number): File =>
    new File([new Uint8Array(bytes)], 'foto.png', { type: 'image/png' });

  it('un archivo normal no tiene problema', () => {
    expect(problemaConElArchivo(archivo(1024))).toBeNull();
  });

  it('exige que haya archivo', () => {
    expect(problemaConElArchivo(null)).toBe('Elija un archivo.');
  });

  it('rechaza un archivo vacio', () => {
    expect(problemaConElArchivo(archivo(0))).not.toBeNull();
  });

  it('acepta exactamente el tope de 2 MiB', () => {
    expect(problemaConElArchivo(archivo(TAMANO_MAXIMO_BYTES))).toBeNull();
  });

  /*
    RECHAZAR AQUI AHORRA EL VIAJE. Subir 10 MB para recibir un 400 gasta la
    conexion del consultorio y deja al usuario esperando sin motivo.
  */
  it('rechaza por encima del tope y dice el peso real', () => {
    const problema = problemaConElArchivo(archivo(TAMANO_MAXIMO_BYTES + 1));

    expect(problema).not.toBeNull();
    expect(problema).toContain('2 MB');
  });

  /*
    EL `accept` NO ES UNA VALIDACION, y conviene que la prueba lo fije: filtra lo
    que el dialogo del sistema muestra por omision, y el usuario puede cambiarlo a
    «todos los archivos» con un clic. Quien valida de verdad es el servidor,
    leyendo los primeros bytes. Esta funcion NO comprueba el tipo a proposito.
  */
  it('NO comprueba el tipo: eso lo hace el servidor leyendo la firma', () => {
    const pdfDisfrazado = new File([new Uint8Array(1024)], 'doc.pdf', {
      type: 'application/pdf',
    });

    // Pasa esta capa —no es su trabajo— y lo detiene el backend.
    expect(problemaConElArchivo(pdfDisfrazado)).toBeNull();
  });

  it('el accept declara los tres formatos que el backend admite', () => {
    expect(TIPOS_ACEPTADOS).toContain('image/png');
    expect(TIPOS_ACEPTADOS).toContain('image/jpeg');
    expect(TIPOS_ACEPTADOS).toContain('image/webp');
    // Y NO el SVG, que es una imagen pero puede llevar JavaScript.
    expect(TIPOS_ACEPTADOS).not.toContain('svg');
  });
});
