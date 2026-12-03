'use client';

import { ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';

import { mensajeParaUsuario } from '@/lib/http/errores';
import { verificarSegundoFactor } from '@/lib/sesion';

/** Seis digitos, o un codigo de recuperacion `ABCDE-FGHJK` (con o sin guion). */
const FORMATO_VALIDO = /^(\d{6}|[A-Za-z0-9]{5}[\s-]?[A-Za-z0-9]{5})$/;

const CLASES_CAMPO =
  'w-full rounded-2xl border border-gray-300 bg-white px-4 py-3 text-center text-2xl tracking-[0.4em] text-gray-800 shadow-sm transition focus-visible:border-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';

/**
 * Segundo paso del login para cuentas con verificacion en dos pasos.
 *
 * La contrasena ya se comprobo: el backend dejo una cookie intermedia de 5
 * minutos que solo sirve para `POST /auth/mfa/verificar`. Aqui se pide el codigo
 * de la aplicacion autenticadora o, si se perdio el telefono, uno de los codigos
 * de recuperacion.
 *
 * `autoComplete="one-time-code"` deja que el navegador o el gestor de
 * contrasenas ofrezcan el codigo; `inputMode="numeric"` abre el teclado
 * numerico en el movil, y se puede cambiar a texto para los de recuperacion.
 */
export function FormularioSegundoFactor({
  onVerificado,
  onVolver,
}: {
  readonly onVerificado: () => void;
  readonly onVolver: () => void;
}) {
  const idCodigo = useId();
  const idAyuda = useId();
  const idError = useId();

  const [codigo, setCodigo] = useState('');
  const [deRecuperacion, setDeRecuperacion] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const limpio = codigo.trim();
  const valido = FORMATO_VALIDO.test(limpio);

  async function manejarEnvio(): Promise<void> {
    if (!valido || enviando) {
      return;
    }

    setEnviando(true);
    setError(null);

    try {
      await verificarSegundoFactor(limpio);
      onVerificado();
    } catch (causa) {
      setError(mensajeParaUsuario(causa));
      setCodigo('');
      setEnviando(false);
    }
  }

  return (
    <form
      onSubmit={(evento) => {
        evento.preventDefault();
        void manejarEnvio();
      }}
      className="mt-8 space-y-5"
      noValidate
    >
      <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-950">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
        <p>
          Su cuenta tiene verificacion en dos pasos. Abra su aplicacion
          autenticadora e ingrese el codigo de 6 digitos.
        </p>
      </div>

      <div>
        <label htmlFor={idCodigo} className="block text-sm font-medium text-gray-800">
          {deRecuperacion ? 'Codigo de recuperacion' : 'Codigo de verificacion'}
        </label>
        <input
          id={idCodigo}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value)}
          autoComplete="one-time-code"
          inputMode={deRecuperacion ? 'text' : 'numeric'}
          maxLength={deRecuperacion ? 11 : 6}
          autoFocus
          required
          aria-invalid={error !== null}
          aria-describedby={error !== null ? `${idAyuda} ${idError}` : idAyuda}
          className={`${CLASES_CAMPO} mt-1`}
        />
        <p id={idAyuda} className="mt-2 text-xs text-gray-600">
          {deRecuperacion
            ? 'Formato ABCDE-FGHJK. Cada codigo sirve una sola vez.'
            : 'El codigo cambia cada 30 segundos.'}
        </p>
      </div>

      {error !== null && (
        <p
          id={idError}
          role="alert"
          className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={!valido || enviando}
        aria-busy={enviando}
        className="group flex w-full items-center justify-between rounded-full bg-linear-to-r from-emerald-700 to-teal-700 py-2 pr-2 pl-6 font-medium text-white shadow-lg shadow-emerald-900/25 transition hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:from-gray-400 disabled:to-gray-400 disabled:shadow-none"
      >
        <span>{enviando ? 'Verificando...' : 'Verificar y entrar'}</span>
        <span
          aria-hidden="true"
          className="grid size-9 place-items-center rounded-full bg-white text-emerald-800 group-disabled:text-gray-500"
        >
          <ArrowRight className="size-5" />
        </span>
      </button>

      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={onVolver}
          className="inline-flex items-center gap-1 rounded-lg text-gray-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-700"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Volver
        </button>
        <button
          type="button"
          onClick={() => {
            setDeRecuperacion((actual) => !actual);
            setCodigo('');
            setError(null);
          }}
          className="rounded-lg text-emerald-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-700"
        >
          {deRecuperacion ? 'Usar la aplicacion' : 'Usar un codigo de recuperacion'}
        </button>
      </div>
    </form>
  );
}
