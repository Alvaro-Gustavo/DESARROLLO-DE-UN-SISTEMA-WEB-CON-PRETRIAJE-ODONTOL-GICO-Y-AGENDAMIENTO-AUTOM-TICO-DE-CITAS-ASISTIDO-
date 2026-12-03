import { fireEvent, render, screen } from '@testing-library/react';

import type { TipoTratamientoRespuesta } from '@/types/api';

import { DetalleDeTratamiento } from './detalle-de-tratamiento';

/*
  QUE SE PRUEBA: el modal «Ver detalles» del paso 2 de la reserva. Muestra la
  imagen entera y la descripcion completa, y «Seleccionar este tratamiento»
  elige y cierra.
*/

const TRATAMIENTO: TipoTratamientoRespuesta = {
  id: '6f1a0f3e-0000-4000-8000-000000000001',
  doctorId: '6f1a0f3e-0000-4000-8000-000000000002',
  nombre: 'Cirugia de terceros molares',
  precioBase: '800.00',
  duracionMinutos: 90,
  activo: true,
  imagenUrl: '/uploads/tratamientos/6f1a0f3e-0000-4000-8000-000000000003.png',
  descripcion: 'Extraccion de las muelas del juicio.\nIncluye control a los 7 dias.',
};

function montar(
  tratamiento: TipoTratamientoRespuesta | null,
  elegido = false,
) {
  const onCerrar = jest.fn();
  const onSeleccionar = jest.fn();
  render(
    <DetalleDeTratamiento
      tratamiento={tratamiento}
      elegido={elegido}
      onCerrar={onCerrar}
      onSeleccionar={onSeleccionar}
    />,
  );
  return { onCerrar, onSeleccionar };
}

describe('DetalleDeTratamiento', () => {
  it('cerrado (null) no pinta nada', () => {
    montar(null);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('muestra la imagen grande, el precio, el adelanto y la descripcion completa', () => {
    montar(TRATAMIENTO);

    const dialogo = screen.getByRole('dialog');
    expect(dialogo).toHaveTextContent('Cirugia de terceros molares');
    expect(
      screen.getByAltText('Imagen de Cirugia de terceros molares').getAttribute('src'),
    ).toBe(TRATAMIENTO.imagenUrl);
    expect(dialogo).toHaveTextContent(/Bs 800,00/);
    expect(dialogo).toHaveTextContent(/Adelanto 30%: Bs 240,00/);
    expect(screen.getByText(/Incluye control a los 7 dias/)).toBeInTheDocument();
  });

  it('«Seleccionar este tratamiento» elige y cierra', () => {
    const { onCerrar, onSeleccionar } = montar(TRATAMIENTO);

    fireEvent.click(
      screen.getByRole('button', { name: 'Seleccionar este tratamiento' }),
    );

    expect(onSeleccionar).toHaveBeenCalledWith(TRATAMIENTO);
    expect(onCerrar).toHaveBeenCalled();
  });

  it('sin descripcion lo dice, y si ya esta elegido el boton lo indica', () => {
    montar({ ...TRATAMIENTO, descripcion: null, imagenUrl: null }, true);

    expect(screen.getByText(/aun no publico una descripcion/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    expect(
      screen.getByRole('button', { name: /Tratamiento seleccionado/ }),
    ).toBeDisabled();
  });
});
