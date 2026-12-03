'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';

import { BotonDeGoogle } from '@/components/auth/boton-de-google';
import { AccesoConFacebook } from '@/components/auth/facebook';
import { api } from '@/lib/http/cliente';
import { mensajeParaUsuario } from '@/lib/http/errores';

const CAMPO = 'mt-1 w-full rounded-xl border border-gray-300 px-3 py-2.5 text-gray-900 focus-visible:outline-2 focus-visible:outline-emerald-700';
const BOTON = 'w-full rounded-full bg-emerald-800 px-5 py-3 font-semibold text-white hover:bg-emerald-900 disabled:opacity-50';

export function AltaPaciente({ modo }: { modo: 'manual' | 'google' | 'confirmar' }) {
  const router = useRouter();
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [nombre, setNombre] = useState('');
  const [googleListo, setGoogleListo] = useState(false);

  useEffect(() => {
    if (modo !== 'google') return;
    const control = new AbortController();
    void api.get<{ nombreSugerido: string | null }>('/auth/complete-profile', control.signal)
      .then(({ nombreSugerido }) => {
        setNombre(nombreSugerido ?? '');
        setGoogleListo(true);
      })
      .catch(() => {
        if (!control.signal.aborted) {
          setError('Esta sesión de registro venció. Vuelve a continuar con Google.');
        }
      });
    return () => control.abort();
  }, [modo]);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setError(null);

    const campos = new FormData(evento.currentTarget);
    const dato = (campo: string) => String(campos.get(campo) ?? '');
    try {
      if (modo === 'confirmar') {
        const token = window.location.hash.slice(1);
        if (!token) {
          setError('Abre el enlace completo que recibiste por correo.');
          return;
        }
        await api.post('/auth/verify-registration', { token, password: dato('password') });
        window.history.replaceState(null, '', window.location.pathname);
        setMensaje('Cuenta confirmada. Ya puedes iniciar sesión.');
        return;
      }

      const perfil = {
        nombres: dato('nombres').trim(),
        apellidos: dato('apellidos').trim(),
        fechaNacimiento: dato('fechaNacimiento'),
        celular: dato('celular').trim(),
      };
      if (modo === 'google') {
        const { destino } = await api.post<{ destino: string }>('/auth/complete-profile', perfil);
        router.replace(destino === '/login?paso=mfa' ? destino : '/inicio');
        return;
      }

      await api.post('/auth/register', { ...perfil, email: dato('email').trim(), password: dato('password') });
      setMensaje('Si el correo puede usarse para el alta, recibirás un enlace para confirmar tu cuenta.');
    } catch (fallo) {
      setError(mensajeParaUsuario(fallo));
    } finally {
      setEnviando(false);
    }
  }

  const titulo = modo === 'manual' ? 'Crea tu cuenta de paciente' :
    modo === 'google' ? 'Completa tu perfil' : 'Confirma tu correo';

  return (
    <main className="grid min-h-screen place-items-center bg-emerald-50 px-4 py-10">
      <section className="w-full max-w-lg rounded-3xl border border-emerald-100 bg-white p-6 shadow-xl sm:p-9">
        <p className="text-sm font-semibold text-emerald-800">Duodent · Portal del paciente</p>
        <h1 className="mt-2 text-3xl font-bold text-gray-950">{titulo}</h1>
        <p className="mt-2 text-sm text-gray-600">
          {modo === 'manual' && 'Completa tus datos para reservar citas. Este registro es para mayores de 18 años.'}
          {modo === 'google' && 'Confirma tus datos para terminar de crear tu cuenta.'}
          {modo === 'confirmar' && 'Confirma la solicitud para activar tu cuenta de paciente.'}
        </p>
        {mensaje ? (
          <p role="status" className="mt-5 rounded-xl bg-emerald-50 p-4 text-emerald-900">{mensaje}</p>
        ) : (
          <form onSubmit={enviar} className="mt-6 space-y-4">
            {modo !== 'confirmar' && (
              <fieldset disabled={enviando || (modo === 'google' && !googleListo)} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium text-gray-800">Nombres
                    <input name="nombres" autoComplete="given-name" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={95} className={CAMPO} />
                  </label>
                  <label className="text-sm font-medium text-gray-800">Apellidos
                    <input name="apellidos" autoComplete="family-name" required maxLength={95} className={CAMPO} />
                  </label>
                  <label className="text-sm font-medium text-gray-800">Fecha de nacimiento
                    <input name="fechaNacimiento" type="date" autoComplete="bday" required className={CAMPO} />
                  </label>
                  <label className="text-sm font-medium text-gray-800">Celular
                    <input name="celular" type="tel" autoComplete="tel" required minLength={7} maxLength={20} className={CAMPO} />
                  </label>
                </div>
                {modo === 'manual' && <>
                  <label className="block text-sm font-medium text-gray-800">Correo electrónico
                    <input name="email" type="email" autoComplete="email" required maxLength={254} className={CAMPO} />
                  </label>
                  <label className="block text-sm font-medium text-gray-800">Contraseña
                    <input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} className={CAMPO} />
                    <span className="mt-1 block text-xs text-gray-600">Usa al menos 12 caracteres.</span>
                  </label>
                </>}
              </fieldset>
            )}
            {modo === 'confirmar' && (
              <label className="block text-sm font-medium text-gray-800">Contraseña que elegiste al registrarte
                <input name="password" type="password" autoComplete="current-password" required minLength={12} maxLength={128} className={CAMPO} />
              </label>
            )}
            {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <button type="submit" disabled={enviando || (modo === 'google' && !googleListo)} className={BOTON}>
              {enviando ? 'Procesando…' : modo === 'manual' ? 'Crear cuenta' : 'Confirmar y continuar'}
            </button>
          </form>
        )}
        {modo === 'manual' && !mensaje && (
          <div className="mt-5 space-y-3">
            <BotonDeGoogle />
            <Suspense fallback={null}><AccesoConFacebook /></Suspense>
          </div>
        )}
        <Link href="/login" className="mt-5 block text-center text-sm font-semibold text-emerald-800 underline">
          Volver al inicio de sesión
        </Link>
      </section>
    </main>
  );
}
