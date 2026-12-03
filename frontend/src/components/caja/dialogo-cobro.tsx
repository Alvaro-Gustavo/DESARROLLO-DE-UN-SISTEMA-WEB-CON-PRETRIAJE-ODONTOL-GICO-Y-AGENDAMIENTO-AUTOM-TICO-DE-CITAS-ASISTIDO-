'use client';

import { Loader2Icon } from 'lucide-react';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ETIQUETA_DE_MOVIMIENTO, montoConSigno } from '@/lib/dinero';
import { formatearImporte } from '@/lib/formato';
import { PATRON_IMPORTE } from '@/lib/validacion/tratamiento';
import type {
  PacienteRespuesta,
  RegistrarMovimiento,
  TipoMovimientoFinanciero,
} from '@/types/api';

/**
 * Registro de un movimiento en el ledger.
 *
 * TRES DECISIONES QUE PROTEGEN EL DINERO:
 *
 * 1. Se teclea un importe POSITIVO. Nadie escribe "-500" para registrar un
 *    cobro. El signo lo pone `montoConSigno` segun el tipo, que es la regla del
 *    dominio: CARGO y REEMBOLSO suman deuda, PAGO la resta.
 *
 * 2. La cifra que se va a guardar se MUESTRA con su signo antes de enviar. El
 *    ledger es inmutable —sus triggers rechazan UPDATE y DELETE con SQLSTATE
 *    23001—, asi que un asiento equivocado no se corrige: se compensa con un
 *    AJUSTE que solo puede registrar un SUPERADMIN. La revision previa es la
 *    unica oportunidad real.
 *
 * 3. NO HAY AJUSTE en este dialogo. `POST /transacciones` no lo acepta —usa
 *    `@IsIn` sobre los tipos de registro directo— y su endpoint propio esta
 *    reservado a SUPERADMIN.
 *
 * LO QUE NO SE PUEDE REGISTRAR: el metodo de pago. La tabla no tiene esa
 * columna y el DTO no acepta el campo. La caja no distingue efectivo de
 * transferencia, y se dice en pantalla.
 */

const TIPOS: readonly Exclude<TipoMovimientoFinanciero, 'AJUSTE'>[] = [
  'PAGO',
  'CARGO',
  'REEMBOLSO',
];

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  readonly paciente: PacienteRespuesta;
  readonly importeSugerido: string;
  readonly onRegistrar: (cuerpo: RegistrarMovimiento) => void;
  readonly enviando: boolean;
}

export function DialogoCobro({
  abierto,
  onCambioApertura,
  paciente,
  importeSugerido,
  onRegistrar,
  enviando,
}: Props) {
  const idTipo = useId();
  const idImporte = useId();

  const [tipo, setTipo] =
    useState<Exclude<TipoMovimientoFinanciero, 'AJUSTE'>>('PAGO');
  const [importe, setImporte] = useState(importeSugerido);
  const [validado, setValidado] = useState(false);

  const limpio = importe.trim();
  const importeValido = PATRON_IMPORTE.test(limpio) && limpio !== '0' && limpio !== '0.00';
  const montoFinal = importeValido ? montoConSigno(tipo, limpio) : undefined;

  function manejarEnvio() {
    setValidado(true);
    if (montoFinal === undefined) {
      return;
    }
    onRegistrar({
      pacienteId: paciente.id,
      tipoMovimiento: tipo,
      monto: montoFinal,
    });
  }

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar movimiento</DialogTitle>
          <DialogDescription>
            En la cuenta de {paciente.nombreCompleto}. El asiento es definitivo:
            el ledger no admite correcciones, solo compensaciones registradas por
            administracion.
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          onSubmit={(evento) => {
            evento.preventDefault();
            manejarEnvio();
          }}
          className="space-y-5"
        >
          <div className="space-y-2">
            <Label htmlFor={idTipo}>Tipo de movimiento</Label>
            <select
              id={idTipo}
              value={tipo}
              onChange={(evento) =>
                setTipo(
                  evento.target.value as Exclude<TipoMovimientoFinanciero, 'AJUSTE'>,
                )
              }
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {TIPOS.map((opcion) => (
                <option key={opcion} value={opcion}>
                  {ETIQUETA_DE_MOVIMIENTO[opcion]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor={idImporte}>Importe</Label>
            <Input
              id={idImporte}
              /* Texto, no `type="number"`: el navegador convertiria a flotante. */
              inputMode="decimal"
              value={importe}
              onChange={(evento) => setImporte(evento.target.value)}
              autoComplete="off"
              aria-invalid={validado && !importeValido}
              aria-describedby={`${idImporte}-ayuda`}
              placeholder="150.00"
            />
            <p id={`${idImporte}-ayuda`} className="text-xs text-muted-foreground">
              Escriba el importe en positivo. El signo contable lo aplica el
              sistema segun el tipo.
            </p>
            {validado && !importeValido && (
              <p role="alert" className="text-sm text-destructive">
                Escriba un importe mayor que cero, con punto decimal y dos
                decimales como maximo.
              </p>
            )}
          </div>

          {/*
            Confirmacion explicita de lo que se va a escribir, con el signo ya
            aplicado. Es la ultima revision posible sobre un registro que no se
            podra modificar.
          */}
          {montoFinal !== undefined && (
            <p
              role="status"
              className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
            >
              Se registrara{' '}
              <span className="font-semibold tabular-nums">
                {formatearImporte(montoFinal)}
              </span>{' '}
              como {ETIQUETA_DE_MOVIMIENTO[tipo].toLowerCase()}.{' '}
              <span className="text-muted-foreground">
                {montoFinal.startsWith('-')
                  ? 'Reduce lo que el paciente debe.'
                  : 'Aumenta lo que el paciente debe.'}
              </span>
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            El sistema no registra el metodo de pago: el ledger no tiene esa
            columna.
          </p>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onCambioApertura(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={enviando} aria-busy={enviando}>
              {enviando && <Loader2Icon aria-hidden="true" className="animate-spin" />}
              Registrar movimiento
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
