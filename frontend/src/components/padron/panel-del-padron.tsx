'use client';

import { Loader2Icon, SearchIcon, UsersIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { DialogoPaciente } from './dialogo-paciente';
import { TablaDePacientes } from './tabla-de-pacientes';
import { CajaCargando, CajaConError } from '@/components/caja/estados-caja';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { usePerfilActual } from '@/lib/query/use-clinico';
import {
  useActualizarPaciente,
  useCrearPaciente,
  usePadron,
} from '@/lib/query/use-padron';
import type {
  ActualizarPaciente,
  CrearPaciente,
  PacienteRespuesta,
} from '@/types/api';

/**
 * Padron de pacientes.
 *
 * Cierra el ultimo hueco de lectura/escritura del circuito de recepcion: hasta
 * ahora el paciente solo se podia BUSCAR —desde la agenda y desde la caja— y no
 * existia ninguna pantalla para darlo de alta ni para corregir sus datos. El
 * buscador de la agenda incluso remitia a «su propia pantalla», que no existia.
 *
 * LA BUSQUEDA LA HACE EL SERVIDOR, con `?texto=`. Filtrar en el navegador
 * exigiria traerse el padron entero, que es justo lo que la paginacion del
 * backend existe para evitar (ASVS V13.2.2).
 *
 * QUIEN PUEDE DAR DE ALTA NO ES QUIEN PUEDE MIRAR. `GET /pacientes` admite
 * tambien al ODONTOLOGO —necesita saber a quien atiende— pero `POST /pacientes`
 * es de SUPERADMIN y RECEPCIONISTA. El boton se pinta segun eso, y la leccion
 * viene de la verificacion en vivo del 2026-09-21: un boton que siempre devuelve
 * 403 es peor que un boton ausente.
 */

export function PanelDelPadron() {
  const idBuscador = useId();

  const [texto, setTexto] = useState('');
  const [pagina, setPagina] = useState(1);
  const [dialogoAbierto, setDialogoAbierto] = useState(false);
  const [enEdicion, setEnEdicion] = useState<PacienteRespuesta | undefined>(
    undefined,
  );
  const [aperturas, setAperturas] = useState(0);

  const padron = usePadron(texto, pagina);
  const alta = useCrearPaciente();
  const rectificacion = useActualizarPaciente();

  const perfil = usePerfilActual();
  const puedeDarDeAlta =
    perfil.data?.rol === 'RECEPCIONISTA' || perfil.data?.rol === 'SUPERADMIN';

  const pacientes = padron.data?.items ?? [];
  const total = padron.data?.total ?? 0;
  const totalPaginas = padron.data?.totalPaginas ?? 1;
  const enviando = alta.isPending || rectificacion.isPending;

  function abrirDialogo(paciente?: PacienteRespuesta) {
    setEnEdicion(paciente);
    setAperturas((veces) => veces + 1);
    setDialogoAbierto(true);
  }

  function manejarCreacion(cuerpo: CrearPaciente) {
    alta.mutate(cuerpo, {
      onSuccess: () => setDialogoAbierto(false),
    });
  }

  function manejarActualizacion(id: string, cambios: ActualizarPaciente) {
    rectificacion.mutate(
      { id, cambios },
      { onSuccess: () => setDialogoAbierto(false) },
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">
            Padron de pacientes
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Altas y correccion de datos personales. La edad y la condicion de
            menor de edad las calcula el sistema a partir de la fecha de
            nacimiento.
          </p>
        </div>

        {puedeDarDeAlta && (
          <Button type="button" onClick={() => abrirDialogo(undefined)}>
            Registrar paciente
          </Button>
        )}
      </div>

      <section aria-label="Busqueda en el padron" className="max-w-xl">
        <label
          htmlFor={idBuscador}
          className="mb-2 block text-sm font-medium text-foreground"
        >
          Buscar por nombre
        </label>
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={idBuscador}
            type="search"
            value={texto}
            onChange={(evento) => {
              setTexto(evento.target.value);
              // Volver a la primera pagina al cambiar el filtro. Sin esto, el
              // usuario que busca desde la pagina 3 recibe la pagina 3 de un
              // resultado que quiza solo tiene una, y ve una tabla vacia.
              setPagina(1);
            }}
            placeholder="Apellido o nombre del paciente..."
            autoComplete="off"
            className="pl-9"
          />
          {padron.isFetching && (
            <Loader2Icon
              aria-hidden="true"
              className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
            />
          )}
        </div>
      </section>

      {/*
        Recuento en region live: sin esto, teclear en el buscador no produce
        ningun anuncio y quien no ve la pantalla no sabe si encontro algo.
      */}
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {padron.isPending
          ? 'Cargando el padron...'
          : `${total} ${total === 1 ? 'paciente' : 'pacientes'}${
              texto.trim().length > 0 ? ` coinciden con la busqueda` : ' en el padron'
            }.`}
      </p>

      {padron.isPending ? (
        <CajaCargando filas={4} />
      ) : padron.isError ? (
        <CajaConError
          titulo="No se pudo cargar el padron"
          mensaje={mensajeParaUsuario(padron.error)}
          onReintentar={() => void padron.refetch()}
        />
      ) : pacientes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-16 text-center">
          <UsersIcon aria-hidden="true" className="size-9 text-muted-foreground" />
          <p className="mt-4 max-w-md text-sm text-muted-foreground">
            {texto.trim().length > 0
              ? `Ningun paciente coincide con «${texto.trim()}».`
              : 'El padron esta vacio todavia.'}
          </p>
        </div>
      ) : (
        <>
          <TablaDePacientes pacientes={pacientes} onEditar={abrirDialogo} />

          {totalPaginas > 1 && (
            <nav
              aria-label="Paginacion del padron"
              className="flex items-center justify-between gap-4"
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
              <span aria-live="polite" className="text-sm text-muted-foreground">
                Pagina {pagina} de {totalPaginas}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pagina >= totalPaginas}
                onClick={() =>
                  setPagina((actual) => Math.min(totalPaginas, actual + 1))
                }
              >
                Siguiente
              </Button>
            </nav>
          )}
        </>
      )}

      {/*
        `key` distinta por apertura, igual que los dialogos de caja: sin ella
        React conserva el estado interno y el formulario arrancaria con los datos
        del paciente anterior — que en una pantalla de rectificacion significaria
        sobrescribir una ficha con los datos de otra.
      */}
      <DialogoPaciente
        key={`paciente-${aperturas}`}
        abierto={dialogoAbierto}
        onCambioApertura={setDialogoAbierto}
        paciente={enEdicion}
        onCrear={manejarCreacion}
        onActualizar={manejarActualizacion}
        enviando={enviando}
      />
    </div>
  );
}
