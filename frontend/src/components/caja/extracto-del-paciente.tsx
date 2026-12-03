'use client';

import { motion } from 'motion/react';

import { SinMovimientos } from './estados-caja';
import { Badge } from '@/components/ui/badge';
import { ETIQUETA_DE_MOVIMIENTO, calcularSaldo } from '@/lib/dinero';
import { formatearFechaYHora } from '@/lib/fecha';
import { formatearImporte, sentidoDelMovimiento } from '@/lib/formato';
import type { PaginaRespuesta, TransaccionRespuesta } from '@/types/api';

/**
 * Extracto del ledger de un paciente y su saldo.
 *
 * EL SALDO SE CALCULA AQUI PORQUE EL BACKEND NO LO EXPONE —no hay endpoint de
 * saldo, es deuda registrada—, y eso obliga a dos precauciones que no son
 * opcionales:
 *
 * 1. La suma se hace en centavos enteros con `BigInt` (`sumarImportes`). Sumar
 *    veinte importes en coma flotante produce un total que no cuadra con sus
 *    lineas por unos centavos, y el paciente que discute un cargo en el
 *    mostrador tiene la calculadora delante.
 *
 * 2. Si el extracto tiene mas de una pagina, la cifra NO es el saldo de la
 *    cuenta: es la suma de lo que se ve. La etiqueta cambia en consecuencia. Un
 *    total al pie de una pagina se lee como el saldo total aunque no lo sea.
 *
 * El SIGNO tampoco se maquilla. En este ledger un negativo es un pago recibido:
 * pintarlo en rojo como si fuera malo invertiria su lectura contable.
 */

interface Props {
  readonly extracto: PaginaRespuesta<TransaccionRespuesta> | undefined;
}

export function ExtractoDelPaciente({ extracto }: Props) {
  const { saldo, esCompleto, movimientosSumados } = calcularSaldo(extracto);
  const movimientos = extracto?.items ?? [];
  const saldoNegativo = saldo.startsWith('-');

  return (
    <section
      aria-label="Estado de cuenta del paciente"
      className="space-y-4"
    >
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {esCompleto ? 'Saldo de la cuenta' : 'Suma de los movimientos mostrados'}
        </p>
        <motion.p
          key={saldo}
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="mt-1 text-2xl font-semibold tabular-nums text-card-foreground"
        >
          {formatearImporte(saldo)}
        </motion.p>
        <p className="mt-1 text-xs text-muted-foreground">
          {saldoNegativo
            ? 'Saldo a favor del paciente.'
            : saldo === '0.00'
              ? 'La cuenta esta al dia.'
              : 'Importe pendiente de pago.'}
        </p>

        {!esCompleto && (
          <p role="status" className="mt-2 text-xs text-amber-800">
            Hay mas movimientos de los que caben en una pagina. Esta cifra suma
            los {movimientosSumados} mostrados y no es el saldo total de la
            cuenta.
          </p>
        )}
      </div>

      {movimientos.length === 0 ? (
        <SinMovimientos />
      ) : (
        <ul className="flex list-none flex-col gap-2 p-0">
          {movimientos.map((movimiento) => {
            const reduceDeuda =
              sentidoDelMovimiento(movimiento.monto) === 'reduce-deuda';

            return (
              <li
                key={movimiento.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm text-card-foreground">
                    {ETIQUETA_DE_MOVIMIENTO[movimiento.tipoMovimiento]}
                    {movimiento.esCorrectivo && (
                      <Badge variant="secondary">Correctivo</Badge>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatearFechaYHora(movimiento.registradoEn)}
                  </p>
                </div>

                <p
                  className={`shrink-0 text-sm font-semibold tabular-nums ${
                    reduceDeuda ? 'text-emerald-800' : 'text-card-foreground'
                  }`}
                >
                  {/*
                    Se muestra `monto` con su signo, no `importe`: el signo ES el
                    dato. Un extracto sin signos obliga a deducir el sentido de
                    cada linea desde su etiqueta.
                  */}
                  {formatearImporte(movimiento.monto)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
