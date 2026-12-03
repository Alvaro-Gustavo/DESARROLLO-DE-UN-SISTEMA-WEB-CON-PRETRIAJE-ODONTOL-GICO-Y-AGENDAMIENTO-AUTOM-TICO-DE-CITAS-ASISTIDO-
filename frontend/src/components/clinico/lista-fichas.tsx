'use client';

import { motion } from 'motion/react';
import { LockIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatearFechaYHora } from '@/lib/fecha';
import type { FichaClinicaRespuesta, PaginaRespuesta } from '@/types/api';

/**
 * Historial de actos clinicos, del mas reciente al mas antiguo.
 *
 * NO HAY BOTON DE EDITAR NI DE ELIMINAR EN NINGUNA FILA, y su ausencia es el
 * punto del componente. `fichas_clinicas` es un ledger append-only impuesto por
 * triggers de PostgreSQL: `UPDATE`, `DELETE` y `TRUNCATE` se rechazan con
 * SQLSTATE 23001. Pintar esos botones para que el servidor los rechace despues
 * seria prometer una operacion que el sistema no tiene.
 *
 * El candado de la cabecera no es decorativo: dice explicitamente por que.
 */

interface Props {
  readonly pagina: PaginaRespuesta<FichaClinicaRespuesta> | undefined;
  readonly numeroDePagina: number;
  readonly onCambiarPagina: (pagina: number) => void;
  readonly cargandoPagina: boolean;
}

export function ListaFichas({
  pagina,
  numeroDePagina,
  onCambiarPagina,
  cargandoPagina,
}: Props) {
  const fichas = pagina?.items ?? [];
  const totalPaginas = pagina?.totalPaginas ?? 1;

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LockIcon aria-hidden="true" className="size-3.5" />
        Historial inmutable: los actos registrados no se editan ni se eliminan.
      </p>

      <ul className="flex list-none flex-col gap-3 p-0">
        {fichas.map((ficha) => (
          <motion.li
            key={ficha.id}
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16 }}
            className="rounded-xl border border-border bg-card p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="text-sm font-semibold text-card-foreground">
                {formatearFechaYHora(ficha.creadoEn)}
              </h3>
              {ficha.citaId !== null && (
                <Badge variant="secondary">Vinculado a una cita</Badge>
              )}
            </div>

            {/*
              `diagnostico` y `notas` llegan descifrados desde el backend, pero
              en la base son columnas BYTEA con AES-256-GCM. Se pintan y ya: no
              se guardan en almacenamiento del navegador ni se registran en
              consola en ningun punto de esta pantalla.
            */}
            {ficha.diagnostico !== null && (
              <div className="mt-3">
                <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Diagnostico
                </h4>
                <p className="mt-1 text-sm whitespace-pre-wrap text-card-foreground">
                  {ficha.diagnostico}
                </p>
              </div>
            )}

            {ficha.notas !== null && (
              <div className="mt-3">
                <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Notas de evolucion
                </h4>
                <p className="mt-1 text-sm whitespace-pre-wrap text-card-foreground">
                  {ficha.notas}
                </p>
              </div>
            )}

            {ficha.diagnostico === null && ficha.notas === null && (
              <p className="mt-3 text-sm text-muted-foreground">
                Acto sin diagnostico ni notas registradas.
              </p>
            )}
          </motion.li>
        ))}
      </ul>

      {totalPaginas > 1 && (
        <nav
          aria-label="Paginacion del historial"
          className="flex items-center justify-between border-t border-border pt-3"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={numeroDePagina <= 1 || cargandoPagina}
            onClick={() => onCambiarPagina(numeroDePagina - 1)}
          >
            Anteriores
          </Button>

          {/* Region live: al paginar con teclado, el cambio se anuncia. */}
          <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            Pagina {numeroDePagina} de {totalPaginas}
            {pagina !== undefined && ` · ${pagina.total} actos`}
          </p>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={numeroDePagina >= totalPaginas || cargandoPagina}
            onClick={() => onCambiarPagina(numeroDePagina + 1)}
          >
            Siguientes
          </Button>
        </nav>
      )}
    </div>
  );
}
