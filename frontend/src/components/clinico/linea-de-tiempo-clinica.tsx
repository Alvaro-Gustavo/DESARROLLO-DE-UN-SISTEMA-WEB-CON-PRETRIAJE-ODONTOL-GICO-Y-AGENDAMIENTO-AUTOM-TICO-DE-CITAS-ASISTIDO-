'use client';

import {
  ArrowLeftIcon,
  CalendarCheckIcon,
  FileTextIcon,
  LockIcon,
  PrinterIcon,
  StethoscopeIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { DetalleDePieza } from './detalle-pieza';
import {
  ClinicoCargando,
  ClinicoConError,
  SinAccesoClinico,
} from './estados-clinico';
import { OdontogramaFdi } from './odontograma-fdi';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { nombreDeLaPieza, PRESENTACION_DE_ESTADO } from '@/lib/fdi';
import { formatearFechaYHora } from '@/lib/fecha';
import { mensajeParaUsuario } from '@/lib/http/errores';
import {
  esAuditor,
  tieneAccesoClinico,
  useLineaDeTiempoClinica,
  usePacienteDelHistorial,
  usePerfilActual,
} from '@/lib/query/use-clinico';
import type { FichaDelHistorialRespuesta } from '@/types/api';

/**
 * Historial clinico como LINEA DE TIEMPO, una consulta por tarjeta, imprimible.
 *
 * CADA TARJETA LLEVA SU PROPIO ODONTOGRAMA, y esa es la razon de esta pantalla.
 * El backend devuelve, con cada ficha, las piezas que se anotaron EN ESA
 * consulta —la radiografia de ese dia—, no el acumulado. Asi se puede ver que
 * la 26 tenia caries en marzo y se obturo en junio, en dos tarjetas distintas,
 * en vez de un unico mapa donde marzo ya no existe.
 *
 * EL ALCANCE ES EL DEL HISTORIAL: un odontologo ve las consultas que el firmo;
 * el SUPERADMIN, todas, en modo auditoria. Lo decide el backend desde el token.
 *
 * IMPRIMIR ES `window.print()` CON ESTILOS `print:`, no una libreria de PDF. El
 * navegador ya genera un PDF limpio desde «Guardar como PDF», con texto
 * seleccionable y sin pasar el historial clinico por un rasterizador en
 * JavaScript. Lo que hace falta es que la pagina impresa no lleve la
 * navegacion: la cabecera del panel y los botones se ocultan con
 * `print:hidden`, y aparece una cabecera de reporte que en pantalla no se ve.
 */
export function LineaDeTiempoClinica({ pacienteId }: { pacienteId: string }) {
  const perfil = usePerfilActual();
  const rol = perfil.data?.rol;
  const paciente = usePacienteDelHistorial(pacienteId);
  const historial = useLineaDeTiempoClinica(pacienteId);

  if (perfil.isPending) {
    return <ClinicoCargando filas={2} />;
  }

  if (!tieneAccesoClinico(rol)) {
    return <SinAccesoClinico />;
  }

  const fichas = historial.data?.pages.flatMap((pagina) => pagina.items) ?? [];
  const total = historial.data?.pages[0]?.total ?? 0;
  const incompleto = historial.hasNextPage === true;
  const nombre = paciente.data?.nombreCompleto ?? 'Paciente';

  return (
    <div className="mx-auto max-w-5xl space-y-6 print:max-w-none print:space-y-4">
      {/* ---------------- Cabecera de pantalla ---------------- */}
      <div className="relative overflow-hidden rounded-2xl bg-linear-to-r from-emerald-600 to-teal-500 p-6 text-white shadow-md print:hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 -right-10 size-40 rounded-full bg-white/10"
        />
        <Link
          href="/odontologo/fichas"
          className="inline-flex items-center gap-1 rounded-md text-sm text-white/90 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          Fichas clinicas
        </Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-white/80">
              Historial clinico por consulta
            </p>
            <h1 className="text-2xl font-semibold">{nombre}</h1>
            {paciente.data !== undefined && (
              <p className="mt-1 text-sm text-white/85">
                Edad: {paciente.data.edad}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-white/15 px-3 py-2 text-center backdrop-blur">
              <span className="block text-xl font-semibold tabular-nums">
                {total}
              </span>
              <span className="text-xs text-white/85">consultas</span>
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={historial.isPending || fichas.length === 0}
              onClick={() => window.print()}
            >
              <PrinterIcon aria-hidden="true" />
              Imprimir reporte
            </Button>
          </div>
        </div>
        <p className="mt-3 text-xs text-white/85">
          {esAuditor(rol)
            ? 'Modo auditoria: consultas de todos los profesionales.'
            : 'Consultas que usted firmo. Cada tarjeta muestra el odontograma de ESA consulta, no el estado actual de la boca.'}
        </p>
      </div>

      {/* ---------------- Cabecera de reporte (solo impresa) ---------------- */}
      <header className="hidden border-b-2 border-emerald-700 pb-3 print:block">
        <p className="text-xs font-semibold tracking-widest text-emerald-800 uppercase">
          Duodent · Reporte de historial clinico
        </p>
        <h1 className="mt-1 text-xl font-semibold text-black">{nombre}</h1>
        <p className="text-sm text-gray-700">
          {paciente.data !== undefined && `Edad: ${paciente.data.edad} · `}
          {total} consultas · emitido el{' '}
          {formatearFechaYHora(new Date().toISOString())}
        </p>
        <p className="mt-1 text-xs text-gray-600">
          Documento informativo para el paciente. Cada consulta incluye el
          odontograma registrado ese dia; las piezas sin marcar no se evaluaron
          en esa consulta.
        </p>
      </header>

      {historial.isPending ? (
        <ClinicoCargando />
      ) : historial.isError ? (
        <ClinicoConError
          titulo="No se pudo cargar el historial"
          mensaje={mensajeParaUsuario(historial.error)}
          onReintentar={() => void historial.refetch()}
        />
      ) : fichas.length === 0 ? (
        <Card className="print:hidden">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No hay consultas registradas que usted pueda ver para este paciente.
          </CardContent>
        </Card>
      ) : (
        <>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground print:hidden">
            <LockIcon aria-hidden="true" className="size-3.5" />
            Historial inmutable: cada consulta es un registro firmado que no se
            edita ni se elimina.
          </p>

          <ol className="relative list-none space-y-6 border-l-2 border-emerald-200 pl-6 print:border-l-0 print:pl-0">
            {fichas.map((ficha, indice) => (
              <TarjetaDeConsulta
                key={ficha.id}
                ficha={ficha}
                numero={total - indice}
              />
            ))}
          </ol>

          {incompleto && (
            <div className="flex flex-col items-center gap-2 print:items-start">
              <p className="text-sm text-amber-800">
                Se muestran {fichas.length} de {total} consultas.
                <span className="print:hidden">
                  {' '}
                  Cargue las anteriores antes de imprimir el reporte completo.
                </span>
              </p>
              <Button
                type="button"
                variant="outline"
                className="print:hidden"
                disabled={historial.isFetchingNextPage}
                onClick={() => void historial.fetchNextPage()}
              >
                Cargar consultas anteriores
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Una consulta: fecha, textos firmados y el odontograma de ese dia.
 *
 * `break-inside-avoid` al imprimir: una consulta partida entre dos hojas, con el
 * odontograma en una y el diagnostico en otra, se lee mal en papel.
 */
function TarjetaDeConsulta({
  ficha,
  numero,
}: {
  ficha: FichaDelHistorialRespuesta;
  numero: number;
}) {
  const [seleccionada, setSeleccionada] = useState<number | undefined>(
    undefined,
  );
  const odontograma = ficha.odontograma;
  const piezaElegida = odontograma.piezas.find(
    (pieza) => pieza.numeroPieza === seleccionada,
  );

  return (
    <li className="relative break-inside-avoid">
      {/* Hito de la linea de tiempo. */}
      <span
        aria-hidden="true"
        className="absolute top-5 -left-[33px] grid size-4 place-items-center rounded-full border-2 border-white bg-emerald-600 shadow print:hidden"
      />

      <Card className="shadow-sm transition hover:shadow-md print:border print:border-gray-300 print:shadow-none">
        <CardHeader className="border-b border-border bg-linear-to-r from-emerald-50 to-white print:bg-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <StethoscopeIcon
                aria-hidden="true"
                className="size-4 text-emerald-700"
              />
              Consulta {numero} · {formatearFechaYHora(ficha.creadoEn)}
            </CardTitle>
            <div className="flex flex-wrap gap-1.5">
              {ficha.citaId !== null && (
                <Badge variant="secondary">
                  <CalendarCheckIcon aria-hidden="true" />
                  Cita agendada
                </Badge>
              )}
              <Badge variant="outline">
                {odontograma.piezasRegistradas === 0
                  ? 'Sin piezas anotadas'
                  : `${odontograma.piezasRegistradas} piezas anotadas`}
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="grid gap-6 pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] print:grid-cols-1">
          <section aria-label="Hallazgos de la consulta" className="space-y-4">
            <BloqueDeTexto titulo="Diagnostico" texto={ficha.diagnostico} />
            <BloqueDeTexto titulo="Notas de evolucion" texto={ficha.notas} />

            <div>
              <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Hallazgos por pieza
              </h4>
              {odontograma.piezas.length === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  En esta consulta no se anoto ninguna pieza.
                </p>
              ) : (
                <ul className="mt-1.5 list-none space-y-1.5 p-0">
                  {odontograma.piezas.map((pieza) => {
                    const presentacion = PRESENTACION_DE_ESTADO[pieza.estado];
                    return (
                      <li
                        key={pieza.numeroPieza}
                        className="flex flex-wrap items-baseline gap-x-2 text-sm"
                      >
                        <span
                          className={`inline-flex min-w-9 justify-center rounded border px-1 text-xs font-semibold tabular-nums ${presentacion.clase}`}
                        >
                          {pieza.numeroPieza}
                        </span>
                        <span className="text-foreground">
                          {presentacion.etiqueta}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {nombreDeLaPieza(pieza.numeroPieza)}
                        </span>
                        {pieza.observacion !== null && (
                          <span className="w-full pl-11 text-xs text-muted-foreground">
                            {pieza.observacion}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {odontograma.anotaciones > odontograma.piezasRegistradas && (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Alguna pieza se anoto mas de una vez en la consulta: se
                  muestra la ultima anotacion.
                </p>
              )}
            </div>
          </section>

          <section
            aria-label={`Odontograma de la consulta ${numero}`}
            className="space-y-3"
          >
            <h4 className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <FileTextIcon aria-hidden="true" className="size-3.5" />
              Odontograma de esta consulta (FDI)
            </h4>
            <OdontogramaFdi
              odontograma={odontograma}
              seleccionada={seleccionada}
              onSeleccionar={(numeroPieza) =>
                setSeleccionada((actual) =>
                  actual === numeroPieza ? undefined : numeroPieza,
                )
              }
              rotuloRegistradas="Piezas anotadas"
            />
            {seleccionada !== undefined && (
              <div className="print:hidden">
                <DetalleDePieza
                  numeroPieza={seleccionada}
                  pieza={piezaElegida}
                  puedeAnotar={false}
                  onAnotar={() => undefined}
                />
              </div>
            )}
          </section>
        </CardContent>
      </Card>
    </li>
  );
}

function BloqueDeTexto({
  titulo,
  texto,
}: {
  titulo: string;
  texto: string | null;
}) {
  if (texto === null) {
    return null;
  }

  return (
    <div>
      <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {titulo}
      </h4>
      {/*
        Llega descifrado del backend. Se pinta y ya: no se guarda en
        almacenamiento del navegador ni se registra en consola.
      */}
      <p className="mt-1 text-sm whitespace-pre-wrap text-foreground">
        {texto}
      </p>
    </div>
  );
}
