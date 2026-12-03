'use client';

import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import Image from 'next/image';
import Link from 'next/link';
import { useId, useRef, useState, type FormEvent } from 'react';

import type { HeroSlide } from '@/types/carousel';

import styles from './landing.module.css';

const posicionDeTarjeta = {
  anterior: { x: '-46%', scale: 0.76, rotateY: 24, opacity: 0.68 },
  activa: { x: '0%', scale: 1, rotateY: 0, opacity: 1 },
  siguiente: { x: '46%', scale: 0.76, rotateY: -24, opacity: 0.68 },
};

export function HeroCarousel({
  slides,
  servicioInicial,
}: {
  slides: readonly HeroSlide[];
  servicioInicial?: string;
}) {
  const idCarrusel = useId();
  const inicioDelGesto = useRef<{ x: number; y: number } | null>(null);
  const reducirMovimiento = useReducedMotion();
  const [idElegido, setIdElegido] = useState<string>();
  const idActivo = idElegido ?? servicioInicial;
  const total = slides.length;
  const indiceActivo = Math.max(0, slides.findIndex(({ id }) => id === idActivo));
  const activa = slides[indiceActivo];

  if (!activa) return null;

  const navegar = (paso: -1 | 1) => {
    setIdElegido((actual) => {
      const indice = Math.max(0, slides.findIndex(({ id }) => id === (actual ?? servicioInicial)));
      return slides[(indice + paso + total) % total].id;
    });
  };

  function seleccionar(evento: FormEvent<HTMLFormElement>) {
    const boton = (evento.nativeEvent as SubmitEvent).submitter;
    if (!(boton instanceof HTMLButtonElement)) return;
    evento.preventDefault();
    setIdElegido(boton.value);
  }

  const indiceAnterior = (indiceActivo - 1 + total) % total;
  const indiceSiguiente = (indiceActivo + 1) % total;
  const visibles = slides.flatMap<{
    slide: HeroSlide;
    lugar: keyof typeof posicionDeTarjeta;
  }>((slide, indice) => {
    if (indice === indiceActivo) return [{ slide, lugar: 'activa' }];
    if (indice === indiceSiguiente) return [{ slide, lugar: 'siguiente' }];
    if (indice === indiceAnterior) return [{ slide, lugar: 'anterior' }];
    return [];
  });

  return (
    <section
      className={styles.carousel}
      aria-label="Servicios de Duodent"
      aria-roledescription="carrusel"
      onKeyDown={(evento) => {
        if (total <= 1 || (evento.key !== 'ArrowLeft' && evento.key !== 'ArrowRight')) return;
        evento.preventDefault();
        navegar(evento.key === 'ArrowLeft' ? -1 : 1);
      }}
    >
      <motion.div
        id={idCarrusel}
        className={styles.stage}
        onPointerDown={(evento) => {
          inicioDelGesto.current = { x: evento.clientX, y: evento.clientY };
        }}
        onClickCapture={(evento) => {
          const inicio = inicioDelGesto.current;
          inicioDelGesto.current = null;
          if (evento.detail === 0 || !inicio) return;

          const distanciaX = Math.abs(evento.clientX - inicio.x);
          const distanciaY = Math.abs(evento.clientY - inicio.y);
          if (distanciaX >= 45 && distanciaX > distanciaY) evento.preventDefault();
        }}
        onPanEnd={total > 1 ? (_, gesto) => {
          if (Math.abs(gesto.offset.x) >= 45 && Math.abs(gesto.offset.x) > Math.abs(gesto.offset.y)) {
            navegar(gesto.offset.x > 0 ? -1 : 1);
          }
        } : undefined}
      >
        {visibles.map(({ slide, lugar }) => (
          <motion.article
            key={slide.id}
            initial={false}
            animate={posicionDeTarjeta[lugar]}
            transition={reducirMovimiento ? { duration: 0 } : { type: 'spring', bounce: 0.09, duration: 0.62 }}
            className={styles.slide}
            data-active={lugar === 'activa'}
          >
            <Link
              href={`/servicios/${encodeURIComponent(slide.id)}`}
              aria-label={`Ver servicio: ${slide.titulo}`}
              className={styles.slideLink}
            >
              <Image
                src={slide.imagen.src}
                alt={lugar === 'activa' ? slide.imagen.alt : ''}
                fill
                sizes="(max-width: 680px) 88vw, (max-width: 1180px) 61vw, 720px"
                fetchPriority={lugar === 'activa' ? 'high' : 'auto'}
                className={styles.slideImage}
                style={{ objectPosition: slide.imagen.encuadre }}
                draggable={false}
              />
              <div className={styles.caption} aria-hidden={lugar !== 'activa'}>
                <div>
                  <h2>{slide.titulo}</h2>
                  <p>{slide.subtitulo}</p>
                </div>
                <span className={styles.slideAction} aria-hidden="true">
                  Ver servicio <ArrowUpRight size={17} />
                </span>
              </div>
            </Link>
          </motion.article>
        ))}
      </motion.div>

      {total > 1 && (
        <form action="/" method="get" onSubmit={seleccionar} className={styles.controls}>
          <button
            type="submit"
            name="servicio"
            value={slides[indiceAnterior].id}
            aria-label="Servicio anterior"
            aria-controls={idCarrusel}
          >
            <ArrowLeft aria-hidden="true" size={21} />
          </button>

          <div className={styles.dots} aria-label="Elegir servicio" role="group">
            {slides.map(({ id, titulo }, indice) => (
              <button
                key={id}
                type="submit"
                name="servicio"
                value={id}
                aria-label={titulo}
                aria-pressed={indice === indiceActivo}
                aria-controls={idCarrusel}
              >
                <span />
              </button>
            ))}
          </div>

          <button
            type="submit"
            name="servicio"
            value={slides[indiceSiguiente].id}
            aria-label="Servicio siguiente"
            aria-controls={idCarrusel}
          >
            <ArrowRight aria-hidden="true" size={21} />
          </button>
          <p className="sr-only" role="status">
            {activa.titulo}. Servicio {indiceActivo + 1} de {total}.
          </p>
        </form>
      )}
    </section>
  );
}
