import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { Dinero } from '../../../shared/domain/value-objects/dinero.vo';
import {
  DESCRIPCION_TRATAMIENTO_MAXIMA,
  TipoTratamiento,
  normalizarDescripcion,
} from './entities/tipo-tratamiento.entity';
import { DuracionTratamiento } from './value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from './value-objects/nombre-tratamiento.vo';

/*
  QUE SE PRUEBA: la descripcion que el paciente lee en «Ver detalles» al
  reservar. Vacia es NULL, el tope se aplica en el dominio, y editarla no toca
  el resto de la linea del catalogo.
*/

const tratamiento = (descripcion: string | null) =>
  TipoTratamiento.reconstituir({
    id: '6f1a0f3e-0000-4000-8000-000000000001',
    doctorId: '6f1a0f3e-0000-4000-8000-000000000002',
    nombre: NombreTratamiento.desdePersistencia('Endodoncia'),
    precioBase: Dinero.desdeCadenaDecimal('600.00'),
    duracion: DuracionTratamiento.desdePersistencia(60),
    activo: true,
    descripcion,
  });

describe('Descripcion del tratamiento', () => {
  it.each([[undefined], [null], [''], ['   ']])(
    '%p se guarda como null',
    (texto) => {
      expect(normalizarDescripcion(texto)).toBeNull();
    },
  );

  it('se recorta', () => {
    expect(normalizarDescripcion('  Tratamiento de conductos.  ')).toBe(
      'Tratamiento de conductos.',
    );
  });

  it('por encima del tope es un error de dominio', () => {
    expect(() =>
      normalizarDescripcion('x'.repeat(DESCRIPCION_TRATAMIENTO_MAXIMA + 1)),
    ).toThrow(ValorInvalidoError);
  });

  it('actualizar solo la descripcion conserva el resto', () => {
    const nuevo = tratamiento(null).actualizar({ descripcion: 'Nueva.' });

    expect(nuevo.descripcion).toBe('Nueva.');
    expect(nuevo.precioBase.aCadenaDecimal()).toBe('600.00');
  });

  it('null la borra; la misma descripcion no es un cambio', () => {
    const conTexto = tratamiento('Texto.');

    expect(conTexto.actualizar({ descripcion: null }).descripcion).toBeNull();
    expect(conTexto.actualizar({ descripcion: ' Texto. ' })).toBe(conTexto);
  });
});
