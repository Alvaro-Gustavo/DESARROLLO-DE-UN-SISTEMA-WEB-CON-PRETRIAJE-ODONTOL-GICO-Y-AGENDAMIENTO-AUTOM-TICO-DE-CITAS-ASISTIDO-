import {
  guardarPerfilPublico,
  type OperacionesDelPerfil,
} from './guardar-perfil';
import type { DoctorRespuesta } from '@/types/api';

/*
  QUE SE PRUEBA: el orden del guardado del perfil publico —texto, despues foto—
  y que un fallo de la foto no se trague el texto ya guardado.
*/

const PERFIL: DoctorRespuesta = {
  id: '6f1a0f3e-0000-4000-8000-000000000001',
  usuarioId: '6f1a0f3e-0000-4000-8000-000000000002',
  especialidad: 'ENDODONCIA',
  numeroColegiatura: 'COL-1',
  creadoEn: '2026-10-01T00:00:00.000Z',
  nombrePublico: 'Dra. Ana',
  descripcionCorta: 'Endodoncista',
  fotoUrl: null,
};

function operaciones(fallaLaFoto = false) {
  const llamadas: string[] = [];
  const ops: OperacionesDelPerfil = {
    actualizarTexto: () => {
      llamadas.push('texto');
      return Promise.resolve(PERFIL);
    },
    subirFoto: () => {
      llamadas.push('foto');
      return fallaLaFoto
        ? Promise.reject(new Error('disco lleno'))
        : Promise.resolve({ ...PERFIL, fotoUrl: '/uploads/doctores/x.png' });
    },
    quitarFoto: () => {
      llamadas.push('quitar');
      return Promise.resolve(PERFIL);
    },
  };
  return { ops, llamadas };
}

const archivo = new File([new Uint8Array(8)], 'retrato.png', {
  type: 'image/png',
});

describe('guardarPerfilPublico', () => {
  it('guarda el texto ANTES de subir la foto', async () => {
    const { ops, llamadas } = operaciones();

    const r = await guardarPerfilPublico(
      ops,
      { descripcionCorta: 'x' },
      {
        tipo: 'subir',
        archivo,
      },
    );

    expect(llamadas).toEqual(['texto', 'foto']);
    expect(r).toMatchObject({
      estado: 'completo',
      perfil: { fotoUrl: '/uploads/doctores/x.png' },
    });
  });

  it('sin cambio de foto solo envia el texto', async () => {
    const { ops, llamadas } = operaciones();

    await guardarPerfilPublico(ops, {}, { tipo: 'conservar' });

    expect(llamadas).toEqual(['texto']);
  });

  it('si la foto falla, el resultado es parcial y conserva el texto guardado', async () => {
    const { ops } = operaciones(true);

    const r = await guardarPerfilPublico(ops, {}, { tipo: 'subir', archivo });

    expect(r.estado).toBe('parcial');
    expect(r.perfil.nombrePublico).toBe('Dra. Ana');
  });

  it('si el texto falla, no se intenta la foto', async () => {
    const { ops, llamadas } = operaciones();
    ops.actualizarTexto = () => Promise.reject(new Error('400'));

    await expect(
      guardarPerfilPublico(ops, {}, { tipo: 'subir', archivo }),
    ).rejects.toThrow('400');
    expect(llamadas).toEqual([]);
  });
});
