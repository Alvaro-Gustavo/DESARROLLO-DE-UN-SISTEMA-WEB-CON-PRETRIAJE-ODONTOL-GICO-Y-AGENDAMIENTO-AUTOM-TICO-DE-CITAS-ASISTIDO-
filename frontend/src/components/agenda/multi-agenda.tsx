'use client';

import { CalendarPlusIcon, RefreshCwIcon, StethoscopeIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ColumnaDeDoctor } from './columna-de-doctor';
import { DialogoAgendar } from './dialogo-agendar';
import { DialogoConfirmarPago } from './dialogo-confirmar-pago';
import { FiltroDeDoctores } from './filtro-de-doctores';
import { NavegadorDeFecha } from './navegador-de-fecha';
import {
  AgendaCargando,
  AgendaConError,
  DiaSinCitas,
  SinDoctores,
} from './estados-agenda';
import { Button } from '@/components/ui/button';
import { nuevaClaveDeIdempotencia } from '@/lib/api/pagos';
import { mensajeParaUsuario } from '@/lib/http/errores';
import {
  useAgendaDelDia,
  useAgendarCita,
  useCambiarEstadoDeCita,
  useConfirmarPagoDeReserva,
  useDoctores,
} from '@/lib/query/use-agenda';
import { useMiPerfilDoctor } from '@/lib/query/use-catalogo';
import { usePerfilActual } from '@/lib/query/use-clinico';
import { useDatosDeMostrador } from '@/lib/query/use-datos-de-mostrador';
import type { AgendarCita, CitaRespuesta, EstadoCita } from '@/types/api';

/**
 * Multi-agenda del consultorio.
 *
 * UNA SOLA PETICION TRAE EL DIA COMPLETO y el reparto por columnas se hace aqui.
 * La alternativa —una consulta por doctor— multiplica las llamadas al cambiar de
 * fecha y, peor, permite que las respuestas lleguen desordenadas: tres columnas
 * pintadas desde tres instantes distintos parecen una agenda coherente y no lo
 * son.
 *
 * LIMITACION DEL CONTRATO QUE SE VE EN PANTALLA: el backend NO expone el nombre
 * de los odontologos. `DoctorRespuesta` tiene `especialidad` y
 * `numeroColegiatura`, nada mas —el nombre vive en `usuarios`, que no se
 * publica—. Las columnas se rotulan con especialidad y colegiatura, que
 * identifican sin ambiguedad aunque no sea lo que recepcion diria en voz alta.
 * Inventar un nombre o mostrar el UUID habria sido peor.
 *
 * DOS VISTAS SEGUN QUIEN MIRA (2026-10-09). Recepcion ve la agenda consolidada
 * con el selector de odontologos. El ODONTOLOGO ve UNA columna, la suya, sin
 * selector: `GET /citas` ya le devuelve solo sus citas —el backend impone su
 * `doctorId` en la consulta—, asi que un selector le ofreceria columnas que
 * siempre estarian vacias. Tampoco se le ofrece agendar ni confirmar cobros, que
 * el backend le rechaza.
 *
 * LO QUE ESTA PANTALLA OCULTA NO ES LA SEGURIDAD. Si alguien forzara el selector
 * en el navegador, la respuesta de red seguiria sin traer citas ajenas.
 */
export function MultiAgenda({
  citaDeAviso,
  citaResaltada,
  onVerAntecedente,
}: {
  readonly citaDeAviso?: CitaRespuesta;
  readonly citaResaltada?: string;
  readonly onVerAntecedente?: (cita: CitaRespuesta) => void;
} = {}) {
  const [dia, setDia] = useState(() => new Date());
  const avisoPosicionado = useRef('');
  useEffect(() => {
    if (!citaDeAviso) {
      avisoPosicionado.current = '';
      return;
    }
    if (avisoPosicionado.current === citaDeAviso.id) return;
    avisoPosicionado.current = citaDeAviso.id;
    setDia(new Date(citaDeAviso.fechaHoraInicio));
  }, [citaDeAviso]);
  /**
   * Se guarda lo OCULTO, no lo visible, y el matiz evita un efecto.
   *
   * Con un conjunto de visibles habria que rellenarlo cuando llega la lista de
   * doctores —que no existe en el primer render—, y eso es un `setState` dentro
   * de un `useEffect`: un render en cascada que React 19 señala como tal.
   * Guardando las exclusiones, "todos visibles" es simplemente el conjunto
   * vacio, y la lista real se DERIVA. Ademas se comporta mejor: si manana
   * aparece un odontologo nuevo, entra visible por defecto en vez de quedar
   * fuera porque nadie lo anadio al conjunto.
   */
  const [ocultos, setOcultos] = useState<ReadonlySet<string>>(new Set());
  const [dialogoAbierto, setDialogoAbierto] = useState(false);
  const [aperturas, setAperturas] = useState(0);
  /**
   * La reserva en revision Y SU CLAVE DE IDEMPOTENCIA, juntas.
   *
   * LA CLAVE SE CREA AL ABRIR EL AVISO, no al enviar la peticion, y es la pieza
   * que hace cumplir RN-07. Mientras este objeto no cambie, todos los envios son
   * el MISMO intento: si el primero se queda sin respuesta por un timeout y
   * recepcion vuelve a pulsar, el backend reconoce la repeticion y devuelve el
   * resultado del primero en vez de asentar el adelanto otra vez. Generarla en
   * el `mutationFn` daria una clave nueva por envio y el segundo seria un cobro
   * nuevo, que es justo lo que no puede pasar en un libro sin UPDATE.
   *
   * Cerrar y volver a abrir el aviso SI es un intento nuevo, con clave nueva. Es
   * lo correcto: quien lo cierra esta renunciando a ese intento.
   */
  const [enRevision, setEnRevision] = useState<{
    readonly cita: CitaRespuesta;
    readonly clave: string;
  } | null>(null);

  const perfil = usePerfilActual();
  const esOdontologo = perfil.data?.rol === 'ODONTOLOGO';
  const miPerfilDoctor = useMiPerfilDoctor(esOdontologo);
  const miDoctorId = esOdontologo ? miPerfilDoctor.data?.id : undefined;

  const doctores = useDoctores();
  const agenda = useAgendaDelDia(dia);
  const cambiarEstado = useCambiarEstadoDeCita(dia);
  const agendar = useAgendarCita(dia);
  const confirmarPago = useConfirmarPagoDeReserva(dia);

  /*
    Para el odontologo, la lista de columnas se reduce a la suya. Sin perfil
    profesional queda vacia y se pinta el estado «sin doctores» en vez de las
    columnas de todos.
  */
  const listaDeDoctores = useMemo(() => {
    const todos = doctores.data?.items ?? [];
    return esOdontologo
      ? todos.filter((doctor) => doctor.id === miDoctorId)
      : todos;
  }, [doctores.data, esOdontologo, miDoctorId]);
  const citas = useMemo(() => agenda.data?.items ?? [], [agenda.data]);
  useEffect(() => {
    if (citaResaltada && citas.some((c) => c.id === citaResaltada))
      document
        .getElementById(`cita-${citaResaltada}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [citaResaltada, citas]);

  /** Lo visible se deriva: todos menos los que se apagaron a mano. */
  const visibles = useMemo(
    () =>
      new Set(
        listaDeDoctores
          .map((doctor) => doctor.id)
          .filter((id) => !ocultos.has(id)),
      ),
    [listaDeDoctores, ocultos],
  );

  const nombrePorDoctor = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const doctor of listaDeDoctores) {
      mapa.set(
        doctor.id,
        `${doctor.especialidad} · ${doctor.numeroColegiatura}`,
      );
    }
    return mapa;
  }, [listaDeDoctores]);

  /*
    Nombres de paciente y tratamiento, y precio base, de las citas del dia. La
    resolucion vive en un hook compartido con el widget de cobros del panel: los
    dos alimentan el mismo dialogo de confirmacion, y dos copias acabarian
    mostrando importes distintos a quien cobra.
  */
  const idsDeDoctores = useMemo(
    () => listaDeDoctores.map((doctor) => doctor.id),
    [listaDeDoctores],
  );
  const { nombrePorPaciente, nombrePorTratamiento, precioPorTratamiento } =
    useDatosDeMostrador(citas, idsDeDoctores);

  const citasPorDoctor = useMemo(() => {
    const mapa = new Map<string, CitaRespuesta[]>();
    for (const cita of citas) {
      const existentes = mapa.get(cita.doctorId) ?? [];
      existentes.push(cita);
      mapa.set(cita.doctorId, existentes);
    }
    for (const lista of mapa.values()) {
      lista.sort(
        (a, b) =>
          new Date(a.fechaHoraInicio).getTime() -
          new Date(b.fechaHoraInicio).getTime(),
      );
    }
    return mapa;
  }, [citas]);

  const conteoPorDoctor = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const [doctorId, lista] of citasPorDoctor) {
      mapa.set(doctorId, lista.length);
    }
    return mapa;
  }, [citasPorDoctor]);

  function abrirAgendamiento() {
    setAperturas((veces) => veces + 1);
    setDialogoAbierto(true);
  }

  function manejarAgendar(cuerpo: AgendarCita) {
    // Sin optimismo: el dialogo se cierra SOLO cuando el servidor confirma. El
    // rechazo por solapamiento es esperable, y una cita que aparece y
    // desaparece deja a recepcion creyendo que quedo agendada.
    agendar.mutate(cuerpo, {
      onSuccess: () => setDialogoAbierto(false),
    });
  }

  function manejarCambioDeEstado(cita: CitaRespuesta, estado: EstadoCita) {
    cambiarEstado.mutate({ id: cita.id, estado });
  }

  function abrirConfirmacionDePago(cita: CitaRespuesta) {
    setEnRevision({ cita, clave: nuevaClaveDeIdempotencia() });
  }

  function manejarConfirmacionDePago() {
    if (enRevision === null) {
      return;
    }

    confirmarPago.mutate(
      { citaId: enRevision.cita.id, claveIdempotencia: enRevision.clave },
      {
        /*
          EL AVISO SE CIERRA SOLO AL CONFIRMAR EL SERVIDOR, igual que el de
          agendar. Si falla, sigue abierto con la misma clave: reintentar desde
          ahi es el mismo intento y no un segundo cobro. Cerrarlo al fallar
          obligaria a abrirlo de nuevo —clave nueva— y convertiria el reintento
          tras un timeout en el cobro duplicado que RN-07 existe para impedir.
        */
        onSuccess: () => setEnRevision(null),
      },
    );
  }

  const cargandoIdentidad =
    perfil.isPending || (esOdontologo && miPerfilDoctor.isPending);

  if (cargandoIdentidad || doctores.isPending || agenda.isPending) {
    return (
      <div className="space-y-6">
        <Encabezado
          onAgendar={abrirAgendamiento}
          deshabilitado
          propia={esOdontologo}
        />
        <AgendaCargando />
      </div>
    );
  }

  if (doctores.isError || agenda.isError) {
    return (
      <div className="space-y-6">
        <Encabezado
          onAgendar={abrirAgendamiento}
          deshabilitado
          propia={esOdontologo}
        />
        <AgendaConError
          mensaje={mensajeParaUsuario(doctores.error ?? agenda.error)}
          onReintentar={() => {
            void doctores.refetch();
            void agenda.refetch();
          }}
        />
      </div>
    );
  }

  const doctoresVisibles = listaDeDoctores.filter((doctor) =>
    visibles.has(doctor.id),
  );

  return (
    <div className="space-y-6">
      <Encabezado
        onAgendar={abrirAgendamiento}
        recargando={agenda.isFetching}
        onRecargar={() => void agenda.refetch()}
        propia={esOdontologo}
      />

      <NavegadorDeFecha
        dia={dia}
        onCambiarDia={setDia}
        totalDeCitas={citas.length}
      />

      {listaDeDoctores.length === 0 ? (
        <SinDoctores />
      ) : (
        <>
          {/* El selector de odontologos es de recepcion. Ver la cabecera. */}
          {!esOdontologo && (
            <FiltroDeDoctores
              doctores={listaDeDoctores}
              nombrePorDoctor={nombrePorDoctor}
              visibles={visibles}
              citasPorDoctor={conteoPorDoctor}
              onAlternar={(doctorId) => {
                setOcultos((anteriores) => {
                  const siguiente = new Set(anteriores);
                  if (siguiente.has(doctorId)) {
                    siguiente.delete(doctorId);
                  } else {
                    siguiente.add(doctorId);
                  }
                  return siguiente;
                });
              }}
            />
          )}

          {citas.length === 0 ? (
            <DiaSinCitas
              onAgendar={esOdontologo ? undefined : abrirAgendamiento}
            />
          ) : (
            <div
              className={
                esOdontologo
                  ? 'grid max-w-2xl gap-4'
                  : 'grid gap-4 md:grid-cols-2 xl:grid-cols-3'
              }
            >
              {doctoresVisibles.map((doctor) => (
                <ColumnaDeDoctor
                  key={doctor.id}
                  nombreDoctor={
                    nombrePorDoctor.get(doctor.id) ?? doctor.especialidad
                  }
                  especialidad={doctor.especialidad}
                  citas={citasPorDoctor.get(doctor.id) ?? []}
                  nombrePorPaciente={nombrePorPaciente}
                  nombrePorTratamiento={nombrePorTratamiento}
                  onCambiarEstado={manejarCambioDeEstado}
                  onConfirmarPago={
                    esOdontologo ? undefined : abrirConfirmacionDePago
                  }
                  cambiando={cambiarEstado.isPending}
                  citaResaltada={citaResaltada}
                  onVerAntecedente={esOdontologo ? onVerAntecedente : undefined}
                />
              ))}
            </div>
          )}
        </>
      )}

      {!esOdontologo && (
        <>
          <DialogoConfirmarPago
            cita={enRevision?.cita ?? null}
            abierto={enRevision !== null}
            onCambioApertura={(abierto) => {
              if (!abierto) setEnRevision(null);
            }}
            nombrePaciente={
              enRevision === null
                ? undefined
                : nombrePorPaciente.get(enRevision.cita.pacienteId)
            }
            nombreTratamiento={
              enRevision === null
                ? undefined
                : nombrePorTratamiento.get(enRevision.cita.tipoTratamientoId)
            }
            precioBase={
              enRevision === null
                ? undefined
                : precioPorTratamiento.get(enRevision.cita.tipoTratamientoId)
            }
            onConfirmar={manejarConfirmacionDePago}
            enviando={confirmarPago.isPending}
          />

          <DialogoAgendar
            key={aperturas}
            abierto={dialogoAbierto}
            onCambioApertura={setDialogoAbierto}
            dia={dia}
            doctores={listaDeDoctores}
            nombrePorDoctor={nombrePorDoctor}
            citasDelDia={citas}
            onAgendar={manejarAgendar}
            enviando={agendar.isPending}
          />
        </>
      )}
    </div>
  );
}

function Encabezado({
  onAgendar,
  deshabilitado = false,
  recargando = false,
  onRecargar,
  propia = false,
}: {
  onAgendar: () => void;
  deshabilitado?: boolean;
  recargando?: boolean;
  onRecargar?: () => void;
  /** Vista del odontologo: su agenda, sin agendar. */
  propia?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-foreground">
          {propia && (
            <StethoscopeIcon
              aria-hidden="true"
              className="size-6 text-emerald-700"
            />
          )}
          {propia ? 'Mi agenda' : 'Agenda del consultorio'}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {propia
            ? 'Revise sus citas y los antecedentes reportados por sus pacientes antes de la consulta.'
            : 'Las agendas de todos los odontologos en una sola vista. El solapamiento lo impide la base de datos, no esta pantalla.'}
        </p>
      </div>

      <div className="flex items-center gap-2">
        {onRecargar !== undefined && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRecargar}
            aria-busy={recargando}
          >
            <RefreshCwIcon
              aria-hidden="true"
              className={recargando ? 'animate-spin' : undefined}
            />
            <span className="sr-only sm:not-sr-only">Actualizar</span>
          </Button>
        )}
        {!propia && (
          <Button type="button" onClick={onAgendar} disabled={deshabilitado}>
            <CalendarPlusIcon aria-hidden="true" />
            Agendar cita
          </Button>
        )}
      </div>
    </div>
  );
}
