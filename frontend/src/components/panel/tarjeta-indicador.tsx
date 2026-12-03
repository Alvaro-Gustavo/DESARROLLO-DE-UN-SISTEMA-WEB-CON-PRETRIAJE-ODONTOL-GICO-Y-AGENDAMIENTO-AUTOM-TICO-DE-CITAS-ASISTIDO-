'use client';

import { ArrowUpRightIcon, type LucideIcon } from 'lucide-react';
import Link from 'next/link';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Un indicador de los paneles de inicio, con sus tres estados.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL ESQUELETO TIENE EL TAMAÑO DEL NUMERO QUE VA A SUSTITUIR
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `h-9 w-16` frente al `text-3xl` del valor. No es un detalle: un esqueleto mas
 * pequeño que el contenido hace que la tarjeta crezca al llegar el dato y
 * empuje a las de abajo, y eso es un salto de maquetacion justo donde el usuario
 * esta mirando. Con la altura reservada, el numero aparece en el sitio donde
 * estaba el bloque gris y nada se mueve.
 *
 * Se declara una sola vez aqui en lugar de que cada panel ponga su `Skeleton`,
 * porque si cada uno elige su altura, los tres paneles saltan de maneras
 * distintas y nadie lo nota hasta que lo nota un usuario.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL ERROR SE MUESTRA EN LA TARJETA, NO EN LUGAR DEL PANEL
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Cada indicador consulta un endpoint distinto. Si la bandeja de
 * reprogramaciones falla, el recuento de reservas pendientes sigue siendo
 * valido y util: vaciar el panel entero por una caida parcial es lo que haria un
 * `Promise.all`, y es la razon por la que el portal del paciente usa
 * `allSettled`. Aqui el reparto es automatico porque cada tarjeta recibe su
 * propio estado.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * `role="status"` Y NO UN `aria-busy` EN LA TARJETA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El bloque gris es decoracion: va `aria-hidden`, y el aviso de carga lo da un
 * texto en `sr-only`. Sin eso, un lector de pantalla anuncia un `div` vacio o,
 * peor, nada — y la persona no sabe si el panel esta cargando o esta vacio.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ICONO Y TONO (2026-10-09)
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Cada tarjeta lleva un icono de Lucide sobre una pastilla del tono de su tema.
 * El icono es `aria-hidden`: el titulo ya dice lo mismo en texto, y anunciarlo
 * dos veces solo alarga la lectura.
 */

/** Pastilla del icono por tono. Texto 700/800 sobre fondo 100: contraste AA. */
export const TONOS = {
  esmeralda: 'bg-emerald-100 text-emerald-800',
  ambar: 'bg-amber-100 text-amber-800',
  cielo: 'bg-sky-100 text-sky-800',
  violeta: 'bg-violet-100 text-violet-800',
  turquesa: 'bg-teal-100 text-teal-800',
  rosa: 'bg-rose-100 text-rose-800',
} as const;

export type Tono = keyof typeof TONOS;

function PastillaDeIcono({ icono: Icono, tono }: { icono: LucideIcon; tono: Tono }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-10 shrink-0 place-items-center rounded-xl ${TONOS[tono]}`}
    >
      <Icono className="size-5" />
    </span>
  );
}

interface Props {
  readonly etiqueta: string;
  /** El numero. `undefined` mientras no haya llegado. */
  readonly valor: number | undefined;
  readonly cargando: boolean;
  /** Mensaje ya traducido para el usuario, o `undefined` si no hubo error. */
  readonly error: string | undefined;
  readonly nota: string;
  /** Si se indica, el titulo del indicador es un enlace a esa pantalla. */
  readonly href?: string;
  /**
   * Texto que acompaña al numero cuando conviene darle urgencia.
   *
   * Se usa para los indicadores ACCIONABLES: «3 solicitudes pendientes» no dice
   * lo mismo que «3». Los informativos no lo llevan.
   */
  readonly unidad?: string;
  /**
   * `true` pinta el numero en tono de aviso cuando no es cero.
   *
   * SOLO PARA LO QUE EXIGE ACCION. Un contador de pacientes del padron en rojo
   * no significa nada; una bandeja con tramites esperando, si. Abusar de esto
   * haria que el color dejara de informar.
   */
  readonly avisaSiHay?: boolean;
  /**
   * Accion directa sobre lo que la cifra cuenta, ademas del enlace. Un boton y no
   * la tarjeta entera clicable: el titulo ya es un enlace, y dos destinos
   * superpuestos en la misma superficie confunden al teclado y al lector.
   */
  readonly accion?: { readonly texto: string; readonly onClick: () => void };
  readonly icono?: LucideIcon;
  readonly tono?: Tono;
}

export function TarjetaIndicador({
  etiqueta,
  valor,
  cargando,
  error,
  nota,
  href,
  unidad,
  avisaSiHay = false,
  accion,
  icono,
  tono = 'esmeralda',
}: Props) {
  const hayQueActuar = avisaSiHay && valor !== undefined && valor > 0;

  return (
    <Card
      size="sm"
      className={`h-full shadow-sm transition hover:shadow-md ${
        hayQueActuar ? 'ring-1 ring-amber-200' : ''
      }`}
    >
      <CardHeader className="flex items-start gap-3">
        {icono !== undefined && <PastillaDeIcono icono={icono} tono={tono} />}
        <div className="min-w-0 space-y-1">
        <CardTitle>
          {href === undefined ? (
            etiqueta
          ) : (
            <Link
              href={href}
              className="text-emerald-900 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {etiqueta}
            </Link>
          )}
        </CardTitle>
        <CardDescription>{nota}</CardDescription>
        </div>
      </CardHeader>

      <CardContent>
        {cargando ? (
          <div role="status" aria-live="polite">
            <span className="sr-only">Cargando {etiqueta}...</span>
            <Skeleton aria-hidden="true" className="h-9 w-16" />
          </div>
        ) : error !== undefined ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : (
          <p
            className={`flex items-baseline gap-2 text-3xl font-semibold tabular-nums ${
              hayQueActuar ? 'text-amber-700' : 'text-foreground'
            }`}
          >
            {valor ?? 0}
            {unidad !== undefined && (
              <span className="text-sm font-normal text-muted-foreground">
                {unidad}
              </span>
            )}
          </p>
        )}
        {accion !== undefined && !cargando && error === undefined && (
          <button
            type="button"
            onClick={accion.onClick}
            className="mt-3 inline-flex items-center rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            {accion.texto}
          </button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Un acceso a otra pantalla, con la misma forma visual que un indicador.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EXISTE PARA QUE LA CUADRICULA NO MEZCLE DOS LENGUAJES
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Los paneles anteriores eran listas de enlaces; los nuevos son cuadriculas de
 * numeros. Si los accesos que no tienen numero se quedaran con el aspecto
 * antiguo, el panel pareceria dos pantallas pegadas. Esto les da la misma
 * tarjeta sin inventarles una metrica que no existe.
 *
 * NO SE RELLENA CON UN CERO NI CON UN GUION donde no hay dato. Un «0» en una
 * tarjeta de «Padron de pacientes» se leeria como que no hay pacientes.
 */
export function TarjetaDeAcceso({
  etiqueta,
  nota,
  icono,
  tono = 'esmeralda',
  ...destino
}: {
  readonly etiqueta: string;
  readonly nota: string;
  readonly icono?: LucideIcon;
  readonly tono?: Tono;
} & (
  | { readonly href: string; readonly onClick?: never }
  /*
    O UN BOTON, cuando la operacion cabe en un dialogo y no merece pantalla
    propia (el QR de cobro). Mismo estiramiento sobre la tarjeta; lo que cambia
    es el elemento, para que el lector anuncie «boton» y no «enlace».
  */
  | { readonly onClick: () => void; readonly href?: never }
)) {
  const claseDelTitulo =
    'text-left text-foreground after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none group-hover:text-emerald-800';

  return (
    /*
      TODA LA TARJETA ES CLICABLE, con UN solo enlace: el del titulo, estirado
      con `after:absolute after:inset-0` sobre la superficie. Es un unico destino
      para el teclado y el lector —el nombre del enlace es el titulo— y para el
      raton la tarjeta entera.
    */
    <Card
      size="sm"
      className="group relative h-full shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-within:ring-2 focus-within:ring-emerald-600"
    >
      <CardHeader className="flex items-start gap-3">
        {icono !== undefined && <PastillaDeIcono icono={icono} tono={tono} />}
        <div className="min-w-0 grow space-y-1">
          <CardTitle className="flex items-center justify-between gap-2">
            {destino.href !== undefined ? (
              <Link href={destino.href} className={claseDelTitulo}>
                {etiqueta}
              </Link>
            ) : (
              <button
                type="button"
                onClick={destino.onClick}
                className={claseDelTitulo}
              >
                {etiqueta}
              </button>
            )}
            <ArrowUpRightIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-emerald-700"
            />
          </CardTitle>
          <CardDescription>{nota}</CardDescription>
        </div>
      </CardHeader>
    </Card>
  );
}

/**
 * Cabecera inmersiva de los paneles internos: el mismo degradado de la marca que
 * el portal del paciente, con el saludo, la fecha y, a la derecha, lo que cada
 * panel quiera destacar.
 *
 * Texto blanco sobre `emerald-700 → teal-600`, no sobre los tonos 500/600 del
 * portal: el blanco sobre `teal-500` queda por debajo de 4,5:1 en el texto
 * pequeno de la fecha, y aqui hay mas texto pequeno que alli.
 */
export function CabeceraDePanel({
  icono: Icono,
  antetitulo,
  titulo,
  descripcion,
  children,
}: {
  readonly icono: LucideIcon;
  readonly antetitulo: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly children?: React.ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-linear-to-r from-emerald-700 to-teal-600 p-6 text-white shadow-md">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-16 -right-12 size-56 rounded-full bg-white/10"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-20 left-1/3 size-48 rounded-full bg-white/5"
      />
      <div className="relative flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15 backdrop-blur"
          >
            <Icono className="size-6" />
          </span>
          <div>
            <p className="text-sm text-white/90">{antetitulo}</p>
            <h1 className="text-2xl font-semibold">{titulo}</h1>
            <p className="mt-1 max-w-2xl text-sm text-white/90">{descripcion}</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Una cifra dentro de la cabecera. `undefined` = todavia cargando. */
export function CifraDeCabecera({
  valor,
  etiqueta,
}: {
  readonly valor: number | undefined;
  readonly etiqueta: string;
}) {
  return (
    <span className="min-w-24 rounded-xl bg-white/15 px-4 py-2 text-center backdrop-blur">
      <span className="block text-2xl font-semibold tabular-nums">
        {valor ?? '–'}
      </span>
      <span className="text-xs text-white/90">{etiqueta}</span>
    </span>
  );
}

/** Titulo de seccion con icono, comun a los paneles. */
export function TituloDeSeccion({
  icono: Icono,
  children,
}: {
  readonly icono: LucideIcon;
  readonly children: React.ReactNode;
}) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
      <Icono aria-hidden="true" className="size-4 text-emerald-700" />
      {children}
    </h2>
  );
}
