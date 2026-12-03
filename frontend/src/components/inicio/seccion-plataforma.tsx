import {
  Check,
  ClipboardList,
  type LucideIcon,
  Stethoscope,
  UserCog,
  UserRound,
} from 'lucide-react';

import { MODULOS_POR_ROL } from '@/lib/contenido/clinica';
import type { RolUsuario } from '@/types/api';

const ICONO_DE_ROL: Readonly<Record<RolUsuario, LucideIcon>> = {
  PACIENTE: UserRound,
  RECEPCIONISTA: ClipboardList,
  ODONTOLOGO: Stethoscope,
  SUPERADMIN: UserCog,
};

interface Props {
  readonly rol: RolUsuario;
}

/**
 * Que ofrece la plataforma a cada rol.
 *
 * Se muestran LOS CUATRO modulos a todos, no solo el propio: quien atiende en
 * recepcion entiende mejor que ve el paciente, y el paciente sabe a quien
 * acudir para cada cosa. El modulo de quien mira se resalta y se anuncia con
 * texto ("Tu acceso"), no solo con color.
 */
export function SeccionPlataforma({ rol }: Props) {
  return (
    <section id="plataforma" aria-labelledby="titulo-plataforma" className="scroll-mt-18 py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold tracking-widest text-emerald-700 uppercase">
            La plataforma Duodent
          </p>
          <h2 id="titulo-plataforma" className="mt-3 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
            Un sistema, cuatro formas de trabajar
          </h2>
          <p className="mt-4 text-gray-600">
            Cada persona entra con su cuenta y ve solo lo que necesita para su labor.
          </p>
        </div>

        <ul className="mt-14 grid gap-6 md:grid-cols-2 xl:grid-cols-4">
          {MODULOS_POR_ROL.map((modulo) => {
            const Icono = ICONO_DE_ROL[modulo.rol];
            const propio = modulo.rol === rol;
            return (
              <li
                key={modulo.rol}
                className={
                  propio
                    ? 'relative rounded-3xl bg-linear-to-br from-emerald-700 to-teal-700 p-7 text-white shadow-xl shadow-emerald-900/25'
                    : 'relative rounded-3xl border border-gray-200 bg-white p-7 shadow-sm'
                }
              >
                {propio && (
                  <span className="absolute top-6 right-6 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold ring-1 ring-white/40">
                    Tu acceso
                  </span>
                )}
                <span
                  className={
                    propio
                      ? 'grid size-12 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/30'
                      : 'grid size-12 place-items-center rounded-2xl bg-[#e3f7ee] text-emerald-800'
                  }
                >
                  <Icono aria-hidden="true" className="size-6" strokeWidth={1.7} />
                </span>
                <h3 className={`mt-5 text-lg font-semibold ${propio ? 'text-white' : 'text-gray-900'}`}>
                  {modulo.titulo}
                </h3>
                <p className={`mt-1 text-sm ${propio ? 'text-emerald-50' : 'text-gray-600'}`}>
                  {modulo.resumen}
                </p>
                <ul className="mt-5 space-y-2.5">
                  {modulo.funciones.map((funcion) => (
                    <li key={funcion} className="flex gap-2.5 text-sm">
                      <Check
                        aria-hidden="true"
                        className={`mt-0.5 size-4 shrink-0 ${propio ? 'text-emerald-200' : 'text-emerald-600'}`}
                        strokeWidth={2.5}
                      />
                      <span className={propio ? 'text-white' : 'text-gray-700'}>{funcion}</span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
