'use client';

import { useMemo, useState } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  DIAS,
  ETIQUETA_DIA,
  HORAS_DE_LA_REJILLA,
  type BandaEditable,
  formatearDuracion,
  minutosSemanales,
  validarJornada,
} from '@/lib/validacion/jornada';
import type { DiaSemana, JornadaRespuesta } from '@/types/api';

/**
 * Editor de la jornada semanal de un profesional (RF-18, RN-02).
 *
 * LA SEMANA SE EDITA ENTERA Y SE GUARDA DE UNA VEZ, con un solo boton, porque el
 * backend solo acepta el reemplazo completo: la invariante de no solapamiento es
 * del CONJUNTO, no de la fila. Un boton «guardar» por tramo sugeriria que cada uno
 * se puede confirmar por separado, y no se puede.
 *
 * SE VALIDA ANTES DE ENVIAR, y no por desconfianza del servidor. El detalle de los
 * 409 y 400 no llega al cliente —`AllExceptionsFilter` lo sustituye por un texto
 * generico—, asi que si el cruce se detectara solo en el backend el odontologo
 * veria «La operacion entra en conflicto con el estado actual del recurso» sin
 * saber que tramo corregir. Mientras esa decision transversal siga abierta, la
 * validacion local es lo unico que convierte el error en accionable.
 *
 * HORAS EN SELECTORES, NO EN CAMPOS LIBRES. La rejilla de 30 min (RN-01) la impone
 * el motor con un CHECK, asi que un campo de texto solo serviria para que el
 * usuario escriba 09:15 y reciba un rechazo. Un `<select>` con los 49 valores
 * validos hace la regla visible en vez de punitiva.
 */

interface Props {
  readonly jornada: JornadaRespuesta;
  readonly guardando: boolean;
  readonly onGuardar: (bandas: readonly BandaEditable[]) => void;
  /** Falso para quien solo puede mirar: recepcion ve, no reescribe. */
  readonly editable: boolean;
}

const aBandasEditables = (
  jornada: JornadaRespuesta,
): readonly BandaEditable[] =>
  jornada.dias.flatMap((dia) =>
    dia.bandas.map((banda) => ({
      dia: dia.dia,
      horaInicio: banda.horaInicio,
      horaFin: banda.horaFin,
    })),
  );

export function EditorDeJornada({
  jornada,
  guardando,
  onGuardar,
  editable,
}: Props) {
  const [bandas, setBandas] = useState<readonly BandaEditable[]>(() =>
    aBandasEditables(jornada),
  );
  const [intentado, setIntentado] = useState(false);

  /*
    RESINCRONIZACION CON EL SERVIDOR, AJUSTANDO EL ESTADO DURANTE EL RENDER.

    Cuando el servidor devuelve una jornada distinta de la que se esta editando
    —tras un guardado correcto, que responde con la version canonica— el formulario
    tiene que reflejarla. Sin esto seguiria mostrando lo que el usuario escribio
    aunque el backend hubiera normalizado algo.

    NO SE HACE CON `useEffect`, y es la correccion que pedia la regla
    `react-hooks/set-state-in-effect`: un `setState` sincrono dentro de un efecto
    provoca un render en cascada —se pinta la jornada vieja y acto seguido la
    nueva— cuando lo que hace falta es no pintar nunca la vieja. Este es el patron
    que la documentacion de React recomienda para «ajustar el estado cuando cambia
    una prop»: comparar con la prop anterior y corregir antes de pintar. React
    descarta el render en curso y vuelve a empezar sin tocar el DOM.

    La comparacion es por IDENTIDAD, no por contenido, y basta: TanStack Query
    conserva la referencia cuando los datos revalidados son iguales
    (`structuralSharing`), asi que una revalidacion de fondo con el mismo
    resultado NO borra los cambios sin guardar del usuario.
  */
  const [jornadaVista, setJornadaVista] = useState(jornada);

  if (jornadaVista !== jornada) {
    setJornadaVista(jornada);
    setBandas(aBandasEditables(jornada));
    setIntentado(false);
  }

  const errores = useMemo(() => validarJornada(bandas), [bandas]);
  const erroresPorIndice = useMemo(() => {
    const mapa = new Map<number, string>();
    for (const error of errores) {
      if (!mapa.has(error.indice)) {
        mapa.set(error.indice, error.mensaje);
      }
    }
    return mapa;
  }, [errores]);

  const totalMinutos = minutosSemanales(bandas);

  const cambiar = (indice: number, campo: 'horaInicio' | 'horaFin', valor: string) => {
    setBandas((actuales) =>
      actuales.map((banda, i) =>
        i === indice ? { ...banda, [campo]: valor } : banda,
      ),
    );
  };

  const anadir = (dia: DiaSemana) => {
    setBandas((actuales) => [
      ...actuales,
      { dia, horaInicio: '09:00', horaFin: '12:00' },
    ]);
  };

  const quitar = (indice: number) => {
    setBandas((actuales) => actuales.filter((_, i) => i !== indice));
  };

  const guardar = () => {
    setIntentado(true);
    if (errores.length === 0) {
      onGuardar(bandas);
    }
  };

  // Se conserva el indice original: es lo que `validarJornada` senala y lo que
  // `quitar` necesita. Agrupar perdiendolo haria imposible marcar la fila exacta.
  const porDia = DIAS.map((dia) => ({
    dia,
    filas: bandas
      .map((banda, indice) => ({ banda, indice }))
      .filter((fila) => fila.banda.dia === dia),
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-600">Atencion semanal</span>
          <Badge variant="secondary">{formatearDuracion(totalMinutos)}</Badge>
          {totalMinutos !== jornada.minutosSemanales && (
            <Badge variant="outline">sin guardar</Badge>
          )}
        </div>

        {editable && (
          <Button onClick={guardar} disabled={guardando}>
            {guardando ? 'Guardando...' : 'Guardar jornada'}
          </Button>
        )}
      </div>

      {intentado && errores.length > 0 && (
        <Alert variant="destructive" role="alert">
          <AlertTitle>
            {errores.length === 1
              ? 'Hay un tramo que corregir'
              : `Hay ${errores.length} tramos que corregir`}
          </AlertTitle>
          <AlertDescription>
            La jornada no se envio. Los tramos marcados abajo indican el motivo.
          </AlertDescription>
        </Alert>
      )}

      <ul className="grid list-none gap-4 p-0 lg:grid-cols-2">
        {porDia.map(({ dia, filas }) => (
          <li
            key={dia}
            className="rounded-xl border border-gray-300 p-4"
            data-dia={dia}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-gray-800">
                {ETIQUETA_DIA[dia]}
              </h3>
              {editable && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => anadir(dia)}
                  aria-label={`Anadir tramo el ${ETIQUETA_DIA[dia].toLowerCase()}`}
                >
                  + Tramo
                </Button>
              )}
            </div>

            {filas.length === 0 ? (
              <p className="mt-3 text-sm text-gray-500">No atiende.</p>
            ) : (
              <ul className="mt-3 list-none space-y-3 p-0">
                {filas.map(({ banda, indice }) => {
                  const error = erroresPorIndice.get(indice);
                  const invalido = intentado && error !== undefined;

                  return (
                    <li key={indice} className="space-y-1">
                      <div className="flex flex-wrap items-end gap-2">
                        <div>
                          <Label
                            htmlFor={`inicio-${indice}`}
                            className="text-xs text-gray-600"
                          >
                            Desde
                          </Label>
                          <select
                            id={`inicio-${indice}`}
                            value={banda.horaInicio}
                            disabled={!editable}
                            aria-invalid={invalido}
                            onChange={(e) =>
                              cambiar(indice, 'horaInicio', e.target.value)
                            }
                            className="mt-1 block h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm disabled:opacity-60 aria-invalid:border-red-600"
                          >
                            {HORAS_DE_LA_REJILLA.map((hora) => (
                              <option key={hora} value={hora}>
                                {hora}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <Label
                            htmlFor={`fin-${indice}`}
                            className="text-xs text-gray-600"
                          >
                            Hasta
                          </Label>
                          <select
                            id={`fin-${indice}`}
                            value={banda.horaFin}
                            disabled={!editable}
                            aria-invalid={invalido}
                            onChange={(e) =>
                              cambiar(indice, 'horaFin', e.target.value)
                            }
                            className="mt-1 block h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm disabled:opacity-60 aria-invalid:border-red-600"
                          >
                            {HORAS_DE_LA_REJILLA.map((hora) => (
                              <option key={hora} value={hora}>
                                {hora}
                              </option>
                            ))}
                          </select>
                        </div>

                        {editable && (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => quitar(indice)}
                            aria-label={`Quitar el tramo ${banda.horaInicio}-${banda.horaFin} del ${ETIQUETA_DIA[dia].toLowerCase()}`}
                          >
                            Quitar
                          </Button>
                        )}
                      </div>

                      {invalido && (
                        <p className="text-xs text-red-700" role="alert">
                          {error}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>

      {!editable && (
        <p className="text-sm text-gray-600">
          Solo el propio profesional o un administrador pueden modificar esta
          jornada. Para cerrar un dia concreto, use las excepciones de calendario.
        </p>
      )}
    </div>
  );
}
