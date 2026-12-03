import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { claves } from '@/lib/query/claves';
import type { DoctorRespuesta } from '@/types/api';

import { EditorDePerfilPublico } from './editor-de-perfil-publico';

/*
  QUE SE PRUEBA: que la vista previa del CMS del odontologo es EN VIVO. Lo que se
  escribe a la izquierda aparece, sin guardar, en la tarjeta publica de la
  derecha —el mismo componente que pinta la pagina de inicio—.

  El perfil se siembra en la cache (staleTime infinito): no hay red.
*/

const PERFIL: DoctorRespuesta = {
  id: '6f1a0f3e-0000-4000-8000-000000000001',
  usuarioId: '6f1a0f3e-0000-4000-8000-000000000002',
  especialidad: 'ODONTOLOGIA_GENERAL',
  numeroColegiatura: 'COL-1',
  creadoEn: '2026-10-01T00:00:00.000Z',
  nombrePublico: null,
  descripcionCorta: null,
  fotoUrl: null,
};

function montar() {
  const cliente = new QueryClient();
  cliente.setQueryData(claves.miPerfilDoctor, PERFIL);
  return render(
    <QueryClientProvider client={cliente}>
      <EditorDePerfilPublico />
    </QueryClientProvider>,
  );
}

const vistaPrevia = () =>
  screen.getByText('Asi le veran en la pagina de inicio')
    .nextElementSibling as HTMLElement;

describe('EditorDePerfilPublico — vista previa en vivo', () => {
  it('sin perfil redactado, la tarjeta muestra la especialidad', () => {
    montar();

    expect(
      within(vistaPrevia()).getByText('Especialista en Odontologia general'),
    ).toBeInTheDocument();
  });

  it('lo que se escribe aparece en la tarjeta antes de guardar', () => {
    montar();

    fireEvent.change(screen.getByLabelText('Nombre con el que se presenta'), {
      target: { value: 'Dr. Luis Paz' },
    });
    fireEvent.change(screen.getByLabelText('Descripcion corta'), {
      target: { value: 'Atiende a ninos y adultos.' },
    });

    const tarjeta = within(vistaPrevia());
    expect(tarjeta.getByText('Dr. Luis Paz')).toBeInTheDocument();
    expect(tarjeta.getByText('Atiende a ninos y adultos.')).toBeInTheDocument();
  });

  it('el contador marca el exceso y guardar no envia nada', () => {
    montar();

    fireEvent.change(screen.getByLabelText('Descripcion corta'), {
      target: { value: 'x'.repeat(281) },
    });
    expect(screen.getByText('281 / 280')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/280 caracteres/);
  });
});
