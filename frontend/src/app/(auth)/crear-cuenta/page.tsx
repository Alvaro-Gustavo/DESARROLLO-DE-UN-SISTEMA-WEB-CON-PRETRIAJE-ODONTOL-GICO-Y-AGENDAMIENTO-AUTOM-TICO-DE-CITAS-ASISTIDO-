'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';

import { BotonDeFacebook, useEstadoRegistro } from '@/components/auth/facebook';
import { api } from '@/lib/http/cliente';
import { mensajeParaUsuario } from '@/lib/http/errores';
import {
  LONGITUD_MAXIMA_PASSWORD,
  LONGITUD_MINIMA_PASSWORD,
} from '@/lib/validacion/cuenta';

const CAMPO =
  'mt-1 w-full rounded-xl border border-gray-300 px-4 py-2.5 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';
const PRIMARIO =
  'w-full rounded-full bg-emerald-700 px-5 py-3 font-semibold text-white shadow-sm hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-60';

export default function PaginaCrearCuenta() {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] bg-white lg:grid-cols-[1fr_1.1fr] lg:grid-rows-1">
      <div className="flex items-center justify-center bg-linear-to-br from-[#a8e6cf] to-[#4fc49a] px-8 py-6 lg:min-h-dvh">
        <Image
          src="/marca_menta.png"
          alt="Duo Dent, Clínica Dental"
          width={420}
          height={420}
          priority
          className="h-auto w-32 lg:w-full lg:max-w-sm"
        />
      </div>
      <section className="mx-auto flex w-full max-w-lg flex-col justify-center px-6 py-10 sm:px-12">
        <h1 className="text-3xl font-semibold tracking-tight text-gray-900">
          Crea tu cuenta de paciente
        </h1>
        <Suspense
          fallback={
            <p role="status" className="mt-5 text-sm text-gray-600">
              Cargando registro…
            </p>
          }
        >
          <FormularioDeRegistro />
        </Suspense>
        <p className="mt-6 text-sm text-gray-600">
          ¿Ya tienes cuenta?{' '}
          <Link
            href="/login"
            className="font-semibold text-emerald-800 underline underline-offset-4"
          >
            Inicia sesión
          </Link>
        </p>
      </section>
    </main>
  );
}

function FormularioDeRegistro() {
  const router = useRouter();
  const continuarFacebook = useSearchParams().get('facebook') === 'continuar';
  const estado = useEstadoRegistro();
  const [email, setEmail] = useState('');
  const [codigoEnviado, setCodigoEnviado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configuracion = estado && estado !== 'error' ? estado : null;
  const conFacebook =
    continuarFacebook && configuracion?.facebookPendiente === true;
  const facebookVencido =
    continuarFacebook && configuracion?.facebookPendiente === false;

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    const datos = new FormData(evento.currentTarget);
    try {
      if (!codigoEnviado) {
        const correo = email.trim();
        await api.post('/auth/registro/codigo', {
          email: correo,
          facebook: conFacebook,
        });
        setEmail(correo);
        setCodigoEnviado(true);
        return;
      }
      const respuesta = await api.post<{ destino: string }>(
        '/auth/registro/confirmar',
        {
          codigo: datos.get('codigo'),
          ...(!conFacebook && { password: datos.get('password') }),
        },
      );
      router.replace(respuesta.destino);
    } catch (causa) {
      setError(mensajeParaUsuario(causa));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <p className="mt-2 text-sm leading-relaxed text-gray-600">
        {conFacebook
          ? 'Facebook está conectado. Confirma tu correo para terminar el registro.'
          : 'Regístrate para acceder al portal de pacientes y gestionar tus citas.'}
      </p>
      {estado === 'error' && (
        <p role="alert" className="mt-4 text-sm text-red-700">
          No pudimos cargar el registro. Recarga la página para reintentar.
        </p>
      )}
      {configuracion && !configuracion.correo && (
        <p
          role="status"
          className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          La verificación por correo está temporalmente desactivada.
        </p>
      )}
      {facebookVencido && (
        <p role="alert" className="mt-4 text-sm text-amber-900">
          La conexión con Facebook venció. Vuelve a conectarte o regístrate con
          correo.
        </p>
      )}
      {configuracion && (
        <form onSubmit={enviar} className="mt-6 space-y-4" aria-busy={ocupado}>
          {codigoEnviado ? (
            <>
              <p
                role="status"
                className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950"
              >
                Enviamos un código a{' '}
                <strong className="wrap-anywhere">{email}</strong>. Vence en 15
                minutos.
              </p>
              <div>
                <label
                  htmlFor="codigo-registro"
                  className="text-sm font-medium text-gray-800"
                >
                  Código de verificación
                </label>
                <input
                  id="codigo-registro"
                  name="codigo"
                  className={CAMPO}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={10}
                  pattern="[0-9]{10}"
                  required
                />
              </div>
              {!conFacebook && (
                <div>
                  <label
                    htmlFor="password-registro"
                    className="text-sm font-medium text-gray-800"
                  >
                    Contraseña
                  </label>
                  <input
                    id="password-registro"
                    name="password"
                    type="password"
                    className={CAMPO}
                    autoComplete="new-password"
                    minLength={LONGITUD_MINIMA_PASSWORD}
                    maxLength={LONGITUD_MAXIMA_PASSWORD}
                    aria-describedby="ayuda-password-registro"
                    required
                  />
                  <p
                    id="ayuda-password-registro"
                    className="mt-1 text-sm text-gray-600"
                  >
                    Usa al menos {LONGITUD_MINIMA_PASSWORD} caracteres.
                  </p>
                </div>
              )}
            </>
          ) : (
            <div>
              <label
                htmlFor="correo-registro"
                className="text-sm font-medium text-gray-800"
              >
                Correo electrónico
              </label>
              <input
                id="correo-registro"
                name="email"
                type="email"
                className={CAMPO}
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(evento) => setEmail(evento.target.value)}
                disabled={!configuracion.correo || ocupado}
                required
              />
            </div>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 p-3 text-sm text-red-800"
            >
              {error}
            </p>
          )}
          <button
            type="submit"
            className={PRIMARIO}
            disabled={!configuracion.correo || ocupado}
          >
            {codigoEnviado
              ? ocupado
                ? 'Creando cuenta…'
                : 'Crear cuenta'
              : ocupado
                ? 'Enviando código…'
                : 'Enviar código'}
          </button>
          {codigoEnviado && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => {
                setCodigoEnviado(false);
                setError(null);
              }}
              className="text-sm font-medium text-emerald-800 underline underline-offset-4"
            >
              Cambiar correo o solicitar otro código
            </button>
          )}
        </form>
      )}
      {configuracion?.correo &&
        configuracion.facebook &&
        !conFacebook &&
        !codigoEnviado && (
          <div className="mt-4">
            <BotonDeFacebook>Continuar con Facebook</BotonDeFacebook>
          </div>
        )}
    </>
  );
}
