import { MapPin, Phone } from 'lucide-react';
import Image from 'next/image';

import { CLINICA } from '@/lib/contenido/clinica';

export function PieDelPortal() {
  return (
    <footer id="contacto" className="scroll-mt-18 bg-emerald-950 text-emerald-50">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-3">
        <div>
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-xl bg-linear-to-br from-[#dcf7eb] to-[#8fdcbd]">
              <Image src="/marca_icono.png" alt="" width={32} height={32} />
            </span>
            <span>
              <span className="block text-xl font-bold text-white">{CLINICA.nombre}</span>
              <span className="block text-xs font-semibold tracking-[0.2em] text-emerald-300 uppercase">
                Clinica dental
              </span>
            </span>
          </div>
          <p className="mt-5 max-w-xs text-sm leading-relaxed text-emerald-100/80">{CLINICA.lema}</p>
        </div>

        <div>
          <h2 className="text-sm font-semibold tracking-widest text-emerald-300 uppercase">Contacto</h2>
          <ul className="mt-4 space-y-3">
            {CLINICA.telefonos.map((telefono) => (
              <li key={telefono.enlace}>
                <a href={telefono.enlace} className="inline-flex items-center gap-3 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-300">
                  <Phone aria-hidden="true" className="size-4 text-emerald-300" />
                  {telefono.visible}
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-semibold tracking-widest text-emerald-300 uppercase">Direccion</h2>
          <address className="mt-4 flex gap-3 not-italic">
            <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-300" />
            <span>
              {CLINICA.direccion.calle}
              <br />
              {CLINICA.direccion.zona}
            </span>
          </address>
          <p className="mt-4 text-sm text-emerald-100/80">
            {CLINICA.horarioDeAtencion ?? 'Consulta nuestros horarios de atencion por telefono.'}
          </p>
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="mx-auto max-w-7xl px-4 py-5 text-xs text-emerald-200/70 sm:px-6">
          © {new Date().getFullYear()} {CLINICA.nombre} · Clinica dental
        </p>
      </div>
    </footer>
  );
}
