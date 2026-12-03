'use client';

import { ArrowUpRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';

import styles from './landing.module.css';

function suscribirAlScroll(actualizar: () => void) {
  window.addEventListener('scroll', actualizar, { passive: true });
  return () => window.removeEventListener('scroll', actualizar);
}

export function LandingHeader({ tiktokLiveUrl }: { tiktokLiveUrl: string }) {
  const desplazado = useSyncExternalStore(
    suscribirAlScroll,
    () => window.scrollY > 12,
    () => false,
  );

  return (
    <header className={styles.header}>
      <div className={styles.navShell} data-scrolled={desplazado}>
        <Link href="/" className={styles.brand} aria-label="Duodent, inicio">
          <span className={styles.brandMark}>
            <Image src="/marca_icono.png" alt="" width={30} height={30} />
          </span>
          <span>Duodent</span>
        </Link>

        <a
          href={tiktokLiveUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.live}
        >
          <span className={styles.liveDot} aria-hidden="true" />
          TikTok Live
          <ArrowUpRight size={14} aria-hidden="true" />
          <span className="sr-only"> (abre en otra pestaña)</span>
        </a>

        <nav aria-label="Cuenta de paciente" className={styles.actions}>
          <Link href="/login" className={styles.signIn}>Iniciar Sesión</Link>
          <Link href="/registro" className={styles.signUp}>
            Crear Cuenta
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </nav>
      </div>
    </header>
  );
}
