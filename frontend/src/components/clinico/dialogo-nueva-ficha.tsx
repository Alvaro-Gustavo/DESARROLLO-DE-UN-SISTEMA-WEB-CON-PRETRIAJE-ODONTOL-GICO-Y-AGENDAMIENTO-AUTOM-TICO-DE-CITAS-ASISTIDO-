'use client';

import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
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
import { MAX_TEXTO_CLINICO } from '@/lib/fdi';
import type { CitaRespuesta, PacienteRespuesta, RegistrarFichaClinica } from '@/types/api';

/**
 * Registro de un acto clinico.
 *
 * LO QUE ESTE FORMULARIO TIENE QUE DEJAR CLARO ANTES DE ENVIAR: no hay vuelta
 * atras. `fichas_clinicas` esta protegida por triggers que rechazan `UPDATE` y
 * `DELETE` con SQLSTATE 23001 —comprobado por SQL directo sobre una fila real—,
 * asi que ni la API ni una consulta manual pueden corregir lo que se escriba.
 * Un error se enmienda registrando un acto nuevo que lo aclare, igual que en un
 * historial en papel.
 *
 * Por eso el aviso esta junto al boton de envio y no en una nota al pie, y por
 * eso el boton dice "Firmar" y no "Guardar": firmar es lo que se esta haciendo.
 *
 * VALIDACION PROPIA DE ESTA PANTALLA: el DTO admite una ficha con los dos textos
 * vacios, y aqui se exige al menos uno. Un acto clinico sin diagnostico ni notas
 * no documenta nada y ocupa un asiento que despues no se puede retirar.
 */

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  readonly paciente: PacienteRespuesta;
  readonly citas: readonly CitaRespuesta[];
  readonly onRegistrar: (cuerpo: RegistrarFichaClinica) => void;
  readonly enviando: boolean;
}

export function DialogoNuevaFicha({
  abierto,
  onCambioApertura,
  paciente,
  citas,
  onRegistrar,
  enviando,
}: Props) {
  const idDiagnostico = useId();
  const idNotas = useId();
  const idCita = useId();

  const [diagnostico, setDiagnostico] = useState('');
  const [notas, setNotas] = useState('');
  const [citaId, setCitaId] = useState('');
  const [validado, setValidado] = useState(false);

  const sinContenido =
    diagnostico.trim().length === 0 && notas.trim().length === 0;

  function manejarEnvio() {
    setValidado(true);
    if (sinContenido) {
      return;
    }

    onRegistrar({
      pacienteId: paciente.id,
      ...(citaId === '' ? {} : { citaId }),
      ...(diagnostico.trim().length === 0
        ? {}
        : { diagnostico: diagnostico.trim() }),
      ...(notas.trim().length === 0 ? {} : { notas: notas.trim() }),
    });
  }

  const claseCampo =
    'w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none';

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Registrar acto clinico</DialogTitle>
          <DialogDescription>
            Para {paciente.nombreCompleto}. Queda firmado a su nombre y no se
            puede modificar ni eliminar despues.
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
            <Label htmlFor={idCita}>Cita vinculada (opcional)</Label>
            <select
              id={idCita}
              value={citaId}
              onChange={(evento) => setCitaId(evento.target.value)}
              aria-describedby={`${idCita}-ayuda`}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <option value="">Sin vincular a una cita</option>
              {citas.map((cita) => (
                <option key={cita.id} value={cita.id}>
                  {formatearFechaYHora(cita.fechaHoraInicio)} · {cita.estado}
                </option>
              ))}
            </select>
            <p id={`${idCita}-ayuda`} className="text-xs text-muted-foreground">
              {citas.length === 0
                ? 'Este paciente no tiene citas recientes que vincular.'
                : 'Vincular la cita deja trazable que acto correspondio a que visita.'}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor={idDiagnostico}>Diagnostico</Label>
            {/*
              `spellCheck` y `autoComplete` desactivados a proposito: es texto
              clinico y no debe alimentar el diccionario ni el autorrelleno del
              navegador, que persisten fuera de la aplicacion.
            */}
            <textarea
              id={idDiagnostico}
              value={diagnostico}
              onChange={(evento) => setDiagnostico(evento.target.value)}
              maxLength={MAX_TEXTO_CLINICO}
              rows={4}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={validado && sinContenido}
              aria-describedby={`${idDiagnostico}-contador`}
              className={claseCampo}
            />
            <p
              id={`${idDiagnostico}-contador`}
              className="text-xs text-muted-foreground tabular-nums"
            >
              {diagnostico.length} / {MAX_TEXTO_CLINICO}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor={idNotas}>Notas de evolucion</Label>
            <textarea
              id={idNotas}
              value={notas}
              onChange={(evento) => setNotas(evento.target.value)}
              maxLength={MAX_TEXTO_CLINICO}
              rows={4}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={validado && sinContenido}
              aria-describedby={`${idNotas}-contador`}
              className={claseCampo}
            />
            <p
              id={`${idNotas}-contador`}
              className="text-xs text-muted-foreground tabular-nums"
            >
              {notas.length} / {MAX_TEXTO_CLINICO}
            </p>
          </div>

          {validado && sinContenido && (
            <p role="alert" className="text-sm text-destructive">
              Escriba al menos el diagnostico o las notas. Un acto sin contenido
              no documenta nada y despues no se puede retirar.
            </p>
          )}

          <p className="flex items-start gap-2 rounded-md border border-amber-600 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>
              Al firmar, este acto queda registrado de forma definitiva. No podra
              editarlo ni eliminarlo: para corregir algo debera registrar un acto
              nuevo que lo aclare.
            </span>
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
              Firmar acto clinico
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
