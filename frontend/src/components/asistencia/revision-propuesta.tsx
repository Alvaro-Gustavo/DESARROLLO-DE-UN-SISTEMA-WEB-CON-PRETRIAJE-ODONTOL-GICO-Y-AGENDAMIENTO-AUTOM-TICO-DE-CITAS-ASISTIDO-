'use client';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type {
  EstadoPieza,
  HallazgoPropuestoRespuesta,
  PropuestaDocumentacionRespuesta,
} from '@/types/api';

/**
 * Revision de lo que el asistente propuso, antes de firmarlo.
 *
 * ES LA PANTALLA DONDE VIVE LA REGLA DE ORO DEL MODULO: la IA propone y la
 * persona decide. El backend ya la garantiza estructuralmente —el caso de uso
 * que extrae no tiene repositorio, asi que no puede escribir— pero la interfaz
 * tiene que hacerla visible, porque quien firma es quien lee esto.
 *
 * CADA HALLAZGO SE INCLUYE O SE EXCLUYE, uno a uno. No hay "aceptar todo" como
 * unica via: revisar es el trabajo, y un boton que acepte el bloque entero
 * invita a firmar sin leer. El estado de las casillas lo lleva el componente
 * padre, que es quien compone lo que se envia.
 */

const ETIQUETA_ESTADO: Record<EstadoPieza, string> = {
  SANA: 'Sana',
  CARIES: 'Caries',
  OBTURADA: 'Obturada',
  AUSENTE: 'Ausente',
  CORONA: 'Corona',
  ENDODONCIA: 'Endodoncia',
  EXTRACCION_INDICADA: 'Extraccion indicada',
};

/** Los hallazgos sin resolver se distinguen de los tratamientos ya hechos. */
const requiereTratamiento = (estado: EstadoPieza): boolean =>
  estado === 'CARIES' || estado === 'EXTRACCION_INDICADA';

interface Props {
  readonly propuesta: PropuestaDocumentacionRespuesta;
  readonly incluidos: ReadonlySet<number>;
  readonly onAlternar: (indice: number) => void;
  readonly onDescartar: () => void;
}

export function RevisionPropuesta({
  propuesta,
  incluidos,
  onAlternar,
  onDescartar,
}: Props) {
  const redactados = Object.entries(propuesta.redacciones).filter(
    ([, cuantos]) => cuantos > 0,
  );

  return (
    <section
      aria-labelledby="titulo-propuesta"
      className="rounded-xl border border-gray-300 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="titulo-propuesta" className="text-base font-semibold text-gray-800">
          Propuesta del asistente
        </h2>
        <Badge className="border-amber-300 bg-amber-50 text-amber-900">
          Sin guardar
        </Badge>
      </div>

      <p className="mt-2 text-sm text-gray-600">
        Revise cada hallazgo. Nada se ha escrito todavia en el historial.
      </p>

      {/*
        LAS PIEZAS DESCARTADAS SE MUESTRAN. Si el dictado nombraba la 29 —que no
        existe en notacion FDI— el sistema la descarto, y callarlo dejaria al
        odontologo firmando una ficha a la que le falta algo que el dicto.
      */}
      {propuesta.piezasDescartadas.length > 0 ? (
        <Alert className="mt-4">
          <AlertTitle>Hay numeros que no son piezas validas</AlertTitle>
          <AlertDescription>
            Se descartaron: {propuesta.piezasDescartadas.join(', ')}. No
            corresponden a ninguna pieza en notacion FDI. Si su dictado los
            mencionaba, anotelos despues a mano.
          </AlertDescription>
        </Alert>
      ) : null}

      {propuesta.hallazgos.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">
          El asistente no identifico ninguna pieza concreta. Puede registrar el
          acto igualmente con el diagnostico y las notas.
        </p>
      ) : (
        <ul className="mt-4 list-none space-y-2 p-0">
          {propuesta.hallazgos.map((hallazgo, indice) => (
            <FilaHallazgo
              key={`${hallazgo.numeroPieza}-${indice}`}
              hallazgo={hallazgo}
              incluido={incluidos.has(indice)}
              onAlternar={() => onAlternar(indice)}
            />
          ))}
        </ul>
      )}

      {/*
        El recuento de PII redactada se muestra, nunca los valores. Que el
        odontologo sepa que su dictado llevaba un telefono y que no salio del
        sistema es informacion util; repetir el telefono anularia el proposito.
      */}
      {redactados.length > 0 ? (
        <p className="mt-4 text-xs text-gray-500">
          Se retiraron datos identificables antes de enviar el dictado:{' '}
          {redactados
            .map(([categoria, cuantos]) => `${categoria.toLowerCase()} (${cuantos})`)
            .join(', ')}
          .
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-3">
        <p className="text-xs text-gray-500">
          Generado por <code className="font-mono">{propuesta.modelo}</code> (
          {propuesta.versionPrompt})
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onDescartar}>
          Descartar propuesta
        </Button>
      </div>
    </section>
  );
}

function FilaHallazgo({
  hallazgo,
  incluido,
  onAlternar,
}: {
  readonly hallazgo: HallazgoPropuestoRespuesta;
  readonly incluido: boolean;
  readonly onAlternar: () => void;
}) {
  return (
    <li
      className={`rounded-lg border p-3 transition-colors ${
        incluido ? 'border-gray-300 bg-white' : 'border-gray-200 bg-gray-50'
      }`}
    >
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={incluido}
          onChange={onAlternar}
          className="mt-1 size-4 shrink-0"
        />

        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-gray-800">
              Pieza {hallazgo.numeroPieza}
            </span>
            <span className="text-xs text-gray-500">
              cuadrante {hallazgo.cuadrante}
            </span>
            <Badge
              className={
                requiereTratamiento(hallazgo.estado)
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-gray-300 bg-gray-50 text-gray-700'
              }
            >
              {ETIQUETA_ESTADO[hallazgo.estado]}
            </Badge>
          </span>

          {hallazgo.observacion !== null ? (
            <span className="mt-1 block text-sm text-gray-600">
              {hallazgo.observacion}
            </span>
          ) : null}
        </span>
      </label>
    </li>
  );
}
