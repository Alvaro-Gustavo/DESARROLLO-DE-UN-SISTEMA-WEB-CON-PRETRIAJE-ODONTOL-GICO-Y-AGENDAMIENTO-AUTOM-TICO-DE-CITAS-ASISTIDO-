'use client';

import { BanknoteIcon, Loader2Icon, QrCodeIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatearDiaLargo, formatearHora } from '@/lib/fecha';
import { formatearDuracion, formatearImporte } from '@/lib/formato';
import {
  PORCENTAJE_DE_ADELANTO,
  adelantoDe,
} from '@/lib/validacion/reserva';
import type { CitaRespuesta } from '@/types/api';

/**
 * Aviso previo a dar por verificado el adelanto de una reserva (RN-06, RN-07).
 *
 * POR QUE HAY UN PASO INTERMEDIO Y NO SE COBRA AL PRIMER CLIC. Hasta hoy el boton
 * de una reserva llamaba a `PATCH /citas/:id/estado`, que mueve el estado y NO
 * asienta nada: era un cambio reversible por otra transicion. El boton de ahora
 * escribe en `transacciones`, que es append-only —hay un trigger que rechaza
 * UPDATE y DELETE con SQLSTATE 23001—, asi que un asiento equivocado no se
 * corrige: se compensa con otro asiento, y queda constancia de los dos para
 * siempre. Un clic de mas en una lista de citas no puede tener esa consecuencia
 * sin que nadie haya leido que iba a tenerla.
 *
 * LO QUE EL DIALOGO TIENE QUE DECIR, Y POR ESO LO DICE ENTERO: a quien, cuanto, y
 * que el acto es «ya vi el QR pagado», no «cobrar». La aplicacion no mueve dinero
 * —el paciente paga por QR en su banco— y confundir las dos cosas es el error que
 * deja una cita agendada sin cobro detras.
 *
 * EL IMPORTE SE CALCULA AQUI SOLO PARA MOSTRARLO. El que se asienta lo calcula el
 * servidor desde el precio del tratamiento, y la peticion viaja SIN cuerpo
 * justamente para que no se pueda declarar otro. Se usa `adelantoDe` —la misma
 * funcion que vio el paciente al reservar, con el mismo redondeo al alza en
 * centavos que el `Dinero` del backend— para que la cifra que recepcion verifica
 * en el QR sea la misma que el paciente tuvo en pantalla. Si el catalogo no esta
 * cargado todavia, se dice que no se pudo resolver en vez de inventar un numero.
 */

interface Props {
  /** `null` mientras no hay ninguna reserva en revision. */
  readonly cita: CitaRespuesta | null;
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  readonly nombrePaciente: string | undefined;
  readonly nombreTratamiento: string | undefined;
  /** Precio base del tratamiento. `undefined` si el catalogo aun no llego. */
  readonly precioBase: string | undefined;
  readonly onConfirmar: () => void;
  readonly enviando: boolean;
}

export function DialogoConfirmarPago({
  cita,
  abierto,
  onCambioApertura,
  nombrePaciente,
  nombreTratamiento,
  precioBase,
  onConfirmar,
  enviando,
}: Props) {
  const adelanto =
    precioBase === undefined ? null : adelantoDe(precioBase);

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCodeIcon aria-hidden="true" className="size-5 text-emerald-700" />
            Confirmar el pago del adelanto
          </DialogTitle>
          <DialogDescription>
            Confirme solo si ya comprobo el pago por QR en la cuenta de la
            clinica. Esta accion asienta el adelanto en el libro de la clinica y
            pasa la reserva a cita agendada.
          </DialogDescription>
        </DialogHeader>

        {cita !== null && (
          <div className="space-y-4">
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Paciente</dt>
              <dd className="font-medium text-foreground">
                {nombrePaciente ?? 'No resuelto'}
              </dd>

              <dt className="text-muted-foreground">Tratamiento</dt>
              <dd className="font-medium text-foreground">
                {nombreTratamiento ?? 'No resuelto'}
              </dd>

              <dt className="text-muted-foreground">Cita</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {formatearDiaLargo(new Date(cita.fechaHoraInicio))},{' '}
                {formatearHora(cita.fechaHoraInicio)} –{' '}
                {formatearHora(cita.fechaHoraFin)}
              </dd>

              {/*
                LA DURACION VA APARTE DEL RANGO, aunque se deduzca de el. Quien
                verifica un cobro en el mostrador lee la franja para situar la
                cita en el dia, pero lo que necesita contrastar con el
                tratamiento es cuanto dura: es el dato que delata una cita
                agendada con el tipo equivocado —media hora para algo que son
                noventa minutos— y este es el ultimo momento en que detectarlo
                sale gratis, porque despues ya hay un asiento detras.

                Sale de `duracionMinutos`, que lo calcula el backend desde el
                rango, y no de una resta hecha aqui: el rango es semiabierto
                `[inicio, fin)` y restar fechas en el cliente seria una segunda
                implementacion de esa regla.
              */}
              <dt className="text-muted-foreground">Duracion</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {formatearDuracion(cita.duracionMinutos)}
              </dd>
            </dl>

            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
              <p className="flex items-center gap-2 text-sm text-emerald-900">
                <BanknoteIcon aria-hidden="true" className="size-4 shrink-0" />
                Importe que debe figurar como pagado
              </p>
              {adelanto === null ? (
                /*
                  SIN PRECIO NO SE INVENTA UNA CIFRA. El catalogo del doctor se
                  pide aparte y puede no haber llegado —o el tratamiento puede
                  estar retirado—. Mostrar «Bs 0,00» aqui haria que recepcion
                  confirmara un cobro contra un importe que no comprobo. El boton
                  sigue habilitado porque el importe real lo calcula el servidor:
                  lo que falta es la ayuda, no la operacion.
                */
                <p className="mt-1 text-sm text-emerald-900">
                  No se pudo resolver el precio del tratamiento. Compruebe el
                  importe en el catalogo antes de confirmar.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-900">
                    {formatearImporte(adelanto)}
                  </p>
                  <p className="mt-1 text-xs text-emerald-800">
                    {PORCENTAJE_DE_ADELANTO}% de{' '}
                    {formatearImporte(precioBase ?? '0.00')}. El resto se cobra
                    en la consulta.
                  </p>
                </>
              )}
            </div>

            {/*
              EL ASIENTO NO SE DESHACE, y decirlo aqui no es dramatismo: es la
              diferencia entre este boton y todos los demas botones de la agenda.
              Si recepcion se equivoca, la correccion es contable —otro asiento—
              y la tiene que hacer alguien con acceso a caja.
            */}
            <p className="text-xs text-muted-foreground">
              El asiento queda registrado de forma permanente: el libro de la
              clinica no admite correcciones, solo movimientos que las compensen.
              Si se repite la confirmacion por un reintento, no se cobra dos
              veces.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onCambioApertura(false)}
            disabled={enviando}
          >
            Cancelar
          </Button>
          <Button type="button" onClick={onConfirmar} disabled={enviando}>
            {enviando && (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            )}
            {enviando ? 'Confirmando…' : 'Ya verifique el pago'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
