'use client';

import {
  Award,
  Crown,
  Cpu,
  HeartPulse,
  type LucideIcon,
  ScanLine,
  Smile,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import Image from 'next/image';

import { ServiciosPublicados } from './servicios-publicados';
import {
  CLINICA,
  type IconoDeServicio,
  SERVICIOS,
} from '@/lib/contenido/clinica';

/** El contenido nombra el icono; el componente decide cual dibujar. */
const ICONOS: Readonly<Record<IconoDeServicio, LucideIcon>> = {
  ortodoncia: Smile,
  endodoncia: Stethoscope,
  protesis: Crown,
  implantologia: ScanLine,
};

const VENTAJAS = [
  {
    icono: Cpu,
    titulo: 'Tecnologia avanzada',
    texto: 'Equipamiento moderno para diagnosticos precisos y tratamientos mas comodos.',
  },
  {
    icono: HeartPulse,
    titulo: 'Atencion personalizada',
    texto: 'Cada plan de tratamiento se disena a partir de tu caso, no de una plantilla.',
  },
  {
    icono: Sparkles,
    titulo: 'Seguimiento digital',
    texto: 'Tus citas y presupuestos quedan registrados y disponibles en esta plataforma.',
  },
] as const;

export function SeccionServicios() {
  return (
    <>
      <section id="servicios" aria-labelledby="titulo-servicios" className="scroll-mt-18 py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold tracking-widest text-emerald-700 uppercase">
              Nuestros servicios
            </p>
            <h2 id="titulo-servicios" className="mt-3 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
              Especialidades para cada etapa de tu sonrisa
            </h2>
          </div>

          {/*
            EL CONTENIDO QUE RECEPCION PUBLICA MANDA SOBRE EL FIJO.

            `ServiciosPublicados` consulta `GET /servicios-portal` y, si hay
            servicios publicados, pinta sus tarjetas con imagen y ventana modal.
            Si no hay ninguno —o si la peticion falla— cae a la rejilla de
            especialidades de abajo, que es la que esta portada tuvo siempre.

            Ese repliegue es deliberado: una portada que dependiera de una tabla
            recien creada para no verse roto es una portada que se rompe el primer
            dia. Mientras el panel este vacio, nadie nota que el gestor existe.
          */}
          <ServiciosPublicados>
          <ul className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {SERVICIOS.map((servicio) => {
              const Icono = ICONOS[servicio.icono];
              return (
                <li
                  key={servicio.nombre}
                  className="group rounded-3xl border border-gray-200 bg-white p-7 shadow-sm transition hover:-translate-y-1 hover:border-emerald-200 hover:shadow-xl hover:shadow-emerald-900/10"
                >
                  <span className="grid size-14 place-items-center rounded-2xl bg-linear-to-br from-[#dcf7eb] to-[#a8e6cf] text-emerald-800 transition group-hover:from-emerald-600 group-hover:to-teal-600 group-hover:text-white">
                    <Icono aria-hidden="true" className="size-7" strokeWidth={1.6} />
                  </span>
                  <h3 className="mt-6 text-lg font-semibold text-gray-900">{servicio.nombre}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-gray-600">{servicio.descripcion}</p>
                </li>
              );
            })}
          </ul>
          </ServiciosPublicados>
        </div>
      </section>

      <section aria-labelledby="titulo-ventajas" className="bg-[#f2fbf7] py-20 sm:py-24">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-2 lg:gap-16">
          <div className="relative">
            <div aria-hidden="true" className="absolute -inset-3 -z-0 rounded-[2rem] bg-linear-to-br from-emerald-200 to-teal-100 sm:-inset-4" />
            <Image
              src="/Img_trabajo.png"
              alt="Odontologo realizando una limpieza con instrumental de precision"
              width={731}
              height={431}
              sizes="(min-width: 1024px) 600px, 100vw"
              className="relative w-full rounded-3xl object-cover shadow-xl"
            />
          </div>

          <div>
            <p className="text-sm font-semibold tracking-widest text-emerald-700 uppercase">
              Por que elegirnos
            </p>
            <h2 id="titulo-ventajas" className="mt-3 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">
              Resultados brillantes, con tecnologia y cercania
            </h2>
            <ul className="mt-8 space-y-6">
              {VENTAJAS.map(({ icono: Icono, titulo, texto }) => (
                <li key={titulo} className="flex gap-4">
                  <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-emerald-700 text-white shadow-md shadow-emerald-900/20">
                    <Icono aria-hidden="true" className="size-6" strokeWidth={1.7} />
                  </span>
                  <div>
                    <h3 className="font-semibold text-gray-900">{titulo}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-gray-600">{texto}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-emerald-800">
              <Award aria-hidden="true" className="size-5" />
              {CLINICA.lema}
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
