'use client';

import { Loader2Icon, Trash2Icon } from 'lucide-react';
import { useId, useMemo, useState } from 'react';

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
import { formatearImporte } from '@/lib/formato';
import { useCatalogoOfertable } from '@/lib/query/use-agenda';
import { PATRON_IMPORTE } from '@/lib/validacion/tratamiento';
import type {
  CrearPresupuesto,
  DoctorListadoRespuesta,
  ItemPresupuesto,
  PacienteRespuesta,
} from '@/types/api';

/**
 * Emision de un presupuesto.
 *
 * UN PRESUPUESTO ES DE UN SOLO ODONTOLOGO, y esa restriccion da forma al
 * dialogo entero. El catalogo esta aislado por doctor
 * —`@@unique([doctorId, nombre])`— porque los tres profesionales fijan sus
 * propias tarifas: "corona de porcelana" puede costar distinto segun quien la
 * haga. Mezclar lineas de dos catalogos produciria una oferta que ningun
 * profesional respalda, asi que primero se elige doctor y solo despues aparecen
 * sus tratamientos. Cambiar de doctor vacia las lineas ya añadidas, por el mismo
 * motivo por el que el dialogo de agendar limpia el tratamiento al cambiar de
 * odontologo.
 *
 * EL PRECIO SE PUEDE EDITAR, y no es un descuido. La linea del presupuesto
 * CONGELA su propio `precioUnitario`; el catalogo solo aporta el precio base de
 * hoy. Permitir ajustarlo es lo que hace posible un descuento o un precio
 * pactado, y que la oferta siga diciendo manana lo que se ofrecio hoy aunque la
 * tarifa cambie.
 *
 * LOS IMPORTES SON CADENAS, NUNCA NUMEROS. El backend los valida con un regex y
 * el dominio trabaja en centavos enteros: un `number` en JSON es un flotante
 * IEEE 754 y "150.10" no se representa exacto. El total se suma aqui con
 * `BigInt` sobre centavos por la misma razon.
 */

interface LineaEnEdicion {
  readonly tipoTratamientoId: string;
  readonly nombre: string;
  readonly cantidad: number;
  readonly precioUnitario: string;
}

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  readonly paciente: PacienteRespuesta;
  readonly doctores: readonly DoctorListadoRespuesta[];
  readonly onEmitir: (cuerpo: CrearPresupuesto) => void;
  readonly enviando: boolean;
}

/** Centavos enteros desde una cadena decimal ya validada. Sin flotantes. */
function aCentavos(importe: string): bigint {
  const [entera, decimal = ''] = importe.split('.');
  return BigInt(entera) * 100n + BigInt(decimal.padEnd(2, '0').slice(0, 2));
}

function deCentavos(centavos: bigint): string {
  const negativo = centavos < 0n;
  const absoluto = negativo ? -centavos : centavos;
  const entera = absoluto / 100n;
  const resto = absoluto % 100n;
  return `${negativo ? '-' : ''}${entera}.${resto.toString().padStart(2, '0')}`;
}

export function DialogoNuevoPresupuesto({
  abierto,
  onCambioApertura,
  paciente,
  doctores,
  onEmitir,
  enviando,
}: Props) {
  const idDoctor = useId();
  const idTratamiento = useId();

  const [doctorId, setDoctorId] = useState('');
  const [tipoTratamientoId, setTipoTratamientoId] = useState('');
  const [lineas, setLineas] = useState<readonly LineaEnEdicion[]>([]);
  const [validado, setValidado] = useState(false);

  const catalogo = useCatalogoOfertable(doctorId === '' ? undefined : doctorId);
  const tratamientos = catalogo.data?.items ?? [];

  const total = useMemo(
    () =>
      lineas.reduce((acumulado, linea) => {
        if (!PATRON_IMPORTE.test(linea.precioUnitario)) {
          return acumulado;
        }
        return acumulado + aCentavos(linea.precioUnitario) * BigInt(linea.cantidad);
      }, 0n),
    [lineas],
  );

  const lineasValidas =
    lineas.length > 0 &&
    lineas.every(
      (linea) =>
        PATRON_IMPORTE.test(linea.precioUnitario) &&
        linea.cantidad >= 1 &&
        Number.isInteger(linea.cantidad),
    );

  function cambiarDoctor(nuevo: string): void {
    setDoctorId(nuevo);
    setTipoTratamientoId('');
    // Las lineas son de un catalogo que ya no aplica. Conservarlas produciria un
    // presupuesto con tratamientos de dos odontologos, que el backend rechaza.
    setLineas([]);
  }

  function anadirLinea(): void {
    const elegido = tratamientos.find((t) => t.id === tipoTratamientoId);
    if (elegido === undefined) {
      return;
    }

    setLineas((anteriores) => {
      // Repetir el mismo tratamiento suma cantidad en vez de crear otra linea:
      // dos lineas identicas con precios distintos son una oferta ambigua.
      const yaEsta = anteriores.findIndex(
        (l) => l.tipoTratamientoId === elegido.id,
      );
      if (yaEsta >= 0) {
        return anteriores.map((l, i) =>
          i === yaEsta ? { ...l, cantidad: l.cantidad + 1 } : l,
        );
      }

      return [
        ...anteriores,
        {
          tipoTratamientoId: elegido.id,
          nombre: elegido.nombre,
          cantidad: 1,
          // Precio base del catalogo como punto de partida, editable.
          precioUnitario: elegido.precioBase,
        },
      ];
    });
    setTipoTratamientoId('');
  }

  function actualizarLinea(
    indice: number,
    cambios: Partial<LineaEnEdicion>,
  ): void {
    setLineas((anteriores) =>
      anteriores.map((linea, i) => (i === indice ? { ...linea, ...cambios } : linea)),
    );
  }

  function quitarLinea(indice: number): void {
    setLineas((anteriores) => anteriores.filter((_, i) => i !== indice));
  }

  function manejarEnvio(): void {
    setValidado(true);
    if (!lineasValidas) {
      return;
    }

    const items: ItemPresupuesto[] = lineas.map((linea) => ({
      tipoTratamientoId: linea.tipoTratamientoId,
      cantidad: linea.cantidad,
      precioUnitario: linea.precioUnitario,
    }));

    onEmitir({ pacienteId: paciente.id, items });
  }

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nuevo presupuesto</DialogTitle>
          <DialogDescription>
            Para {paciente.nombreCompleto}. Una vez emitido no se borra: si hay
            un error, se rechaza y queda en el historial.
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
            <Label htmlFor={idDoctor}>Odontologo</Label>
            <select
              id={idDoctor}
              value={doctorId}
              onChange={(evento) => cambiarDoctor(evento.target.value)}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <option value="">Seleccione un odontologo…</option>
              {doctores.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {doctor.especialidad} — col. {doctor.numeroColegiatura}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Cada odontologo tiene su propio catalogo y sus propias tarifas. Un
              presupuesto no puede mezclar dos.
            </p>
          </div>

          {doctorId !== '' && (
            <div className="space-y-2">
              <Label htmlFor={idTratamiento}>Anadir tratamiento</Label>
              <div className="flex gap-2">
                <select
                  id={idTratamiento}
                  value={tipoTratamientoId}
                  onChange={(evento) => setTipoTratamientoId(evento.target.value)}
                  disabled={catalogo.isPending}
                  className="h-9 flex-1 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
                >
                  <option value="">
                    {catalogo.isPending
                      ? 'Cargando catalogo…'
                      : tratamientos.length === 0
                        ? 'Este odontologo no tiene tratamientos ofertables'
                        : 'Seleccione un tratamiento…'}
                  </option>
                  {tratamientos.map((tratamiento) => (
                    <option key={tratamiento.id} value={tratamiento.id}>
                      {tratamiento.nombre} — {formatearImporte(tratamiento.precioBase)}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="outline"
                  onClick={anadirLinea}
                  disabled={tipoTratamientoId === ''}
                >
                  Anadir
                </Button>
              </div>
            </div>
          )}

          {lineas.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Lineas del presupuesto</p>
              <ul className="list-none space-y-2 p-0">
                {lineas.map((linea, indice) => {
                  const precioValido = PATRON_IMPORTE.test(linea.precioUnitario);
                  return (
                    <li
                      key={linea.tipoTratamientoId}
                      className="rounded-lg border border-border p-3"
                    >
                      <div className="flex flex-wrap items-end gap-3">
                        <span className="min-w-0 flex-1 text-sm font-medium">
                          {linea.nombre}
                        </span>

                        <div className="w-20 space-y-1">
                          <Label className="text-xs">Cantidad</Label>
                          <Input
                            inputMode="numeric"
                            value={String(linea.cantidad)}
                            onChange={(evento) =>
                              actualizarLinea(indice, {
                                cantidad: Number.parseInt(
                                  evento.target.value || '0',
                                  10,
                                ),
                              })
                            }
                            aria-invalid={validado && linea.cantidad < 1}
                          />
                        </div>

                        <div className="w-28 space-y-1">
                          <Label className="text-xs">Precio unitario</Label>
                          <Input
                            /* Texto, no number: el navegador lo volveria flotante. */
                            inputMode="decimal"
                            value={linea.precioUnitario}
                            onChange={(evento) =>
                              actualizarLinea(indice, {
                                precioUnitario: evento.target.value,
                              })
                            }
                            aria-invalid={validado && !precioValido}
                          />
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => quitarLinea(indice)}
                          aria-label={`Quitar ${linea.nombre}`}
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      </div>

                      {validado && !precioValido && (
                        <p role="alert" className="mt-2 text-sm text-destructive">
                          Importe invalido. Use punto decimal y dos decimales como
                          maximo, por ejemplo 150.00
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>

              <p
                role="status"
                className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
              >
                Total:{' '}
                <span className="font-semibold tabular-nums">
                  {formatearImporte(deCentavos(total))}
                </span>
              </p>
            </div>
          )}

          {validado && lineas.length === 0 && (
            <p role="alert" className="text-sm text-destructive">
              Anada al menos un tratamiento.
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            La fecha de vencimiento la fija el sistema al emitirlo; no se puede
            elegir.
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
              Emitir presupuesto
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
