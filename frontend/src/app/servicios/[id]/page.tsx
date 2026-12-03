import { ArrowLeft, ArrowUpRight, CalendarDays, Check } from 'lucide-react';
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { LandingHeader } from '@/components/landing/LandingHeader';
import portada from '@/components/landing/landing.module.css';
import { enlaceTikTokLive } from '@/config/enlaceTikTokLive';
import { heroSlides } from '@/config/heroSlides';

import styles from './servicio.module.css';

type Props = { params: Promise<{ id: string }> };

function buscarServicio(id: string) {
  return heroSlides.find((servicio) => servicio.id === id);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const servicio = buscarServicio((await params).id);
  if (!servicio) notFound();

  return {
    title: `${servicio.titulo} | Duodent`,
    description: servicio.subtitulo,
  };
}

export default async function PaginaDeServicio({ params }: Props) {
  const servicio = buscarServicio((await params).id);
  if (!servicio) notFound();

  return (
    <div className={portada.page}>
      <LandingHeader tiktokLiveUrl={enlaceTikTokLive()} />
      <main className={styles.main}>
        <Link
          href={{ pathname: '/', query: { servicio: servicio.id } }}
          className={styles.back}
        >
          <ArrowLeft size={17} aria-hidden="true" />
          Volver a los servicios
        </Link>

        <article className={styles.detail}>
          <div className={styles.photo}>
            <Image
              src={servicio.imagen.src}
              alt={servicio.imagen.alt}
              fill
              sizes="(max-width: 760px) 92vw, (max-width: 1200px) 48vw, 570px"
              fetchPriority="high"
              style={{ objectPosition: servicio.imagen.encuadre }}
            />
          </div>

          <div className={styles.info}>
            <h1>{servicio.titulo}</h1>
            <p className={styles.description}>{servicio.detalle.descripcion}</p>

            <section aria-labelledby="titulo-consulta">
              <h2 id="titulo-consulta" className={styles.sectionTitle}>Qué se puede revisar en consulta</h2>
              <ul className={styles.topics}>
                {servicio.detalle.aspectos.map(({ titulo, texto }) => (
                  <li key={titulo}>
                    <span className={styles.check} aria-hidden="true"><Check size={19} /></span>
                    <div>
                      <h3>{titulo}</h3>
                      <p>{texto}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <Link href="/portal-paciente#reservar-cita" className={styles.booking}>
              <CalendarDays size={20} aria-hidden="true" />
              Ir a reservas
              <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </article>
      </main>
    </div>
  );
}
