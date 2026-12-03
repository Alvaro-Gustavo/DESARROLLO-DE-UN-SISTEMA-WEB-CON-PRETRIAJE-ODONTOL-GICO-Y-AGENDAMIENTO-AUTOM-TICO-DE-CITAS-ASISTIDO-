'use client';

import { Loader2Icon } from 'lucide-react';
import { useId, useState } from 'react';

import { completarMiFicha } from '@/lib/api/padron';
import { mensajeParaUsuario } from '@/lib/http/errores';
import type { PacienteRespuesta } from '@/types/api';

/** La deja el backend al volver de Google con una cuenta nueva. */
export const COOKIE_NOMBRE_SUGERIDO = 'duodent_nombre_sugerido';

const leerNombreSugerido = (): string => {
  if (typeof document === 'undefined') {
    return '';
  }
  const cruda = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${COOKIE_NOMBRE_SUGERIDO}=`));
  return cruda === undefined
    ? ''
    : decodeURIComponent(cruda.slice(COOKIE_NOMBRE_SUGERIDO.length + 1));
};

const olvidarNombreSugerido = (): void => {
  document.cookie = `${COOKIE_NOMBRE_SUGERIDO}=; Max-Age=0; path=/`;
};

/** Hoy en AAAA-MM-DD, como tope del selector de fecha. */
const hoy = (): string => new Date().toISOString().slice(0, 10);

const CLASES_CAMPO =
  'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';

interface Props {
  readonly onCompletada: (ficha: PacienteRespuesta) => void;
}

/**
 * «Complete sus datos»: lo que ve el paciente que entro con Google por primera
 * vez.
 *
 * Google da el nombre y el correo, pero NO la fecha de nacimiento, que la ficha
 * exige —de ella depende la edad, que usan el triaje y la regla de tutores—.
 * Por eso la cuenta existe ya, pero la ficha se crea aqui, con el nombre de
 * Google sugerido y editable. Hasta entonces el portal no deja reservar: el
 * backend rechazaria la reserva de un paciente sin ficha.
 */
export function CompletarFicha({ onCompletada }: Props) {
  const idNombre = useId();
  const idFecha = useId();
  const idTelefono = useId();
  const [nombre, setNombre] = useState(leerNombreSugerido);
  const [fecha, setFecha] = useState('');
  const [telefono, setTelefono] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(): Promise<void> {
    if (nombre.trim().length < 2) {
      setError('Escriba su nombre completo.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(fecha) || fecha > hoy()) {
      setError('Indique una fecha de nacimiento valida.');
      return;
    }

    setEnviando(true);
    setError(null);
    try {
      const ficha = await completarMiFicha({
        nombreCompleto: nombre.trim(),
        fechaNacimiento: fecha,
        telefonoContacto: telefono.trim() === '' ? null : telefono.trim(),
      });
      olvidarNombreSugerido();
      onCompletada(ficha);
    } catch (causa) {
      setError(mensajeParaUsuario(causa));
      setEnviando(false);
    }
  }

  return (
    <section
      aria-labelledby={`${idNombre}-titulo`}
      className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5"
    >
      <h2 id={`${idNombre}-titulo`} className="text-base font-semibold text-gray-900">
        Complete sus datos para reservar
      </h2>
      <p className="mt-1 text-sm text-gray-700">
        Su cuenta ya esta creada. Solo falta su fecha de nacimiento —Google no la
        comparte— para abrir su ficha en la clinica.
      </p>

      <form
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void guardar();
        }}
        className="mt-4 grid gap-4 sm:grid-cols-2"
      >
        <div className="sm:col-span-2">
          <label htmlFor={idNombre} className="text-sm font-medium text-gray-800">
            Nombre completo
          </label>
          <input
            id={idNombre}
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            maxLength={200}
            autoComplete="name"
            className={CLASES_CAMPO}
          />
        </div>
        <div>
          <label htmlFor={idFecha} className="text-sm font-medium text-gray-800">
            Fecha de nacimiento
          </label>
          <input
            id={idFecha}
            type="date"
            value={fecha}
            max={hoy()}
            onChange={(e) => setFecha(e.target.value)}
            autoComplete="bday"
            className={CLASES_CAMPO}
          />
        </div>
        <div>
          <label htmlFor={idTelefono} className="text-sm font-medium text-gray-800">
            Telefono (opcional)
          </label>
          <input
            id={idTelefono}
            type="tel"
            value={telefono}
            onChange={(e) => setTelefono(e.target.value)}
            maxLength={20}
            autoComplete="tel"
            className={CLASES_CAMPO}
          />
        </div>

        {error !== null && (
          <p role="alert" className="text-sm text-red-700 sm:col-span-2">
            {error}
          </p>
        )}

        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={enviando}
            aria-busy={enviando}
            className="inline-flex items-center gap-2 rounded-full bg-emerald-700 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60"
          >
            {enviando && <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />}
            Guardar mis datos
          </button>
        </div>
      </form>
    </section>
  );
}
