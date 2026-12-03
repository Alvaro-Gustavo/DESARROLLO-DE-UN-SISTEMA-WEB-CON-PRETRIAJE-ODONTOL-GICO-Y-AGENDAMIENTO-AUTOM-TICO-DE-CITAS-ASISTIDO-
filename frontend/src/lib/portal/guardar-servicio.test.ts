import {
  guardarServicio,
  type OperacionesDelPortal,
} from './guardar-servicio';
import type { GuardarServicioPortal, ServicioPortalRespuesta } from '@/types/api';

/*
  QUE SE PRUEBA: el ORDEN de las llamadas y lo que queda en el servidor cuando
  una falla a mitad. Es lo unico que esta orquestacion decide; las llamadas en si
  ya las cubren el backend y `lib/api`.
*/

const DATOS: GuardarServicioPortal = {
  titulo: 'Ortodoncia',
  descripcionCorta: 'Brackets y alineadores.',
  descripcionLarga: 'Tratamiento de 12 a 24 meses.',
  orden: 0,
  activo: true,
};

const ARCHIVO = new File([new Uint8Array([1, 2, 3])], 'foto.webp', {
  type: 'image/webp',
});

function servicio(cambios: Partial<ServicioPortalRespuesta> = {}): ServicioPortalRespuesta {
  return {
    id: 's1',
    titulo: DATOS.titulo,
    descripcionCorta: DATOS.descripcionCorta,
    descripcionLarga: DATOS.descripcionLarga,
    imagenUrl: null,
    orden: 0,
    activo: false,
    ...cambios,
  } as ServicioPortalRespuesta;
}

/** Dobles que registran el orden de las llamadas. */
function operaciones(falla: Partial<Record<keyof OperacionesDelPortal, boolean>> = {}) {
  const llamadas: string[] = [];
  const responder = <T,>(nombre: keyof OperacionesDelPortal, valor: T) => {
    llamadas.push(nombre);
    return falla[nombre] ? Promise.reject(new Error(nombre)) : Promise.resolve(valor);
  };

  const ops: OperacionesDelPortal = {
    crear: jest.fn((cuerpo) => responder('crear', servicio({ activo: cuerpo.activo ?? true }))),
    actualizar: jest.fn((_id, cambios) =>
      responder('actualizar', servicio({ activo: cambios.activo ?? false, imagenUrl: '/u/a.webp' })),
    ),
    subirImagen: jest.fn(() => responder('subirImagen', servicio({ imagenUrl: '/u/a.webp' }))),
    quitarImagen: jest.fn(() => responder('quitarImagen', servicio())),
  };

  return { ops, llamadas };
}

describe('guardarServicio — alta', () => {
  it('sin imagen es una sola llamada, con el `activo` que se pidio', async () => {
    const { ops, llamadas } = operaciones();

    const r = await guardarServicio(ops, null, DATOS, { tipo: 'conservar' });

    expect(llamadas).toEqual(['crear']);
    expect(ops.crear).toHaveBeenCalledWith(DATOS);
    expect(r.estado).toBe('completo');
  });

  it('con imagen: crea como BORRADOR, sube la imagen y publica al final', async () => {
    const { ops, llamadas } = operaciones();

    const r = await guardarServicio(ops, null, DATOS, { tipo: 'subir', archivo: ARCHIVO });

    expect(llamadas).toEqual(['crear', 'subirImagen', 'actualizar']);
    expect(ops.crear).toHaveBeenCalledWith({ ...DATOS, activo: false });
    expect(ops.subirImagen).toHaveBeenCalledWith('s1', ARCHIVO);
    expect(ops.actualizar).toHaveBeenCalledWith('s1', { activo: true });
    expect(r).toMatchObject({ estado: 'completo', servicio: { activo: true } });
  });

  it('con imagen y como borrador: no hay tercera llamada', async () => {
    const { ops, llamadas } = operaciones();

    await guardarServicio(ops, null, { ...DATOS, activo: false }, { tipo: 'subir', archivo: ARCHIVO });

    expect(llamadas).toEqual(['crear', 'subirImagen']);
  });

  it('si la imagen falla, el servicio queda como borrador INVISIBLE y se devuelve para editarlo', async () => {
    const { ops, llamadas } = operaciones({ subirImagen: true });

    const r = await guardarServicio(ops, null, DATOS, { tipo: 'subir', archivo: ARCHIVO });

    // Nunca se publico: el portal no llego a ver una tarjeta sin su foto.
    expect(llamadas).toEqual(['crear', 'subirImagen']);
    expect(r).toMatchObject({ estado: 'parcial', paso: 'imagen', servicio: { id: 's1', activo: false } });
  });

  it('si falla la publicacion, se informa ese paso y no el de la imagen', async () => {
    const { ops } = operaciones({ actualizar: true });

    const r = await guardarServicio(ops, null, DATOS, { tipo: 'subir', archivo: ARCHIVO });

    expect(r).toMatchObject({ estado: 'parcial', paso: 'publicacion' });
  });

  it('si falla el alta no se sube nada y el error se propaga: no se guardo nada', async () => {
    const { ops, llamadas } = operaciones({ crear: true });

    await expect(
      guardarServicio(ops, null, DATOS, { tipo: 'subir', archivo: ARCHIVO }),
    ).rejects.toThrow('crear');
    expect(llamadas).toEqual(['crear']);
  });
});

describe('guardarServicio — edicion', () => {
  it('texto primero, imagen despues, sobre el MISMO id', async () => {
    const { ops, llamadas } = operaciones();

    await guardarServicio(ops, 's9', DATOS, { tipo: 'subir', archivo: ARCHIVO });

    expect(llamadas).toEqual(['actualizar', 'subirImagen']);
    expect(ops.actualizar).toHaveBeenCalledWith('s9', DATOS);
    expect(ops.subirImagen).toHaveBeenCalledWith('s9', ARCHIVO);
    expect(ops.crear).not.toHaveBeenCalled();
  });

  it('quitar la imagen usa su propia llamada', async () => {
    const { ops, llamadas } = operaciones();

    await guardarServicio(ops, 's9', DATOS, { tipo: 'quitar' });

    expect(llamadas).toEqual(['actualizar', 'quitarImagen']);
  });

  it('conservar la imagen no la toca', async () => {
    const { ops, llamadas } = operaciones();

    await guardarServicio(ops, 's9', DATOS, { tipo: 'conservar' });

    expect(llamadas).toEqual(['actualizar']);
  });

  it('un fallo de imagen en la edicion deja el texto guardado y lo dice', async () => {
    const { ops } = operaciones({ subirImagen: true });

    const r = await guardarServicio(ops, 's9', DATOS, { tipo: 'subir', archivo: ARCHIVO });

    expect(r).toMatchObject({ estado: 'parcial', paso: 'imagen' });
  });
});
