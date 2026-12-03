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
import { Label } from '@/components/ui/label';
import { formatearFechaYHora } from '@/lib/fecha';
import {
  ESTADOS_DE_PIEZA,
  MAX_OBSERVACION,
  PRESENTACION_DE_ESTADO,
  nombreDeLaPieza,
} from '@/lib/fdi';
import type { AnotacionDePieza } from '@/lib/query/use-clinico';
import type { EstadoPieza, FichaClinicaRespuesta } from '@/types/api';

/**
 * Anotacion del estado de una pieza dentro de un acto clinico.
 *
 * LA ANOTACION NO EXISTE SUELTA: la ruta es `POST /fichas-clinicas/:id/piezas`,
 * asi que toda anotacion cuelga de una ficha firmada por quien anota. Por eso
 * este dialogo obliga a elegir a que acto pertenece, en vez de inventar uno
 * automaticamente — crear un acto clinico es una firma profesional, no un efecto
 * secundario de tocar un diente en pantalla.
 *
 * AVISO SOBRE `observacion`: esa columna es `TEXT` y **viaja sin cifrar**, al
 * contrario que el diagnostico y las notas, que son `BYTEA` con AES-256-GCM. Es
 * deuda registrada del backend. Aqui se dice en el propio formulario para que
 * nadie escriba ahi lo que deberia ir en el diagnostico.
 */

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  readonly numeroPieza: number;
  readonly estadoVigente: EstadoPieza | undefined;
  readonly fichasPropias: readonly FichaClinicaRespuesta[];
  readonly onAnotar: (anotacion: AnotacionDePieza) => void;
  readonly enviando: boolean;
}

/**
 * 24 horas: el backend rechaza con 403 anotar en una ficha mas antigua (cerrojo
 * legal del 2026-10-09). Aqui solo se ofrecen las que todavia lo admiten, para
 * no poner en la lista una opcion que el servidor va a rechazar.
 */
const VENTANA_DE_EDICION_MS = 24 * 60 * 60 * 1000;

export function DialogoAnotarPieza({
  abierto,
  onCambioApertura,
  numeroPieza,
  estadoVigente,
  fichasPropias: todasLasPropias,
  onAnotar,
  enviando,
}: Props) {
  /*
    El instante se fija al montar: el dialogo se remonta en cada apertura (el
    padre le cambia la `key`), asi que es «ahora» para esta apertura. Quien lo
    deje abierto al pasar la hora limite recibira el 403 del servidor, que es la
    fuente de verdad.
  */
  const [ahora] = useState(() => Date.now());
  const fichasPropias = todasLasPropias.filter(
    (ficha) => ahora - new Date(ficha.creadoEn).getTime() < VENTANA_DE_EDICION_MS,
  );
  const idFicha = useId();
  const idEstado = useId();
  const idObservacion = useId();

  const [fichaClinicaId, setFichaClinicaId] = useState(
    fichasPropias[0]?.id ?? '',
  );
  const [estado, setEstado] = useState<EstadoPieza>(estadoVigente ?? 'SANA');
  const [observacion, setObservacion] = useState('');
  const [validado, setValidado] = useState(false);

  const sinFicha = fichaClinicaId === '';

  function manejarEnvio() {
    setValidado(true);
    if (sinFicha) {
      return;
    }

    onAnotar({
      fichaClinicaId,
      cuerpo: {
        numeroPieza,
        estado,
        ...(observacion.trim().length === 0
          ? {}
          : { observacion: observacion.trim() }),
      },
    });
  }

  const claseControl =
    'h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none';

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Anotar pieza {numeroPieza}{' '}
            <span className="font-normal text-muted-foreground capitalize">
              · {nombreDeLaPieza(numeroPieza)}
            </span>
          </DialogTitle>
          <DialogDescription>
            {estadoVigente === undefined
              ? 'Esta pieza no tiene anotaciones previas.'
              : `Estado vigente: ${PRESENTACION_DE_ESTADO[estadoVigente].etiqueta}. La anotacion nueva no lo sustituye: se agrega al historial y pasa a ser la vigente.`}
          </DialogDescription>
        </DialogHeader>

        {fichasPropias.length === 0 ? (
          <p role="alert" className="text-sm text-destructive">
            {todasLasPropias.length === 0
              ? 'No tiene ningun acto clinico propio para este paciente. Registre uno antes de anotar piezas: toda anotacion pertenece a un acto firmado.'
              : 'Sus actos de este paciente tienen mas de 24 horas y ya no admiten anotaciones (periodo legal de edicion). Registre un acto nuevo para la consulta de hoy.'}
          </p>
        ) : (
          <form
            noValidate
            onSubmit={(evento) => {
              evento.preventDefault();
              manejarEnvio();
            }}
            className="space-y-5"
          >
            <div className="space-y-2">
              <Label htmlFor={idFicha}>Acto clinico al que pertenece</Label>
              <select
                id={idFicha}
                value={fichaClinicaId}
                onChange={(evento) => setFichaClinicaId(evento.target.value)}
                aria-invalid={validado && sinFicha}
                className={claseControl}
              >
                {fichasPropias.map((ficha) => (
                  <option key={ficha.id} value={ficha.id}>
                    {formatearFechaYHora(ficha.creadoEn)}
                    {ficha.diagnostico !== null
                      ? ` · ${ficha.diagnostico.slice(0, 40)}`
                      : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor={idEstado}>Estado de la pieza</Label>
              <select
                id={idEstado}
                value={estado}
                onChange={(evento) =>
                  setEstado(evento.target.value as EstadoPieza)
                }
                className={claseControl}
              >
                {ESTADOS_DE_PIEZA.map((opcion) => (
                  <option key={opcion} value={opcion}>
                    {PRESENTACION_DE_ESTADO[opcion].etiqueta}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor={idObservacion}>Observacion (opcional)</Label>
              <textarea
                id={idObservacion}
                value={observacion}
                onChange={(evento) => setObservacion(evento.target.value)}
                maxLength={MAX_OBSERVACION}
                rows={3}
                autoComplete="off"
                spellCheck={false}
                aria-describedby={`${idObservacion}-ayuda`}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              />
              <p
                id={`${idObservacion}-ayuda`}
                className="text-xs text-muted-foreground"
              >
                {observacion.length} / {MAX_OBSERVACION}. Este campo{' '}
                <strong className="font-medium">no se guarda cifrado</strong>, a
                diferencia del diagnostico y las notas del acto clinico. Use la
                ficha para el detalle clinico y deje aqui solo la referencia de la
                pieza.
              </p>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onCambioApertura(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={enviando} aria-busy={enviando}>
                {enviando && (
                  <Loader2Icon aria-hidden="true" className="animate-spin" />
                )}
                Registrar anotacion
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
