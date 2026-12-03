'use client';

import {
  CalendarDaysIcon,
  CalendarPlusIcon,
  HouseIcon,
  StethoscopeIcon,
  UserRoundIcon,
} from 'lucide-react';
import Link from 'next/link';

export type VistaPaciente =
  | 'inicio'
  | 'reservar'
  | 'orientar'
  | 'citas'
  | 'datos';
export type FiltroCitas = 'proximas' | 'pendientes' | 'historial';

export const VISTAS_PACIENTE = [
  { id: 'inicio', etiqueta: 'Inicio', icono: HouseIcon },
  { id: 'reservar', etiqueta: 'Reservar', icono: CalendarPlusIcon },
  { id: 'orientar', etiqueta: 'Orientar molestia', icono: StethoscopeIcon },
  { id: 'citas', etiqueta: 'Mis citas', icono: CalendarDaysIcon },
  { id: 'datos', etiqueta: 'Mis datos', icono: UserRoundIcon },
] as const;

export function enlacePaciente(vista: VistaPaciente, filtro?: FiltroCitas) {
  return `/portal-paciente?vista=${vista}${filtro ? `&filtro=${filtro}` : ''}`;
}

export function NavegacionPaciente({
  vista,
}: {
  readonly vista: VistaPaciente;
}) {
  return (
    <nav
      aria-label="Secciones del portal del paciente"
      className="my-6 grid grid-cols-3 gap-1 rounded-2xl border border-emerald-100 bg-white p-1.5 shadow-sm sm:grid-cols-5"
    >
      {VISTAS_PACIENTE.map(({ id, etiqueta, icono: Icono }) => (
        <Link
          key={id}
          href={enlacePaciente(id)}
          scroll={false}
          aria-current={vista === id ? 'page' : undefined}
          className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-center text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 sm:flex-row sm:gap-2 ${vista === id ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-900'}`}
        >
          <Icono aria-hidden="true" className="size-4 shrink-0" />
          {etiqueta}
        </Link>
      ))}
    </nav>
  );
}

export function InicioPaciente() {
  return (
    <section aria-labelledby="titulo-inicio-paciente">
      <h2
        id="titulo-inicio-paciente"
        className="text-xl font-semibold text-slate-900"
      >
        ¿Cómo podemos ayudarle hoy?
      </h2>
      <p className="mt-2 text-slate-600">
        Elija por dónde empezar. Sus citas y sus datos siempre están a mano.
      </p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {[
          {
            vista: 'reservar' as const,
            titulo: 'Agendar una cita',
            texto:
              'Elija su profesional, tratamiento y horario. Le guiaremos hasta el pago del adelanto.',
            icono: CalendarPlusIcon,
            accion: 'Comenzar mi reserva',
          },
          {
            vista: 'orientar' as const,
            titulo: 'Orientar mi molestia',
            texto:
              'Describa lo que siente y reciba una sugerencia de especialidad antes de reservar.',
            icono: StethoscopeIcon,
            accion: 'Recibir orientación',
          },
        ].map(({ vista, titulo, texto, icono: Icono, accion }) => (
          <Link
            key={vista}
            href={enlacePaciente(vista)}
            scroll={false}
            className={`group flex flex-col items-start rounded-2xl border p-6 transition duration-200 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700 motion-safe:hover:-translate-y-0.5 ${vista === 'reservar' ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800' : 'border-teal-200 bg-white text-slate-900 hover:border-teal-500 hover:bg-teal-50'}`}
          >
            <span
              className={`grid size-12 place-items-center rounded-xl ${vista === 'reservar' ? 'bg-white/15' : 'bg-teal-100 text-teal-800'}`}
            >
              <Icono aria-hidden="true" className="size-6" />
            </span>
            <h3 className="mt-5 text-xl font-semibold">{titulo}</h3>
            <p
              className={`mt-2 leading-relaxed ${vista === 'reservar' ? 'text-emerald-50' : 'text-slate-600'}`}
            >
              {texto}
            </p>
            <span className="mt-6 font-semibold underline-offset-4 group-hover:underline">
              {accion}
            </span>
          </Link>
        ))}
      </div>
      <p className="mt-5 text-sm text-slate-600">
        La orientación es opcional y no sustituye una consulta odontológica.
      </p>
    </section>
  );
}
