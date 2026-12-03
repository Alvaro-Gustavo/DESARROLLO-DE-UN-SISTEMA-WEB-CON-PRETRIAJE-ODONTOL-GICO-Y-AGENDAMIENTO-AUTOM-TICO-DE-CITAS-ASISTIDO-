'use client';

import { useQueries } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { DetallePresupuesto } from './detalle-presupuesto';
import { DialogoCobro } from './dialogo-cobro';
import { DialogoNuevoPresupuesto } from './dialogo-nuevo-presupuesto';
import { EstadoDeCuenta } from './estado-de-cuenta';
import { ExtractoDelPaciente } from './extracto-del-paciente';
import { ListaPresupuestos } from './lista-presupuestos';
import { Button } from '@/components/ui/button';
import {
  CajaCargando,
  CajaConError,
  SinPacienteSeleccionado,
} from './estados-caja';
import { BuscadorDePaciente } from '@/components/agenda/buscador-de-paciente';
import { listarCatalogoDeDoctor } from '@/lib/api/tratamientos';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import { useDoctores } from '@/lib/query/use-agenda';
import { usePerfilActual } from '@/lib/query/use-clinico';
import {
  useCambiarEstadoDePresupuesto,
  useCrearPresupuesto,
  useEstadoDeCuenta,
  useExtracto,
  usePresupuestos,
  useRegistrarAbono,
  useRegistrarCobro,
} from '@/lib/query/use-caja';
import { useMiPerfilDoctor } from '@/lib/query/use-catalogo';
import type {
  PacienteRespuesta,
  PresupuestoRespuesta,
  RegistrarMovimiento,
} from '@/types/api';

/**
 * Caja: presupuestos del paciente y movimientos de su cuenta.
 *
 * TODO GIRA SOBRE UN PACIENTE, y no es una simplificacion de la interfaz: es el
 * modelo. El ledger registra movimientos de un paciente —`transacciones` no
 * referencia presupuestos—, asi que "cobrar" siempre significa anotar algo en
 * SU cuenta. Montar la pantalla alrededor de una lista global de presupuestos
 * sugeriria una conciliacion entre lo cotizado y lo cobrado que el sistema no
 * hace.
 */
export function PanelDeCaja() {
  const [paciente, setPaciente] = useState<PacienteRespuesta | undefined>(undefined);
  const [seleccionado, setSeleccionado] = useState<PresupuestoRespuesta | undefined>(
    undefined,
  );
  const [dialogoAbierto, setDialogoAbierto] = useState(false);
  const [dialogoPresupuesto, setDialogoPresupuesto] = useState(false);
  const [importeSugerido, setImporteSugerido] = useState('');
  const [aperturas, setAperturas] = useState(0);

  const presupuestos = usePresupuestos(paciente?.id);
  const extracto = useExtracto(paciente?.id);
  const cobro = useRegistrarCobro(paciente?.id);
  const emision = useCrearPresupuesto(paciente?.id);
  const transicion = useCambiarEstadoDePresupuesto(paciente?.id);

  /*
    Quien puede EMITIR un presupuesto no es quien puede verlos. `GET
    /presupuestos` admite a recepcion y administracion; `POST /presupuestos`
    solo al odontologo. Esta consulta decide que se PINTA — quien autoriza de
    verdad es el backend.
  */
  const perfil = usePerfilActual();
  const puedeEmitirPresupuesto = perfil.data?.rol === 'ODONTOLOGO';
  /*
    LA PESTAÑA «ESTADO DE CUENTA» ES SOLO DE RECEPCION, como sus endpoints
    (`@Roles(RECEPCIONISTA)`): a cualquier otro rol le responderian 403. Para
    recepcion es la pestaña de entrada, porque cobrar es lo que viene a hacer.
  */
  const esRecepcion = perfil.data?.rol === 'RECEPCIONISTA';
  const [pestana, setPestana] = useState<'cuenta' | 'presupuestos'>('cuenta');
  const verCuenta = esRecepcion && pestana === 'cuenta';
  const estadoDeCuenta = useEstadoDeCuenta(paciente?.id, esRecepcion);
  const abono = useRegistrarAbono(paciente?.id);
  const doctores = useDoctores();

  /*
    Perfil de doctor del usuario, solo para saber si es el EMISOR del
    presupuesto que esta mirando. Un odontologo puede enviar el suyo y no el de
    un colega, y esa comprobacion necesita su `doctorId` —que no viaja en el
    token, porque el JWT no lleva perfiles de negocio—.

    `enabled` solo para ODONTOLOGO: cualquier otro rol recibiria 404 en
    `/doctores/mi-perfil`, y pedirlo seria una llamada que se sabe fallida.
  */
  const miPerfilDoctor = useMiPerfilDoctor(perfil.data?.rol === 'ODONTOLOGO');

  /**
   * Catalogos de todos los doctores, para poner nombre a las lineas.
   *
   * Un presupuesto trae `tipoTratamientoId`, no el nombre. Y puede referenciar
   * un tratamiento ya retirado, asi que se pide el catalogo COMPLETO y no solo
   * lo ofertable.
   */
  const consultasDeCatalogos = useQueries({
    queries: (doctores.data?.items ?? []).map((doctor) => ({
      queryKey: claves.catalogoDeDoctor(doctor.id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        listarCatalogoDeDoctor(doctor.id, signal),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });

  const nombrePorTratamiento = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const consulta of consultasDeCatalogos) {
      for (const tipo of consulta.data?.items ?? []) {
        mapa.set(tipo.id, tipo.nombre);
      }
    }
    return mapa;
  }, [consultasDeCatalogos]);

  function abrirCobro(importe: string) {
    setImporteSugerido(importe);
    setAperturas((veces) => veces + 1);
    setDialogoAbierto(true);
  }

  function manejarRegistro(cuerpo: RegistrarMovimiento) {
    // Sin optimismo: el dialogo se cierra cuando el servidor confirma. Con
    // dinero, la confirmacion no es latencia, es el hecho.
    cobro.mutate(cuerpo, {
      onSuccess: () => setDialogoAbierto(false),
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Caja</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Presupuestos emitidos y movimientos de la cuenta del paciente. Los
          asientos del ledger son definitivos.
        </p>
      </div>

      <section aria-label="Seleccion de paciente" className="max-w-xl">
        <h2 className="mb-2 text-sm font-medium text-foreground">Paciente</h2>
        <BuscadorDePaciente
          seleccionado={paciente}
          onSeleccionar={(elegido) => {
            setPaciente(elegido);
            setSeleccionado(undefined);
          }}
        />
      </section>

      {paciente !== undefined && esRecepcion && (
        <div
          role="tablist"
          aria-label="Vistas de la caja"
          className="inline-flex rounded-lg border border-border bg-muted/40 p-1"
        >
          {(
            [
              ['cuenta', 'Estado de cuenta'],
              ['presupuestos', 'Presupuestos y movimientos'],
            ] as const
          ).map(([valor, texto]) => (
            <button
              key={valor}
              type="button"
              role="tab"
              aria-selected={pestana === valor}
              onClick={() => setPestana(valor)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                pestana === valor
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {texto}
            </button>
          ))}
        </div>
      )}

      {paciente === undefined ? (
        <SinPacienteSeleccionado />
      ) : verCuenta ? (
        <section role="tabpanel" aria-label="Estado de cuenta" className="max-w-4xl">
          {estadoDeCuenta.isPending ? (
            <CajaCargando filas={3} />
          ) : estadoDeCuenta.isError ? (
            <CajaConError
              titulo="No se pudo cargar el estado de cuenta"
              mensaje={mensajeParaUsuario(estadoDeCuenta.error)}
              onReintentar={() => void estadoDeCuenta.refetch()}
            />
          ) : (
            <EstadoDeCuenta
              estado={estadoDeCuenta.data}
              enviando={abono.isPending}
              onRegistrar={(cuerpo, alTerminar) =>
                abono.mutate(cuerpo, { onSuccess: alTerminar })
              }
            />
          )}
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-foreground">
                Presupuestos emitidos
              </h2>
              {/*
                Cierra el circuito comercial: hasta ahora la caja mostraba
                presupuestos sin poder emitir ninguno.

                SOLO PARA ODONTOLOGO, y la restriccion no es de esta pantalla:
                `POST /presupuestos` lleva `@Roles(ODONTOLOGO)` en el backend.
                Un presupuesto fija que se va a hacer, cuanto dura y cuanto
                cuesta — es un juicio clinico ademas de comercial, y por eso lo
                firma quien lo va a ejecutar. Ni recepcion ni administracion
                pueden emitirlo.

                Se descubrio en la verificacion en vivo del 2026-09-21: el boton
                se pinto para todos y recepcion recibia un 403 garantizado al
                pulsarlo. Un boton que siempre falla es peor que uno ausente.
              */}
              {puedeEmitirPresupuesto && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDialogoPresupuesto(true)}
                >
                  Nuevo presupuesto
                </Button>
              )}
            </div>

            {presupuestos.isPending ? (
              <CajaCargando />
            ) : presupuestos.isError ? (
              <CajaConError
                titulo="No se pudieron cargar los presupuestos"
                mensaje={mensajeParaUsuario(presupuestos.error)}
                onReintentar={() => void presupuestos.refetch()}
              />
            ) : (
              <>
                <ListaPresupuestos
                  presupuestos={presupuestos.data?.items ?? []}
                  seleccionadoId={seleccionado?.id}
                  onSeleccionar={setSeleccionado}
                />
                {seleccionado !== undefined && (
                  <DetallePresupuesto
                    presupuesto={seleccionado}
                    nombrePorTratamiento={nombrePorTratamiento}
                    onCobrar={(presupuesto) => abrirCobro(presupuesto.total)}
                    rol={perfil.data?.rol}
                    miDoctorId={miPerfilDoctor.data?.id}
                    cambiandoEstado={transicion.isPending}
                    onCambiarEstado={(estado) =>
                      transicion.mutate(
                        { id: seleccionado.id, estado },
                        {
                          /*
                            La fila seleccionada se reemplaza por la que devuelve
                            el servidor. Sin esto, el detalle seguiria mostrando
                            los `transicionesPermitidas` del estado ANTERIOR y
                            ofreceria botones que ya no son legales, hasta que la
                            invalidacion refrescara la lista.
                          */
                          onSuccess: (actualizado) => setSeleccionado(actualizado),
                        },
                      )
                    }
                  />
                )}
              </>
            )}
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-foreground">
                Movimientos del ledger
              </h2>
              <button
                type="button"
                onClick={() => abrirCobro('')}
                className="rounded px-2 py-1 text-sm text-blue-800 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Registrar movimiento
              </button>
            </div>

            {extracto.isPending ? (
              <CajaCargando filas={2} />
            ) : extracto.isError ? (
              <CajaConError
                titulo="No se pudieron cargar los movimientos"
                mensaje={mensajeParaUsuario(extracto.error)}
                onReintentar={() => void extracto.refetch()}
              />
            ) : (
              <ExtractoDelPaciente extracto={extracto.data} />
            )}
          </div>
        </div>
      )}

      {paciente !== undefined && (
        <DialogoCobro
          key={aperturas}
          abierto={dialogoAbierto}
          onCambioApertura={setDialogoAbierto}
          paciente={paciente}
          importeSugerido={importeSugerido}
          onRegistrar={manejarRegistro}
          enviando={cobro.isPending}
        />
      )}

      {paciente !== undefined && (
        <DialogoNuevoPresupuesto
          /*
            `key` distinta por apertura, igual que el dialogo de cobro: sin ella
            React conserva el estado interno y la segunda emision arrancaria con
            las lineas de la primera ya cargadas.
          */
          key={`presupuesto-${aperturas}`}
          abierto={dialogoPresupuesto}
          onCambioApertura={setDialogoPresupuesto}
          paciente={paciente}
          doctores={doctores.data?.items ?? []}
          onEmitir={(cuerpo) =>
            emision.mutate(cuerpo, {
              onSuccess: () => {
                setDialogoPresupuesto(false);
                setAperturas((n) => n + 1);
              },
            })
          }
          enviando={emision.isPending}
        />
      )}
    </div>
  );
}
