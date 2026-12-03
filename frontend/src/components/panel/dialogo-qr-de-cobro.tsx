'use client';

import { Loader2Icon, QrCodeIcon, TriangleAlertIcon } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';

import { ZonaDeImagen } from '@/components/portal-cms/zona-de-imagen';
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
import { mensajeParaUsuario } from '@/lib/http/errores';
import { useQrDeCobro, useSubirQrDeCobro } from '@/lib/query/use-configuracion';

/**
 * «Codigo QR de pagos»: recepcion sube la imagen del QR que entrego el banco.
 *
 * MUESTRA EL QR ACTIVO ANTES QUE NADA. Es lo que ven los pacientes en el paso de
 * pago, y quien abre esto tiene que saber que esta a punto de sustituir. El
 * nuevo se elige en la MISMA zona de arrastre del CMS del portal y no se envia
 * hasta pulsar «Guardar»: soltar un archivo por error no cambia la cuenta de
 * cobro de nadie.
 *
 * EL BACKEND CONSERVA LOS QR ANTERIORES y audita cada cambio; por eso aqui no
 * hay «Quitar»: sin QR, el paciente no tendria como pagar.
 */

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
}

interface Elegido {
  readonly archivo: File;
  readonly vistaPrevia: string;
}

export function DialogoQrDeCobro({ abierto, onCambioApertura }: Props) {
  const actual = useQrDeCobro();
  const subir = useSubirQrDeCobro();
  const [elegido, setElegido] = useState<Elegido | null>(null);

  function cambiarApertura(siguiente: boolean): void {
    if (!siguiente) {
      setElegido(null);
    }
    onCambioApertura(siguiente);
  }

  function guardar(): void {
    if (elegido === null) {
      return;
    }
    subir.mutate(elegido.archivo, { onSuccess: () => setElegido(null) });
  }

  const qrUrl = actual.data?.qrUrl ?? null;
  const actualizadoEn = actual.data?.actualizadoEn ?? null;

  return (
    <Dialog open={abierto} onOpenChange={cambiarApertura}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCodeIcon aria-hidden="true" className="size-5 text-emerald-700" />
            Codigo QR de pagos
          </DialogTitle>
          <DialogDescription>
            La imagen del QR que entrego el banco (QR Simple). Es la que ven los
            pacientes para pagar el adelanto de su reserva.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <section aria-labelledby="qr-activo" className="space-y-2">
            <h3 id="qr-activo" className="text-sm font-medium text-foreground">
              QR activo
            </h3>
            {actual.isPending ? (
              <div className="size-40 animate-pulse rounded-xl bg-muted" />
            ) : actual.isError ? (
              <p role="alert" className="text-sm text-red-700">
                {mensajeParaUsuario(actual.error)}
              </p>
            ) : qrUrl !== null ? (
              <div className="flex items-center gap-4">
                <span className="relative block size-40 shrink-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
                  <Image
                    src={qrUrl}
                    alt="QR de cobro que ven los pacientes"
                    fill
                    unoptimized
                    sizes="160px"
                    className="object-contain p-2"
                  />
                </span>
                {actualizadoEn !== null && (
                  <p className="text-xs text-muted-foreground">
                    Activo desde el{' '}
                    {formatearDiaLargo(new Date(actualizadoEn))},{' '}
                    {formatearHora(actualizadoEn)}.
                  </p>
                )}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                Todavia no hay QR. Los pacientes ven «El QR de cobro aun no esta
                configurado» y se les remite a recepcion.
              </p>
            )}
          </section>

          <section aria-labelledby="qr-nuevo" className="space-y-2">
            <h3 id="qr-nuevo" className="text-sm font-medium text-foreground">
              {qrUrl === null ? 'Subir el QR' : 'Sustituirlo por otro'}
            </h3>
            <ZonaDeImagen
              imagenUrl={elegido?.vistaPrevia ?? null}
              onElegir={(archivo, vistaPrevia) =>
                setElegido({ archivo, vistaPrevia })
              }
              onQuitar={() => setElegido(null)}
              deshabilitado={subir.isPending}
              descripcion="QR nuevo elegido, aun sin guardar"
              invitacion="Arrastre la imagen del QR o pulse para elegirla"
              leyenda="PNG, JPEG o WebP · hasta 2 MB"
            />
            {elegido !== null && (
              <p className="flex gap-2 text-xs text-amber-900">
                <TriangleAlertIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-amber-700"
                />
                Compruebe que es el QR de la cuenta de la clinica: al guardar,
                todos los pacientes pagaran a la cuenta de esta imagen.
              </p>
            )}
          </section>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => cambiarApertura(false)}
          >
            Cerrar
          </Button>
          <Button
            type="button"
            disabled={elegido === null || subir.isPending}
            onClick={guardar}
          >
            {subir.isPending && (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            )}
            Guardar QR
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
