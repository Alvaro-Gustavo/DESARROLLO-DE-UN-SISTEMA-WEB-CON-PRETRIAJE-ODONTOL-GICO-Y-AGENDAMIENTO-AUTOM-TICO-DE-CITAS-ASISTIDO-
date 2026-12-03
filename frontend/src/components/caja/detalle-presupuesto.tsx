'use client';

import { BanknoteIcon, CheckIcon, Loader2Icon, SendIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { formatearImporte } from '@/lib/formato';
import type {
  EstadoPresupuesto,
  PerfilRespuesta,
  PresupuestoRespuesta,
} from '@/types/api';

/**
 * Lineas de un presupuesto y su total.
 *
 * LA LIMITACION QUE ESTA PANTALLA NO PUEDE TAPAR: el ledger financiero **no
 * referencia presupuestos**. `transacciones_financieras` tiene `cita_id`, no
 * `presupuesto_id` — verificado sobre `schema.prisma`—, asi que cobrar "este
 * presupuesto" no existe como operacion: lo que se registra es un movimiento en
 * la cuenta del PACIENTE.
 *
 * El boton de cobro rellena el importe con el total como comodidad, y el texto
 * dice explicitamente que el vinculo no queda guardado. Sugerir lo contrario
 * haria creer que el sistema concilia lo cotizado con lo cobrado, y no lo hace.
 */

interface Props {
  readonly presupuesto: PresupuestoRespuesta;
  readonly nombrePorTratamiento: ReadonlyMap<string, string>;
  readonly onCobrar: (presupuesto: PresupuestoRespuesta) => void;
  readonly onCambiarEstado: (estado: EstadoPresupuesto) => void;
  readonly rol: PerfilRespuesta['rol'] | undefined;
  /** Id del perfil de doctor del usuario, si lo tiene. Decide si es el emisor. */
  readonly miDoctorId: string | undefined;
  readonly cambiandoEstado: boolean;
}

export function DetallePresupuesto({
  presupuesto,
  nombrePorTratamiento,
  onCobrar,
  onCambiarEstado,
  rol,
  miDoctorId,
  cambiandoEstado,
}: Props) {
  /*
    QUE UNA TRANSICION SEA LEGAL NO SIGNIFICA QUE ESTE USUARIO PUEDA HACERLA.

    `transicionesPermitidas` lo calcula el backend desde el estado almacenado, y
    dice que es posible, no quien puede. Encima de esa lista hay una segregacion
    de funciones deliberada:

      ENVIADO              -> solo el ODONTOLOGO que lo emitio
      ACEPTADO / RECHAZADO -> RECEPCIONISTA o SUPERADMIN, nunca el emisor

    El motivo es un control interno: quien fija el precio no deberia ser tambien
    quien declara que el paciente lo acepto. Si la interfaz pintara los tres
    botones a todo el mundo, el odontologo veria "Aceptar" sobre su propio
    presupuesto y recibiria un 403 al pulsarlo — el mismo defecto que la
    verificacion en vivo del 2026-09-21 encontro en la emision.
  */
  const puede = (destino: EstadoPresupuesto): boolean => {
    if (!presupuesto.transicionesPermitidas.includes(destino)) {
      return false;
    }
    if (destino === 'ENVIADO') {
      return rol === 'ODONTOLOGO' && miDoctorId === presupuesto.doctorId;
    }
    if (destino === 'ACEPTADO' || destino === 'RECHAZADO') {
      return rol === 'RECEPCIONISTA' || rol === 'SUPERADMIN';
    }
    return false;
  };

  const puedeEnviar = puede('ENVIADO');
  const puedeResponder = puede('ACEPTADO') || puede('RECHAZADO');
  const hayControles = puedeEnviar || puedeResponder;
  return (
    <section
      aria-label="Detalle del presupuesto seleccionado"
      className="rounded-xl border border-border bg-card p-4"
    >
      <h3 className="text-sm font-semibold text-card-foreground">
        Detalle del presupuesto
      </h3>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">
            Lineas del presupuesto con cantidad, precio unitario y subtotal
          </caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground uppercase">
              <th scope="col" className="py-2 pr-3 font-medium">Tratamiento</th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">Cant.</th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">Unitario</th>
              <th scope="col" className="py-2 text-right font-medium">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {presupuesto.items.map((item) => (
              <tr key={item.id} className="border-b border-border last:border-b-0">
                <td className="py-2 pr-3 text-card-foreground">
                  {nombrePorTratamiento.get(item.tipoTratamientoId) ?? 'Tratamiento'}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                  {item.cantidad}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                  {formatearImporte(item.precioUnitario)}
                </td>
                <td className="py-2 text-right tabular-nums text-card-foreground">
                  {formatearImporte(item.subtotal)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3} className="py-2 pr-3 text-right font-medium">
                Total
              </th>
              <td className="py-2 text-right text-base font-semibold tabular-nums text-card-foreground">
                {formatearImporte(presupuesto.total)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {hayControles && (
        <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
          <h4 className="text-xs font-medium text-muted-foreground uppercase">
            {puedeEnviar ? 'Emision' : 'Respuesta del paciente'}
          </h4>

          <div className="flex flex-wrap gap-2">
            {puedeEnviar && (
              <Button
                type="button"
                disabled={cambiandoEstado}
                aria-busy={cambiandoEstado}
                onClick={() => onCambiarEstado('ENVIADO')}
              >
                {cambiandoEstado ? (
                  <Loader2Icon aria-hidden="true" className="animate-spin" />
                ) : (
                  <SendIcon aria-hidden="true" />
                )}
                Enviar al paciente
              </Button>
            )}

            {puede('ACEPTADO') && (
              <Button
                type="button"
                disabled={cambiandoEstado}
                aria-busy={cambiandoEstado}
                onClick={() => onCambiarEstado('ACEPTADO')}
              >
                {cambiandoEstado ? (
                  <Loader2Icon aria-hidden="true" className="animate-spin" />
                ) : (
                  <CheckIcon aria-hidden="true" />
                )}
                Aceptado por el paciente
              </Button>
            )}

            {puede('RECHAZADO') && (
              <Button
                type="button"
                variant="outline"
                disabled={cambiandoEstado}
                aria-busy={cambiandoEstado}
                onClick={() => onCambiarEstado('RECHAZADO')}
              >
                <XIcon aria-hidden="true" />
                Rechazado
              </Button>
            )}
          </div>

          {/*
            El estado NO se revierte: la maquina de estados no admite volver de
            ACEPTADO o RECHAZADO. Decirlo antes de pulsar es la unica oportunidad
            de que quien registra la respuesta sepa que es definitiva.
          */}
          <p className="text-xs text-muted-foreground">
            {puedeEnviar
              ? 'Al enviarlo empieza a contar su vigencia; a partir de ahi solo puede aceptarse o rechazarse.'
              : 'Registre lo que el paciente decidio. El cambio es definitivo: la oferta no vuelve a estado anterior.'}
          </p>
        </div>
      )}

      {/*
        AVISO DE POR QUE NO HAY BOTONES, cuando la fila si admite transiciones
        pero este usuario no puede hacerlas. Sin esto, un odontologo mirando su
        propio presupuesto ENVIADO no veria nada y no sabria si falta la funcion
        o le falta el permiso.
      */}
      {!hayControles && presupuesto.transicionesPermitidas.length > 0 && (
        <p className="mt-4 border-t border-border pt-4 text-xs text-muted-foreground">
          {rol === 'ODONTOLOGO'
            ? 'La respuesta del paciente la registra recepcion o administracion, no quien emitio el presupuesto.'
            : 'Este presupuesto solo puede avanzarlo el odontologo que lo emitio.'}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
        <Button type="button" onClick={() => onCobrar(presupuesto)}>
          <BanknoteIcon aria-hidden="true" />
          Registrar cobro por este importe
        </Button>
        <p className="text-xs text-muted-foreground">
          El cobro se registra en la cuenta del paciente. El sistema no guarda el
          vinculo entre el presupuesto y el movimiento: el ledger no tiene esa
          referencia.
        </p>
      </div>
    </section>
  );
}
