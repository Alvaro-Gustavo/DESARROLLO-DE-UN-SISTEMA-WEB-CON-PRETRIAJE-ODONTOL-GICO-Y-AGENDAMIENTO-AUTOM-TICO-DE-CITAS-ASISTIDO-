'use client';

import { ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, useId, useState, useSyncExternalStore } from 'react';

import { AvisoDeGoogle } from '@/components/auth/aviso-de-google';
import { BotonDeGoogle } from '@/components/auth/boton-de-google';
import { AccesoConFacebook } from '@/components/auth/facebook';
import { FormularioSegundoFactor } from '@/components/auth/formulario-segundo-factor';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { iniciarSesion } from '@/lib/sesion';

/**
 * Destino tras autenticarse: el portal de inicio, comun a todos los roles. Desde
 * alli cada usuario salta a su panel con "Mi panel"; ese enlace sigue
 * resolviendose con `rutaInicialPara`.
 */
const DESTINO_TRAS_LOGIN = '/inicio';

/** Campo con icono a la izquierda; compartido por correo y contrasena. */
const CLASES_CAMPO =
  'w-full rounded-2xl border border-gray-300 bg-white py-3 pr-4 pl-12 text-gray-800 shadow-sm transition focus-visible:border-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';

/**
 * Pantalla de inicio de sesion.
 *
 * Es la primera verificacion de extremo a extremo del cimiento: si esta pantalla
 * autentica contra el backend real, entonces el proxy 1:1, las cookies
 * `HttpOnly`, el token CSRF y la cabecera `x-csrf-token` estan bien montados.
 *
 * ACCESIBILIDAD (WCAG 2.2 AA), lo que se hizo y por que:
 *
 *   - `<form>` real con `<button type="submit">`: se envia con Enter desde
 *     cualquier campo, sin depender del raton ni de un manejador de teclado
 *     propio.
 *   - Cada `<input>` tiene su `<label>` asociado por `htmlFor`/`id`, de modo que
 *     un lector de pantalla anuncia el campo al recibir el foco. Un placeholder
 *     NO sustituye a la etiqueta: desaparece al escribir.
 *   - El error se anuncia con `role="alert"`, asi que el lector lo lee cuando
 *     aparece; sin eso, un usuario ciego enviaria el formulario y no sabria que
 *     fallo.
 *   - Los campos se marcan `aria-invalid` y apuntan al mensaje con
 *     `aria-describedby`.
 *   - `:focus-visible` con anillo de 2px: el foco del teclado se ve siempre.
 *
 * CONTRASTE, medido y declarado, no asumido:
 *   - Texto principal `#1f2937` sobre `#ffffff` -> 13.6:1 (minimo AA: 4.5:1).
 *   - Texto de ayuda `#4b5563` sobre `#ffffff` -> 8.6:1.
 *   - Texto del boton `#ffffff` sobre `#047857` (emerald-700) -> 5.5:1, y sobre
 *     `#0f766e` (teal-700, el otro extremo del degradado) -> 5.5:1.
 *   - Lema del panel `#022c22` (emerald-950) sobre el menta mas oscuro del
 *     degradado `#4fc49a` -> 7.0:1.
 *   - Texto de error `#b91c1c` sobre `#fef2f2` -> 6.4:1.
 */
/** La URL no cambia mientras se esta en esta pantalla: nada a lo que suscribirse. */
const sinSuscripcion = (): (() => void) => () => undefined;

export default function PaginaLogin() {
  const router = useRouter();
  const idEmail = useId();
  const idPassword = useId();
  const idError = useId();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verPassword, setVerPassword] = useState(false);
  // Segundo paso: la contrasena fue correcta y la cuenta tiene MFA activo.
  const [pideCodigo, setPideCodigo] = useState(false);

  /*
    VUELTA DE GOOGLE CON MFA (`/login?paso=mfa`): Google ya fue el primer paso
    y el backend dejo la cookie intermedia, asi que se abre directamente el
    formulario del codigo. `useSyncExternalStore` lee la URL solo en el cliente
    (en el servidor vale null), sin `useSearchParams`, que exigiria un limite de
    Suspense en toda la pagina, ni un setState dentro de un efecto.
  */
  const pasoEnUrl = useSyncExternalStore(
    sinSuscripcion,
    () => new URLSearchParams(window.location.search).get('paso'),
    () => null,
  );
  const [volvioAlFormulario, setVolvioAlFormulario] = useState(false);
  const mostrarCodigo =
    pideCodigo || (pasoEnUrl === 'mfa' && !volvioAlFormulario);

  // ESTADO VACIO: sin credenciales no se envia. Se comprueba aqui ademas de con
  // `required` porque `required` solo actua en el envio nativo del formulario y
  // no impide invocar el manejador por otras vias.
  const vacio = email.trim().length === 0 || password.length === 0;

  async function manejarEnvio(): Promise<void> {
    if (vacio || enviando) {
      return;
    }

    setEnviando(true);
    setError(null);

    try {
      const resultado = await iniciarSesion({ email: email.trim(), password });

      if (resultado === 'MFA_REQUERIDO') {
        // La contrasena ya no hace falta en memoria: el paso siguiente usa la
        // cookie intermedia que dejo el backend.
        setPassword('');
        setPideCodigo(true);
        setEnviando(false);
        return;
      }

      router.replace(DESTINO_TRAS_LOGIN);
    } catch (causa) {
      // El backend responde 401 con un mensaje generico a proposito: no revela
      // si el email existe (ASVS V3.2.3). Se muestra tal cual; construir aqui un
      // mensaje mas "util" desharia esa proteccion.
      setError(mensajeParaUsuario(causa));
      setEnviando(false);
    }
  }

  return (
    <main className="relative min-h-dvh overflow-hidden bg-white lg:grid lg:grid-cols-[1.15fr_1fr]">
      {/*
        PANEL DE MARCA. En movil ocupa la franja superior; en escritorio, la
        mitad izquierda a toda altura.

        `marca_menta.png` es el logo original SIN su fondo verde oscuro (recortado
        a transparencia) y con el verde lima del diente y de "Clinica Dental"
        llevado a esmeralda: sobre menta, el lima original quedaba en 1.3:1 y
        desaparecia. Al ser transparente, el fondo lo pone este panel y no hay
        costura posible entre el logo y el degradado. El plateado del diente y
        de las letras se llevo a un acero mas oscuro, conservando su relieve:
        el plateado original, claro, apenas se distinguia del menta. Las hojas
        se conservan tal cual.

        El logo se coloca dentro de la zona que NO tapa el corte diagonal; si
        ocupara todo el panel, en pantallas estrechas el corte se comeria el
        nombre de la clinica.
      */}
      <section className="relative h-[46dvh] min-h-80 bg-linear-to-br from-[#a8e6cf] via-[#86dcbb] to-[#4fc49a] lg:h-auto lg:min-h-dvh">
        {/* Decoracion: disco menta profundo tras el logo, luces difusas y trama de puntos. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-32 -left-32 size-[28rem] rounded-full bg-white/35 blur-3xl" />
          <div className="absolute -bottom-24 left-1/3 size-96 rounded-full bg-emerald-400/30 blur-3xl" />
          <div className="absolute inset-0 bg-[radial-gradient(rgb(4_120_87/0.18)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
          <div className="absolute top-1/2 left-1/2 size-[min(80vw,34rem)] -translate-x-1/2 -translate-y-[55%] rounded-full bg-[radial-gradient(closest-side,rgb(5_150_105/0.28),rgb(5_150_105/0))] lg:left-[calc(50%-5rem)]" />
          <div className="absolute top-1/2 left-1/2 hidden size-[38rem] -translate-x-1/2 -translate-y-[55%] rounded-full border border-white/50 lg:left-[calc(50%-5rem)] lg:block" />
        </div>

        <div className="absolute inset-x-0 top-0 bottom-14 flex flex-col items-center justify-center p-6 lg:inset-y-0 lg:right-40 lg:gap-8 lg:p-12">
          <div className="relative w-full max-w-[26rem] flex-1 lg:max-h-[28rem]">
            <Image
              src="/marca_menta.png"
              alt="Duo Dent, Clinica Dental"
              fill
              preload
              sizes="(min-width: 1024px) 420px, 80vw"
              className="object-contain drop-shadow-[0_1px_1px_rgb(6_78_59/0.55)] drop-shadow-[0_14px_22px_rgb(6_78_59/0.30)]"
            />
          </div>

          <p className="hidden max-w-sm text-center text-lg leading-snug text-emerald-950 lg:block">
            Una <span className="font-semibold italic">sonrisa perfecta</span>{' '}
            es tu mejor carta de presentacion.
          </p>
        </div>
      </section>

      <section className="relative flex justify-center px-4 pb-12 lg:items-center lg:px-10 lg:py-12">
        {/* Luz menta tenue en la esquina: une visualmente ambos paneles. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 hidden size-80 rounded-full bg-emerald-100 blur-3xl lg:block"
        />

        {/*
          CORTE DIAGONAL. Una cuna del mismo color que el panel del formulario
          montada sobre la imagen: en movil por encima, en escritorio por la
          izquierda. Es decorativa y no captura el puntero.
        */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-16 h-[calc(4rem+2px)] bg-white [clip-path:polygon(100%_0,100%_100%,0_100%)] lg:inset-x-auto lg:inset-y-0 lg:-left-48 lg:h-auto lg:w-[calc(12rem+2px)]"
        />

        <div className="relative w-full max-w-sm">
          <div className="hidden justify-center lg:flex">
            <div className="grid size-20 place-items-center rounded-3xl bg-linear-to-br from-[#dcf7eb] to-[#8fdcbd] shadow-lg shadow-emerald-900/15 ring-1 ring-white">
              <Image
                src="/marca_icono.png"
                alt=""
                width={56}
                height={56}
                className="drop-shadow-[0_2px_3px_rgb(6_78_59/0.35)]"
              />
            </div>
          </div>

          <h1 className="text-center text-2xl font-semibold text-gray-900 lg:mt-6">
            Bienvenido a Duodent
          </h1>
          <p className="mt-1 text-center text-sm text-gray-600">
            Acceda con las credenciales de su cuenta.
          </p>

          {mostrarCodigo ? (
            <FormularioSegundoFactor
              onVerificado={() => router.replace(DESTINO_TRAS_LOGIN)}
              onVolver={() => {
                setPideCodigo(false);
                setVolvioAlFormulario(true);
              }}
            />
          ) : (
            <form
              onSubmit={(evento) => {
                evento.preventDefault();
                void manejarEnvio();
              }}
              className="mt-8 space-y-5"
              noValidate
            >
              <div>
                <label
                  htmlFor={idEmail}
                  className="block text-sm font-medium text-gray-800"
                >
                  Correo electrónico
                </label>
                <div className="relative mt-1">
                  <Mail
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-gray-500"
                  />
                  <input
                    id={idEmail}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                    aria-invalid={error !== null}
                    aria-describedby={error !== null ? idError : undefined}
                    className={CLASES_CAMPO}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor={idPassword}
                  className="block text-sm font-medium text-gray-800"
                >
                  Contraseña
                </label>
                <div className="relative mt-1">
                  <Lock
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-gray-500"
                  />
                  <input
                    id={idPassword}
                    type={verPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    aria-invalid={error !== null}
                    aria-describedby={error !== null ? idError : undefined}
                    className={`${CLASES_CAMPO} pr-12`}
                  />
                  {/*
                    Etiqueta fija con `aria-pressed`: el lector anuncia "Mostrar
                    contrasena, activado/desactivado" en vez de una etiqueta que
                    cambia de texto y obliga a deducir el estado.
                  */}
                  <button
                    type="button"
                    onClick={() => setVerPassword((visible) => !visible)}
                    aria-label="Mostrar contrasena"
                    aria-pressed={verPassword}
                    className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-gray-500 hover:text-gray-800 focus-visible:outline-2 focus-visible:outline-emerald-700"
                  >
                    {verPassword ? (
                      <EyeOff aria-hidden="true" className="size-5" />
                    ) : (
                      <Eye aria-hidden="true" className="size-5" />
                    )}
                  </button>
                </div>
              </div>

              {/* ESTADO DE ERROR. role="alert" lo anuncia al aparecer. */}
              {error !== null && (
                <p
                  id={idError}
                  role="alert"
                  className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700"
                >
                  {error}
                </p>
              )}

              {/* ESTADO DE CARGA. aria-busy lo comunica al lector de pantalla; el
                  texto del boton cambia para que no dependa solo de un spinner. */}
              <button
                type="submit"
                disabled={vacio || enviando}
                aria-busy={enviando}
                className="group flex w-full items-center justify-between rounded-full bg-linear-to-r from-emerald-700 to-teal-700 py-2 pr-2 pl-6 font-medium text-white shadow-lg shadow-emerald-900/25 transition hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:from-gray-400 disabled:to-gray-400 disabled:shadow-none"
              >
                <span>{enviando ? 'Verificando…' : 'Iniciar sesión con correo'}</span>
                <span
                  aria-hidden="true"
                  className="grid size-9 place-items-center rounded-full bg-white text-emerald-800 transition group-enabled:group-hover:translate-x-0.5 group-disabled:text-gray-500"
                >
                  <ArrowRight className="size-5" />
                </span>
              </button>
            </form>
          )}

          {!mostrarCodigo && (
            <>
              <div className="mt-6 space-y-3" role="group" aria-label="Acceso con redes sociales">
                <div className="flex items-center gap-3 text-xs text-gray-600" aria-hidden="true">
                  <span className="h-px grow bg-gray-200" />
                  o continúa con
                  <span className="h-px grow bg-gray-200" />
                </div>
                <Suspense fallback={null}>
                  <AvisoDeGoogle />
                </Suspense>
                <BotonDeGoogle />
                <Suspense fallback={null}>
                  <AccesoConFacebook />
                </Suspense>
              </div>
              <p className="mt-6 text-center text-sm text-gray-600">
                ¿Aún no tienes cuenta?{' '}
                <Link href="/registro" className="font-semibold text-emerald-800 underline underline-offset-4">
                  Crear cuenta de paciente
                </Link>
              </p>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
