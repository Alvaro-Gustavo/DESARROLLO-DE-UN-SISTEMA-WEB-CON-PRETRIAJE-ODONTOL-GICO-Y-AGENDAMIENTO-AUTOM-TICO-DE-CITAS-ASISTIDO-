'use client';

import { useState } from 'react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { formatearImporte } from '@/lib/formato';
import { useDoctores } from '@/lib/query/use-agenda';
import { useConsultarFaq } from '@/lib/query/use-asistencia';
import type { FaqRespuesta } from '@/types/api';

/**
 * FAQ de tratamientos (Modulo 6, funcion 4).
 *
 * LA PANTALLA MUESTRA DOS COSAS Y NINGUNA SOBRA. El texto del asistente explica
 * cualitativamente que es cada tratamiento; los importes y duraciones van en la
 * tabla, y salen de la base de datos.
 *
 * Esa separacion no es de maquetacion: **el modelo tiene prohibido escribir
 * cifras** —el contrato del backend rechaza cualquier digito en su respuesta—
 * precisamente porque un numero generado por un modelo seria una oferta
 * comercial falsa de la clinica. El modelo elige QUE tratamientos responden; el
 * sistema pone CUANTO cuestan. Mostrar solo el texto dejaria la respuesta
 * incompleta a proposito; mostrar solo la tabla perderia la explicacion.
 *
 * HAY QUE ELEGIR ODONTOLOGO, y no es un paso de mas: el catalogo esta aislado
 * por doctor, asi que "¿cuanto cuesta una endodoncia?" tiene tantas respuestas
 * como profesionales la ofrezcan. Responder con una mezcla daria un precio que
 * nadie cobra.
 */

const MIN_PREGUNTA = 10;
const MAX_PREGUNTA = 500;

export default function PaginaFaqTratamientos() {
  const [pregunta, setPregunta] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [resultado, setResultado] = useState<FaqRespuesta | null>(null);

  const doctores = useDoctores();
  const consulta = useConsultarFaq();

  const limpia = pregunta.trim();
  const valida =
    limpia.length >= MIN_PREGUNTA &&
    limpia.length <= MAX_PREGUNTA &&
    doctorId !== '';

  function enviar(evento: React.FormEvent): void {
    evento.preventDefault();
    if (!valida || consulta.isPending) {
      return;
    }

    consulta.mutate(
      { pregunta: limpia, doctorId },
      { onSuccess: setResultado },
    );
  }

  return (
    <section className="max-w-3xl">
      <h1 className="text-xl font-semibold text-gray-800">
        Consulta de tratamientos
      </h1>
      <p className="mt-2 text-sm text-gray-600">
        Pregunte en lenguaje natural sobre el catalogo de un odontologo. Los
        precios y duraciones que se muestran salen del catalogo real.
      </p>

      <form onSubmit={enviar} className="mt-6 space-y-4">
        <div>
          <Label htmlFor="doctor-faq">Odontologo</Label>
          <select
            id="doctor-faq"
            value={doctorId}
            onChange={(evento) => setDoctorId(evento.target.value)}
            className="mt-2 h-9 w-full rounded-lg border border-gray-300 px-3 text-sm text-gray-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <option value="">Seleccione un odontologo…</option>
            {(doctores.data?.items ?? []).map((doctor) => (
              <option key={doctor.id} value={doctor.id}>
                {doctor.especialidad} — col. {doctor.numeroColegiatura}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-gray-500">
            Cada odontologo tiene su propio catalogo y sus propias tarifas.
          </p>
        </div>

        <div>
          <Label htmlFor="pregunta-faq">Pregunta</Label>
          <textarea
            id="pregunta-faq"
            value={pregunta}
            onChange={(evento) => setPregunta(evento.target.value)}
            maxLength={MAX_PREGUNTA}
            rows={3}
            placeholder="Ej.: ¿Cuanto cuesta una limpieza dental y cuanto dura?"
            className="mt-2 w-full rounded-lg border border-gray-300 p-3 text-sm text-gray-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          />
          <div className="mt-1 flex items-center justify-between">
            <span className="text-xs text-gray-500">
              Minimo {MIN_PREGUNTA} caracteres.
            </span>
            <span className="text-xs tabular-nums text-gray-500">
              {limpia.length}/{MAX_PREGUNTA}
            </span>
          </div>
        </div>

        <Button type="submit" disabled={!valida || consulta.isPending}>
          {consulta.isPending ? 'Consultando…' : 'Consultar'}
        </Button>
      </form>

      {consulta.isError ? (
        <Alert className="mt-6">
          <AlertTitle>No hay respuesta disponible</AlertTitle>
          <AlertDescription>
            Puede consultar los precios directamente en el catalogo del
            odontologo: la informacion sigue estando ahi.
          </AlertDescription>
        </Alert>
      ) : null}

      {resultado !== null ? (
        <section
          aria-labelledby="titulo-respuesta-faq"
          className="mt-6 rounded-xl border border-gray-300 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2
              id="titulo-respuesta-faq"
              className="text-base font-semibold text-gray-800"
            >
              Respuesta
            </h2>
            <Badge className="border-blue-300 bg-blue-50 text-blue-900">
              Informativo
            </Badge>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-gray-700">
            {resultado.respuesta}
          </p>

          {resultado.tratamientos.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              {/*
                Los importes de esta tabla NO los escribio el modelo: vienen del
                catalogo, con el mismo formato que devuelve GET /tipos-tratamiento.
              */}
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">
                  Tratamientos del catalogo que responden a la pregunta
                </caption>
                <thead>
                  <tr className="border-b border-gray-300 text-left">
                    <th scope="col" className="py-2 pr-3 font-medium text-gray-600">
                      Tratamiento
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium text-gray-600">
                      Precio
                    </th>
                    <th scope="col" className="py-2 font-medium text-gray-600">
                      Duracion
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.tratamientos.map((tratamiento) => (
                    <tr key={tratamiento.id} className="border-b border-gray-200">
                      <td className="py-2 pr-3 text-gray-800">
                        {tratamiento.nombre}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-gray-800">
                        {formatearImporte(tratamiento.precioBase)}
                      </td>
                      <td className="py-2 tabular-nums text-gray-800">
                        {tratamiento.duracionMinutos} min
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">
              El catalogo de este odontologo no cubre esa consulta.
            </p>
          )}

          <p className="mt-4 border-t border-gray-200 pt-3 text-xs text-gray-500">
            Los importes proceden del catalogo, no del asistente. Consultado
            sobre {resultado.tratamientosEnContexto} tratamiento(s) ofertables.
          </p>
        </section>
      ) : null}
    </section>
  );
}
