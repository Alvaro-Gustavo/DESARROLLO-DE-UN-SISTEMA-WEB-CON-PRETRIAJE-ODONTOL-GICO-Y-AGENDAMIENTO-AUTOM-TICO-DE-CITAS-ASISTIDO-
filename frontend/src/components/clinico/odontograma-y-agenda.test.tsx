import { fireEvent, render, screen, within } from '@testing-library/react';

import { BloqueDeCita } from '@/components/agenda/bloque-de-cita';
import { TarjetaTratamiento } from '@/components/tratamientos/tarjeta-tratamiento';
import type {
  CitaRespuesta,
  OdontogramaDeConsultaRespuesta,
  PiezaVigenteRespuesta,
} from '@/types/api';

import { OdontogramaFdi } from './odontograma-fdi';

/*
  QUE SE PRUEBA, en tres piezas de esta rama:

    1. El odontograma de UNA consulta se pinta con el mismo componente que el
       consolidado, y su leyenda resalta un estado sin cambiar nada.
    2. La tarjeta del catalogo pinta la portada cuando la hay, y un relleno de
       marca —no una imagen rota— cuando no.
    3. En la agenda del odontologo no aparece «Confirmar pago»: ese boton es de
       recepcion y el backend se lo rechazaria.
*/

const pieza = (
  numeroPieza: number,
  estado: PiezaVigenteRespuesta['estado'],
): PiezaVigenteRespuesta => ({
  numeroPieza,
  cuadrante: Math.trunc(numeroPieza / 10),
  estado,
  observacion: null,
  registradoEn: '2026-10-09T14:00:00.000Z',
  fichaClinicaId: '6f1a0f3e-0000-4000-8000-0000000000f1',
  ausente: estado === 'AUSENTE',
  requiereTratamiento: estado === 'CARIES',
});

const CONSULTA: OdontogramaDeConsultaRespuesta = {
  piezasRegistradas: 2,
  piezasAusentes: 0,
  piezasQueRequierenTratamiento: 1,
  anotaciones: 2,
  piezas: [pieza(26, 'CARIES'), pieza(36, 'ENDODONCIA')],
};

describe('OdontogramaFdi — odontograma de una consulta', () => {
  it('pinta el estado de las piezas anotadas y "sin registro" en el resto', () => {
    render(
      <OdontogramaFdi
        odontograma={CONSULTA}
        seleccionada={undefined}
        onSeleccionar={() => undefined}
        rotuloRegistradas="Piezas anotadas"
      />,
    );

    expect(screen.getByLabelText(/^26, .*caries$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^36, .*endodoncia$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^11, .*sin registro$/i)).toBeInTheDocument();
    expect(screen.getByText('Piezas anotadas')).toBeInTheDocument();
  });

  it('la leyenda resalta un estado y atenua las demas piezas; otro clic lo quita', () => {
    render(
      <OdontogramaFdi
        odontograma={CONSULTA}
        seleccionada={undefined}
        onSeleccionar={() => undefined}
      />,
    );

    const caries = screen.getByRole('button', { name: 'Caries' });
    fireEvent.click(caries);

    expect(caries).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/^26, /).className).not.toMatch(/opacity-25/);
    expect(screen.getByLabelText(/^36, /).className).toMatch(/opacity-25/);

    fireEvent.click(caries);
    expect(caries).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText(/^36, /).className).not.toMatch(/opacity-25/);
  });
});

describe('TarjetaTratamiento — portada', () => {
  const base = {
    id: '6f1a0f3e-0000-4000-8000-0000000000a1',
    doctorId: '6f1a0f3e-0000-4000-8000-0000000000a2',
    nombre: 'Endodoncia',
    precioBase: '450.00',
    duracionMinutos: 90,
    activo: true,
    descripcion: null,
  };

  it('con portada, la imagen va arriba con un texto alternativo propio', () => {
    render(
      <ul>
        <TarjetaTratamiento
          tratamiento={{
            ...base,
            imagenUrl:
              '/uploads/tratamientos/6f1a0f3e-0000-4000-8000-0000000000a3.png',
          }}
          onEditar={() => undefined}
          onCambiarOferta={() => undefined}
        />
      </ul>,
    );

    const imagen = screen.getByAltText('Portada de Endodoncia');
    expect(imagen.getAttribute('src')).toContain('/uploads/tratamientos/');
  });

  it('sin portada no hay <img> rota: hay un relleno decorativo', () => {
    const { container } = render(
      <ul>
        <TarjetaTratamiento
          tratamiento={{ ...base, imagenUrl: null }}
          onEditar={() => undefined}
          onCambiarOferta={() => undefined}
        />
      </ul>,
    );

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Endodoncia')).toBeInTheDocument();
  });
});

describe('BloqueDeCita — quien confirma cobros', () => {
  const RESERVADA: CitaRespuesta = {
    id: '6f1a0f3e-0000-4000-8000-000000000001',
    pacienteId: '6f1a0f3e-0000-4000-8000-000000000002',
    doctorId: '6f1a0f3e-0000-4000-8000-000000000003',
    tipoTratamientoId: '6f1a0f3e-0000-4000-8000-000000000004',
    fechaHoraInicio: '2026-10-07T14:00:00.000Z',
    fechaHoraFin: '2026-10-07T15:30:00.000Z',
    duracionMinutos: 90,
    estado: 'RESERVADA',
    transicionesPermitidas: ['AGENDADA', 'EXPIRADA', 'CANCELADA'],
    ocupaAgenda: true,
    reservaExpiraEn: '2026-10-06T18:00:00.000Z',
    creadoPor: '6f1a0f3e-0000-4000-8000-000000000005',
    creadoEn: '2026-10-05T18:00:00.000Z',
  };

  const montar = (onConfirmarPago?: (cita: CitaRespuesta) => void) =>
    render(
      <ul>
        <BloqueDeCita
          cita={RESERVADA}
          nombrePaciente="Maria"
          nombreTratamiento="Endodoncia"
          onCambiarEstado={() => undefined}
          onConfirmarPago={onConfirmarPago}
          cambiando={false}
        />
      </ul>,
    );

  it('recepcion (con manejador) ve «Confirmar pago»', () => {
    montar(() => undefined);
    expect(
      screen.getByRole('button', { name: 'Confirmar pago' }),
    ).toBeInTheDocument();
  });

  it('el odontologo (sin manejador) no lo ve, y conserva el resto de acciones', () => {
    const { container } = montar(undefined);

    expect(screen.queryByRole('button', { name: 'Confirmar pago' })).toBeNull();
    expect(
      within(container).getByRole('button', { name: /cancelar/i }),
    ).toBeInTheDocument();
  });
});
