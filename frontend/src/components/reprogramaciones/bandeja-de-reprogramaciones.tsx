'use client';

import { useState } from 'react';

import { DialogoDeResolucion } from '@/components/reprogramaciones/dialogo-de-resolucion';
import {
  BandejaCargando,
  BandejaConError,
  BandejaVacia,
} from '@/components/reprogramaciones/estados-bandeja';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatearDiaLargo, formatearFechaYHora, formatearHora } from '@/lib/fecha';
import { formatearDuracion } from '@/lib/formato';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { useReprogramacionesPendientes } from '@/lib/query/use-reprogramaciones';
import { duracionDeLaSolicitud } from '@/lib/validacion/reprogramacion';
import type { SolicitudPendienteRespuesta } from '@/types/api';

/**
 * Bandeja de solicitudes de cambio de fecha (RF-12, RN-12, RN-13).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LAS MAS ANTIGUAS PRIMERO, Y NO SE PUEDE CAMBIAR
 * ────────────────────────────────────────────────────────────────────────────
 *
 * No hay selector de orden porque el backend no lo ofrece, y no lo ofrece a
 * proposito: una bandeja ordenable por «mas recientes» invita a atender lo
 * ultimo que llego, y un tramite que envejece es un paciente esperando una
 * llamada mientras su cita se acerca — hasta que el plazo la vuelve
 * irresoluble. El orden es parte de la regla, no una preferencia de la vista.
 *
 * SE MUESTRA LA ANTIGUEDAD DEL TRAMITE en cada fila por lo mismo: es el dato que
 * convierte el orden en algo accionable. Una lista ordenada sin fechas visibles
 * ordena sin que nadie lo note.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NO HAY BOTON DE APROBACION RAPIDA, Y ES DELIBERADO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La fila lleva un unico boton, «Resolver», que abre el dialogo. Un «aprobar»
 * directo en la fila seria imposible —el backend exige la franja nueva, que hay
 * que acordar con el odontologo— y un «rechazar» directo tambien, porque el
 * rechazo exige motivo. Poner botones que siempre abren un formulario antes de
 * hacer nada solo multiplica los clics.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL NOMBRE DEL ODONTOLOGO NO SE MUESTRA, Y ES UNA DEUDA DEL MODELO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La fila trae `doctorId` y nada mas. `doctores` no guarda el nombre —vive en
 * `usuarios`, cuyo endpoint es de SUPERADMIN—, asi que lo honesto seria cruzar
 * con `GET /doctores` para mostrar la especialidad, como hace el portal. No se
 * hace aqui porque recepcion ya identifica la cita por paciente y hora, y una
 * peticion mas por una etiqueta secundaria no lo compensa. Es la misma deuda que
 * el portal declara, y esta anotada en la nota de la fase 5.
 */

export function BandejaDeReprogramaciones() {
  const [pagina, setPagina] = useState(1);
  const [enResolucion, setEnResolucion] =
    useState<SolicitudPendienteRespuesta | null>(null);

  const bandeja = useReprogramacionesPendientes(pagina);

  if (bandeja.isPending) {
    return <BandejaCargando />;
  }

  if (bandeja.isError) {
    return (
      <BandejaConError
        mensaje={mensajeParaUsuario(bandeja.error)}
        onReintentar={() => void bandeja.refetch()}
      />
    );
  }

  const { items, total, totalPaginas } = bandeja.data;

  if (items.length === 0) {
    return <BandejaVacia />;
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {total === 1
          ? '1 solicitud pendiente.'
          : `${total} solicitudes pendientes.`}{' '}
        Las mas antiguas aparecen primero.
      </p>

      <ul className="list-none space-y-3 p-0">
        {items.map((solicitud) => {
          const duracion = duracionDeLaSolicitud(
            solicitud.citaInicio,
            solicitud.citaFin,
          );

          return (
            <li
              key={solicitud.id}
              className="rounded-xl border border-border bg-card p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium text-foreground">
                    {solicitud.nombrePaciente}
                  </p>
                  <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
                    {formatearDiaLargo(new Date(solicitud.citaInicio))} ·{' '}
                    {formatearHora(solicitud.citaInicio)}–
                    {formatearHora(solicitud.citaFin)} ·{' '}
                    {formatearDuracion(duracion)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/*
                    EL AVISO DE RN-13 EN LA PROPIA FILA, no solo dentro del
                    dialogo: permite ver de un vistazo cual de los tramites de la
                    bandeja no se va a poder aprobar, antes de empezar a llamar.
                  */}
                  {solicitud.admiteOtraReprogramacion ? (
                    solicitud.vecesReprogramada > 0 && (
                      <Badge variant="secondary">
                        Ya reprogramada {solicitud.vecesReprogramada}{' '}
                        {solicitud.vecesReprogramada === 1 ? 'vez' : 'veces'}
                      </Badge>
                    )
                  ) : (
                    <Badge variant="destructive">
                      Limite alcanzado: no se puede aprobar
                    </Badge>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setEnResolucion(solicitud)}
                  >
                    Resolver
                  </Button>
                </div>
              </div>

              <p className="mt-3 text-sm text-foreground">
                <span className="text-muted-foreground">Motivo: </span>
                {solicitud.motivo}
              </p>

              <p className="mt-2 text-xs text-muted-foreground">
                Solicitada el {formatearFechaYHora(solicitud.solicitadaEn)} ·
                cita {solicitud.citaEstado.toLowerCase()}
              </p>
            </li>
          );
        })}
      </ul>

      {/*
        LA PAGINACION SOLO APARECE SI HAY MAS DE UNA PAGINA. Una bandeja sana
        tiene dos o tres tramites; pintar «pagina 1 de 1» con dos botones
        deshabilitados es ruido permanente.
      */}
      {totalPaginas > 1 && (
        <nav
          aria-label="Paginas de la bandeja"
          className="flex items-center gap-3"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pagina <= 1}
            onClick={() => setPagina((actual) => Math.max(1, actual - 1))}
          >
            Anterior
          </Button>
          <span className="text-sm tabular-nums text-muted-foreground">
            Pagina {pagina} de {totalPaginas}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pagina >= totalPaginas}
            onClick={() => setPagina((actual) => actual + 1)}
          >
            Siguiente
          </Button>
        </nav>
      )}

      <DialogoDeResolucion
        solicitud={enResolucion}
        abierto={enResolucion !== null}
        onCambioApertura={(abierto) => {
          if (!abierto) {
            setEnResolucion(null);
          }
        }}
      />
    </div>
  );
}
