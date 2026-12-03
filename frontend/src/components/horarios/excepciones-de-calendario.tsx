'use client';

import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HORAS_DE_LA_REJILLA, aMinutos } from '@/lib/validacion/jornada';
import type { ExcepcionHorarioRespuesta, RegistrarExcepcion } from '@/types/api';

/**
 * Cierres y aperturas extraordinarias de un profesional (RN-02).
 *
 * UNA SOLA TABLA PARA LAS DOS COSAS, igual que en el dominio: `ExcepcionHorario`
 * es una entidad con un booleano `disponible`, no dos entidades. Separarlas en la
 * interfaz sugeriria que son conceptos distintos y multiplicaria los formularios
 * sin anadir nada — lo que cambia entre un feriado y una guardia de sabado es un
 * valor, no la operacion.
 *
 * LA ASIMETRIA DEL TRAMO ES DELIBERADA y el formulario la refleja: un CIERRE sin
 * tramo cierra el dia completo, pero una APERTURA sin tramo abriria de 00:00 a
 * 24:00, que no es lo que nadie quiere expresar. El backend lo impone con el CHECK
 * `chk_excepcion_apertura_con_tramo`; aqui el selector de tramo se vuelve
 * obligatorio al marcar «abrir», para que la regla se entienda antes de chocar con
 * ella.
 *
 * SE RETIRAN, NO SE EDITAN. El backend no expone actualizacion de excepciones, y
 * tiene sentido: una excepcion es configuracion vigente y corregir un cierre mal
 * puesto es retirarlo y poner el correcto. Un formulario de edicion prometeria una
 * operacion que no existe.
 */

interface Props {
  readonly doctorId: string;
  readonly excepciones: readonly ExcepcionHorarioRespuesta[];
  readonly cargando: boolean;
  readonly guardando: boolean;
  readonly eliminandoId: string | null;
  readonly onRegistrar: (cuerpo: RegistrarExcepcion) => void;
  readonly onEliminar: (id: string) => void;
  readonly editable: boolean;
}

const MAX_MOTIVO = 200;

export function ExcepcionesDeCalendario({
  doctorId,
  excepciones,
  cargando,
  guardando,
  eliminandoId,
  onRegistrar,
  onEliminar,
  editable,
}: Props) {
  const [fecha, setFecha] = useState('');
  const [disponible, setDisponible] = useState(false);
  const [conTramo, setConTramo] = useState(false);
  const [horaInicio, setHoraInicio] = useState('09:00');
  const [horaFin, setHoraFin] = useState('13:00');
  const [motivo, setMotivo] = useState('');

  // Una apertura SIEMPRE lleva tramo; un cierre puede no llevarlo.
  const tramoObligatorio = disponible;
  const tramoActivo = tramoObligatorio || conTramo;

  const inicio = aMinutos(horaInicio);
  const fin = aMinutos(horaFin);

  const tramoValido =
    !tramoActivo || (inicio !== null && fin !== null && fin > inicio);

  const puedeEnviar =
    fecha !== '' && tramoValido && motivo.length <= MAX_MOTIVO && !guardando;

  const enviar = () => {
    if (!puedeEnviar) {
      return;
    }

    onRegistrar({
      doctorId,
      fecha,
      disponible,
      ...(tramoActivo ? { horaInicio, horaFin } : {}),
      ...(motivo.trim() !== '' ? { motivo: motivo.trim() } : {}),
    });

    setFecha('');
    setMotivo('');
  };

  return (
    <div className="space-y-6">
      {editable && (
        <div className="rounded-xl border border-gray-300 p-4">
          <h3 className="text-sm font-medium text-gray-800">
            Registrar una excepcion
          </h3>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label htmlFor="exc-fecha">Fecha</Label>
              <Input
                id="exc-fecha"
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="mt-1"
              />
            </div>

            <fieldset className="border-0 p-0">
              <legend className="text-sm font-medium text-gray-700">
                Que hace
              </legend>
              <div className="mt-2 flex gap-4">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="exc-tipo"
                    checked={!disponible}
                    onChange={() => setDisponible(false)}
                  />
                  Cierra
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="exc-tipo"
                    checked={disponible}
                    onChange={() => {
                      setDisponible(true);
                      setConTramo(true);
                    }}
                  />
                  Abre
                </label>
              </div>
            </fieldset>

            <div>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={tramoActivo}
                  disabled={tramoObligatorio}
                  onChange={(e) => setConTramo(e.target.checked)}
                />
                Solo un tramo horario
              </label>
              {tramoObligatorio && (
                <p className="mt-1 text-xs text-gray-600">
                  Una apertura siempre indica tramo: sin el abriria el dia
                  completo.
                </p>
              )}
              {!tramoActivo && (
                <p className="mt-1 text-xs text-gray-600">
                  Afectara al dia completo.
                </p>
              )}
            </div>

            {tramoActivo && (
              <>
                <div>
                  <Label htmlFor="exc-inicio">Desde</Label>
                  <select
                    id="exc-inicio"
                    value={horaInicio}
                    onChange={(e) => setHoraInicio(e.target.value)}
                    className="mt-1 block h-9 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm"
                  >
                    {HORAS_DE_LA_REJILLA.map((hora) => (
                      <option key={hora} value={hora}>
                        {hora}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="exc-fin">Hasta</Label>
                  <select
                    id="exc-fin"
                    value={horaFin}
                    onChange={(e) => setHoraFin(e.target.value)}
                    aria-invalid={!tramoValido}
                    className="mt-1 block h-9 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm aria-invalid:border-red-600"
                  >
                    {HORAS_DE_LA_REJILLA.map((hora) => (
                      <option key={hora} value={hora}>
                        {hora}
                      </option>
                    ))}
                  </select>
                  {!tramoValido && (
                    <p className="mt-1 text-xs text-red-700" role="alert">
                      La hora de fin debe ser posterior a la de inicio.
                    </p>
                  )}
                </div>
              </>
            )}

            <div className="sm:col-span-2 lg:col-span-3">
              <Label htmlFor="exc-motivo">Motivo (opcional)</Label>
              <Input
                id="exc-motivo"
                value={motivo}
                maxLength={MAX_MOTIVO}
                placeholder="Feriado, congreso, guardia..."
                onChange={(e) => setMotivo(e.target.value)}
                className="mt-1"
              />
              <p className="mt-1 text-xs text-gray-500">
                {motivo.length}/{MAX_MOTIVO}
              </p>
            </div>
          </div>

          <Button onClick={enviar} disabled={!puedeEnviar} className="mt-4">
            {guardando ? 'Registrando...' : 'Registrar excepcion'}
          </Button>
        </div>
      )}

      <div>
        <h3 className="text-sm font-medium text-gray-800">
          Excepciones en la ventana consultada
        </h3>

        {cargando ? (
          <p className="mt-3 text-sm text-gray-500">Cargando...</p>
        ) : excepciones.length === 0 ? (
          <p className="mt-3 text-sm text-gray-500">
            Ninguna. La jornada semanal se aplica sin alteraciones.
          </p>
        ) : (
          <ul className="mt-3 list-none space-y-2 p-0">
            {excepciones.map((excepcion) => (
              <li
                key={excepcion.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-300 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-gray-800">
                    {excepcion.fecha}
                  </span>
                  <Badge
                    variant={excepcion.disponible ? 'secondary' : 'destructive'}
                  >
                    {excepcion.disponible ? 'Abre' : 'Cierra'}
                  </Badge>
                  <span className="text-sm text-gray-600">
                    {excepcion.diaCompleto
                      ? 'Dia completo'
                      : `${excepcion.horaInicio}-${excepcion.horaFin}`}
                  </span>
                  {excepcion.motivo !== null && (
                    <span className="text-sm text-gray-500">
                      — {excepcion.motivo}
                    </span>
                  )}
                </div>

                {editable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={eliminandoId === excepcion.id}
                    onClick={() => onEliminar(excepcion.id)}
                    aria-label={`Retirar la excepcion del ${excepcion.fecha}`}
                  >
                    {eliminandoId === excepcion.id ? 'Retirando...' : 'Retirar'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
