'use client';

import { Loader2Icon } from 'lucide-react';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ETIQUETA_DE_MOVIMIENTO } from '@/lib/dinero';
import { formatearFecha } from '@/lib/fecha';
import { formatearImporte } from '@/lib/formato';
import type { EstadoDeCuentaRespuesta, RegistrarAbono } from '@/types/api';

/**
 * Pestaña «Estado de cuenta» de la caja: cuanto costo, cuanto se abono, cuanto
 * falta, y el registro del siguiente abono (plan de pagos).
 *
 * LAS CIFRAS LAS CALCULA EL BACKEND sobre todo el ledger del paciente; aqui no
 * se suma nada. Es la diferencia con el extracto de la otra pestaña, que suma
 * la pagina que tiene cargada.
 *
 * NO HAY NADA CLINICO QUE PINTAR, y no por filtro: la respuesta del endpoint no
 * trae ningun campo clinico. Del tratamiento llega su NOMBRE —el concepto que se
 * cobra— y la fecha de la cita, que recepcion ya ve en la agenda.
 */

const PATRON_IMPORTE = /^(0|[1-9]\d*)(\.\d{1,2})?$/u;

/** '150.5' -> 15050n. Solo para comparar importes ya validados. */
const aCentavos = (importe: string): bigint => {
  const negativo = importe.startsWith('-');
  const [entera = '0', fraccion = ''] = (negativo ? importe.slice(1) : importe).split('.');
  const magnitud = BigInt(entera) * 100n + BigInt(fraccion.padEnd(2, '0').slice(0, 2));
  return negativo ? -magnitud : magnitud;
};

interface Props {
  readonly estado: EstadoDeCuentaRespuesta;
  readonly onRegistrar: (cuerpo: RegistrarAbono, alTerminar: () => void) => void;
  readonly enviando: boolean;
}

export function EstadoDeCuenta({ estado, onRegistrar, enviando }: Props) {
  const idMonto = useId();
  const idCita = useId();
  const [monto, setMonto] = useState('');
  const [citaId, setCitaId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const saldo = aCentavos(estado.saldo);
  const deuda = saldo > 0n ? estado.saldo : '0.00';

  // Las citas que tienen movimientos: a ellas se puede imputar el abono.
  const citas = [
    ...new Map(
      estado.movimientos
        .filter((m) => m.cita !== null)
        .map((m) => [m.cita!.id, m.cita!] as const),
    ).values(),
  ];

  const montoValido = PATRON_IMPORTE.test(monto.trim()) && aCentavos(monto.trim()) > 0n;
  const superaLaDeuda = montoValido && aCentavos(monto.trim()) > saldo;

  function registrar(): void {
    if (!montoValido) {
      setError('Escriba un importe mayor que cero, con punto y dos decimales como maximo (150.00).');
      return;
    }
    setError(null);
    onRegistrar(
      {
        pacienteId: estado.paciente.id,
        monto: monto.trim(),
        ...(citaId === '' ? {} : { citaId }),
      },
      () => {
        setMonto('');
        setCitaId('');
      },
    );
  }

  return (
    <div className="space-y-6">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Cifra etiqueta="Costo total de tratamientos" valor={formatearImporte(estado.costoTotal)} />
        <Cifra etiqueta="Abonado" valor={formatearImporte(estado.abonado)} tono="esmeralda" />
        {saldo > 0n ? (
          <Cifra etiqueta="Saldo deudor" valor={formatearImporte(estado.saldo)} tono="ambar" />
        ) : saldo < 0n ? (
          <Cifra
            etiqueta="Saldo a favor del paciente"
            valor={formatearImporte(estado.saldo.slice(1))}
            tono="esmeralda"
          />
        ) : (
          <Cifra etiqueta="Saldo deudor" valor="Al dia" tono="esmeralda" />
        )}
      </dl>

      {(aCentavos(estado.reembolsado) !== 0n || aCentavos(estado.ajustes) !== 0n) && (
        <p className="text-xs text-muted-foreground">
          El saldo incluye devoluciones por {formatearImporte(estado.reembolsado)} y
          ajustes de administracion por {formatearImporte(estado.ajustes)}.
        </p>
      )}

      <form
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          registrar();
        }}
        className="space-y-4 rounded-xl border border-border bg-muted/30 p-4"
        aria-label="Registrar abono"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-medium text-foreground">Registrar abono</h3>
          <p className="text-xs text-muted-foreground">
            Pendiente: {formatearImporte(deuda)}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={idMonto}>Importe del abono</Label>
            <div className="flex gap-2">
              <Input
                id={idMonto}
                inputMode="decimal"
                autoComplete="off"
                placeholder="150.00"
                value={monto}
                onChange={(evento) => setMonto(evento.target.value)}
                aria-invalid={error !== null}
              />
              {saldo > 0n && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMonto(estado.saldo)}
                >
                  Saldar
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={idCita}>Imputar a una cita (opcional)</Label>
            <select
              id={idCita}
              value={citaId}
              onChange={(evento) => setCitaId(evento.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Abono a cuenta</option>
              {citas.map((cita) => (
                <option key={cita.id} value={cita.id}>
                  {cita.tratamiento} · {formatearFecha(cita.fechaHoraInicio)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {superaLaDeuda && (
          <p className="text-xs text-amber-800">
            El abono supera lo pendiente: la diferencia quedara como saldo a favor del paciente.
          </p>
        )}

        <Button type="submit" disabled={enviando} aria-busy={enviando}>
          {enviando && <Loader2Icon aria-hidden="true" className="animate-spin" />}
          Registrar abono
        </Button>
      </form>

      <section aria-label="Movimientos de la cuenta" className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">Movimientos</h3>
        {estado.movimientos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Esta cuenta no tiene movimientos.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {estado.movimientos.map((m) => {
              const reduce = m.monto.startsWith('-');
              return (
                <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block font-medium text-foreground">
                      {ETIQUETA_DE_MOVIMIENTO[m.tipoMovimiento]}
                      {m.cita !== null && ` · ${m.cita.tratamiento}`}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {formatearFecha(m.registradoEn)}
                      {m.cita !== null &&
                        ` · cita del ${formatearFecha(m.cita.fechaHoraInicio)}`}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 tabular-nums font-medium ${
                      reduce ? 'text-emerald-700' : 'text-foreground'
                    }`}
                  >
                    {formatearImporte(m.monto)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {estado.totalMovimientos > estado.movimientos.length && (
          <p className="text-xs text-muted-foreground">
            Se muestran los ultimos {estado.movimientos.length} de{' '}
            {estado.totalMovimientos} movimientos. Las cifras de arriba los
            incluyen todos.
          </p>
        )}
      </section>
    </div>
  );
}

const TONOS = {
  neutro: 'text-foreground',
  esmeralda: 'text-emerald-700',
  ambar: 'text-amber-700',
} as const;

function Cifra({
  etiqueta,
  valor,
  tono = 'neutro',
}: {
  readonly etiqueta: string;
  readonly valor: string;
  readonly tono?: keyof typeof TONOS;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <dt className="text-xs font-medium text-muted-foreground">{etiqueta}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${TONOS[tono]}`}>
        {valor}
      </dd>
    </div>
  );
}
