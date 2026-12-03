import {
  OdontogramaPieza,
  odontogramaDeLaConsulta,
} from './entities/odontograma-pieza.entity';
import { EstadoPieza } from './value-objects/estado-pieza.vo';
import { NumeroPieza } from './value-objects/numero-pieza.vo';

/*
  QUE SE PRUEBA: que el odontograma de una consulta es SOLO lo que se anoto en
  esa ficha, y que dentro de ella gana la ultima anotacion de cada pieza. Si
  esta reduccion mezclara fichas, la linea de tiempo del historial pintaria en
  una consulta antigua lo que se observo meses despues.
*/

const FICHA = '11111111-1111-4111-8111-111111111111';
const OTRA_FICHA = '22222222-2222-4222-8222-222222222222';
const DOCTOR = '33333333-3333-4333-8333-333333333333';

let secuencia = 0;
const anotacion = (
  numero: number,
  estado: EstadoPieza,
  minuto: number,
  ficha: string = FICHA,
  id?: string,
): OdontogramaPieza => {
  secuencia += 1;
  return OdontogramaPieza.reconstituir({
    id: id ?? `00000000-0000-4000-8000-${String(secuencia).padStart(12, '0')}`,
    fichaClinicaId: ficha,
    numeroPieza: NumeroPieza.crear(numero),
    estado,
    observacion: null,
    registradoEn: new Date(Date.UTC(2026, 9, 9, 10, minuto)),
  });
};

describe('odontogramaDeLaConsulta — la radiografia de UNA ficha', () => {
  const ficha = { id: FICHA, doctorId: DOCTOR };

  it('solo entran las piezas de esa ficha', () => {
    const resultado = odontogramaDeLaConsulta(ficha, [
      anotacion(16, EstadoPieza.CARIES, 0),
      anotacion(21, EstadoPieza.AUSENTE, 1, OTRA_FICHA),
    ]);

    expect(resultado.map((p) => p.numeroPieza.valor)).toEqual([16]);
  });

  it('una pieza anotada dos veces queda con la ULTIMA anotacion', () => {
    const resultado = odontogramaDeLaConsulta(ficha, [
      anotacion(16, EstadoPieza.OBTURADA, 30),
      anotacion(16, EstadoPieza.CARIES, 0),
    ]);

    expect(resultado).toHaveLength(1);
    expect(resultado[0].estado).toBe(EstadoPieza.OBTURADA);
  });

  it('con el mismo instante desempata por id, siempre igual', () => {
    const a = anotacion(
      11,
      EstadoPieza.CARIES,
      5,
      FICHA,
      'aaaaaaaa-0000-4000-8000-000000000000',
    );
    const b = anotacion(
      11,
      EstadoPieza.CORONA,
      5,
      FICHA,
      'bbbbbbbb-0000-4000-8000-000000000000',
    );

    expect(odontogramaDeLaConsulta(ficha, [a, b])[0].estado).toBe(
      EstadoPieza.CORONA,
    );
    expect(odontogramaDeLaConsulta(ficha, [b, a])[0].estado).toBe(
      EstadoPieza.CORONA,
    );
  });

  it('ordena por numero FDI y hereda el doctor de la ficha', () => {
    const resultado = odontogramaDeLaConsulta(ficha, [
      anotacion(48, EstadoPieza.EXTRACCION_INDICADA, 0),
      anotacion(11, EstadoPieza.SANA, 1),
    ]);

    expect(resultado.map((p) => p.numeroPieza.valor)).toEqual([11, 48]);
    expect(resultado.every((p) => p.doctorId === DOCTOR)).toBe(true);
  });

  it('una consulta sin anotaciones da un odontograma vacio, no un error', () => {
    expect(odontogramaDeLaConsulta(ficha, [])).toEqual([]);
  });
});
