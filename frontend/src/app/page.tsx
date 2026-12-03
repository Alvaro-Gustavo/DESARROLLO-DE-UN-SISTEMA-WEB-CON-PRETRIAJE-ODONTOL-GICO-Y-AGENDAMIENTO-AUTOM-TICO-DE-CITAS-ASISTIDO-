import type { Metadata } from 'next';

import { HeroCarousel } from '@/components/landing/HeroCarousel';
import { LandingHeader } from '@/components/landing/LandingHeader';
import styles from '@/components/landing/landing.module.css';
import { enlaceTikTokLive } from '@/config/enlaceTikTokLive';
import { heroSlides } from '@/config/heroSlides';

export const metadata: Metadata = {
  title: 'Duodent | Clínica dental',
  description: 'Explora los servicios de Duodent y accede a tu cuenta de paciente.',
};

export default async function PaginaRaiz({ searchParams }: PageProps<'/'>) {
  const { servicio } = await searchParams;

  return (
    <div className={styles.page}>
      <LandingHeader tiktokLiveUrl={enlaceTikTokLive()} />
      <main className={styles.main}>
        <h1 className={styles.title}>
          A un click del{' '}
          <span className={styles.titleLine}>
            <strong>SERVICIO</strong> que necesitas
          </span>
        </h1>
        <HeroCarousel
          slides={heroSlides}
          servicioInicial={typeof servicio === 'string' ? servicio : undefined}
        />
      </main>
    </div>
  );
}
