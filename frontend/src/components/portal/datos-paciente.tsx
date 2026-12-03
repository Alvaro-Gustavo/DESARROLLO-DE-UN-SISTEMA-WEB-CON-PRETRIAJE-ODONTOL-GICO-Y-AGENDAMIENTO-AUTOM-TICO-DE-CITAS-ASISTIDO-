'use client';

import {
  CakeIcon,
  HourglassIcon,
  PhoneIcon,
  UserRoundIcon,
} from 'lucide-react';
import { formatearImporte } from '@/lib/formato';
import type { PacienteRespuesta, PresupuestoRespuesta } from '@/types/api';

function formatearFecha(fecha: string): string {
  return new Date(`${fecha}T00:00:00`).toLocaleDateString('es-BO', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function Dato({
  etiqueta,
  valor,
  icono: Icono,
}: {
  etiqueta: string;
  valor: string;
  icono: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl bg-slate-50 p-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700">
        <Icono aria-hidden className="size-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-sm text-slate-500">{etiqueta}</dt>
        <dd className="mt-0.5 text-base font-medium break-words text-slate-900">
          {valor}
        </dd>
      </div>
    </div>
  );
}

export function DatosPaciente({
  ficha,
  presupuestos,
}: {
  readonly ficha: PacienteRespuesta;
  readonly presupuestos: readonly PresupuestoRespuesta[];
}) {
  return (
    <div className="space-y-5">
      <section
        aria-label="Sus datos registrados"
        className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
      >
        <h2 className="text-base font-semibold text-gray-900">
          Datos que la clinica guarda sobre usted
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          Tiene derecho a conocerlos y a pedir su correccion (Habeas Data, Art.
          130 de la Constitucion).
        </p>

        <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Dato
            etiqueta="Nombre completo"
            valor={ficha.nombreCompleto}
            icono={UserRoundIcon}
          />
          <Dato
            etiqueta="Fecha de nacimiento"
            valor={formatearFecha(ficha.fechaNacimiento)}
            icono={CakeIcon}
          />
          <Dato
            etiqueta="Edad"
            valor={`${ficha.edad} anos${
              ficha.esMenorDeEdad ? ' · menor de edad' : ''
            }`}
            icono={HourglassIcon}
          />
          <Dato
            etiqueta="Telefono de contacto"
            valor={ficha.telefonoContacto ?? 'Sin telefono registrado'}
            icono={PhoneIcon}
          />
        </dl>

        <p className="mt-4 text-sm text-gray-600">
          Si algun dato no es correcto, indiquelo en recepcion.
        </p>
      </section>
      <details className="rounded-2xl border border-slate-200 bg-white p-5">
        <summary className="cursor-pointer font-semibold text-slate-900">
          Mis presupuestos
        </summary>
        <section
          aria-label="Sus presupuestos"
          className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
        >
          <h2 className="text-base font-semibold text-gray-900">
            Presupuestos que le ofrecieron
          </h2>

          {presupuestos.length === 0 ? (
            <p className="mt-2 text-sm text-gray-600">No tiene presupuestos.</p>
          ) : (
            <ul className="mt-3 list-none space-y-2 p-0">
              {presupuestos.map((presupuesto) => (
                <li
                  key={presupuesto.id}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-200 py-2 last:border-b-0"
                >
                  <span className="text-sm font-medium tabular-nums text-gray-800">
                    {formatearImporte(presupuesto.total)}
                  </span>
                  <span className="text-sm text-gray-600">
                    {presupuesto.estado}
                    {presupuesto.fechaVencimiento !== null &&
                      ` · vence el ${formatearFecha(
                        presupuesto.fechaVencimiento.slice(0, 10),
                      )}`}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-3 text-sm text-gray-600">
            Para aceptar o rechazar un presupuesto, hable con recepcion: desde
            aqui solo puede consultarlos.
          </p>
        </section>
      </details>
      <p className="text-sm text-slate-600">
        Su historial clinico no se puede consultar desde este portal. Solicitelo
        en recepcion.
      </p>
    </div>
  );
}
