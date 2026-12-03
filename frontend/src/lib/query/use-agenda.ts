'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { confirmarPagoDeReserva } from '@/lib/api/pagos';
import {
  agendarCita,
  buscarPacientes,
  cambiarEstadoDeCita,
  listarCatalogoOfertable,
  listarCitas,
  listarDoctores,
} from '@/lib/api/recepcion';
import { aClaveDeDia, limitesDelDia } from '@/lib/fecha';
import { formatearImporte } from '@/lib/formato';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type {
  AgendarCita,
  CitaRespuesta,
  EstadoCita,
  PaginaRespuesta,
} from '@/types/api';

/**
 * Estado de servidor de la multi-agenda.
 *
 * El reparto de optimismo esta decidido aqui y no en los componentes, porque es
 * una decision de integridad y no de interfaz:
 *
 *   PATCH estado  -> optimista. Confirmar o cancelar casi nunca falla y el
 *                    rebote instantaneo es lo que hace usable un mostrador.
 *   POST cita     -> NO optimista. El rechazo por solapamiento es ESPERABLE, no
 *                    excepcional: pintar una cita que desaparece dos segundos
 *                    despues hace creer a recepcion que quedo agendada.
 *   PATCH pago    -> NO optimista, y es el caso menos discutible de los tres:
 *                    mueve dinero a un ledger append-only. Anticipar en pantalla
 *                    un asiento que el servidor pudo rechazar deja a recepcion
 *                    creyendo que cobro algo que no consta en ninguna parte.
 */

type PaginaDeCitas = PaginaRespuesta<CitaRespuesta>;

export function useAgendaDelDia(dia: Date) {
  const claveDelDia = aClaveDeDia(dia);

  return useQuery({
    queryKey: claves.agendaDelDia(claveDelDia),
    queryFn: ({ signal }) => listarCitas(limitesDelDia(dia), signal),
    /**
     * 30 s. La agenda es el dato mas compartido del sistema —tres consultas y un
     * mostrador escriben sobre ella— asi que conviene que caduque pronto, pero
     * no tanto como para recargar mientras alguien teclea.
     */
    staleTime: 30_000,
  });
}

/**
 * Todas las citas en un estado, sin acotar por dia.
 *
 * LA USA EL PANEL DE RECEPCION para contar las reservas pendientes de cobro. No
 * se filtra por fecha porque el plazo de RN-05 corre para todas, no solo para
 * las de hoy: una reserva de la semana que viene expira igual si nadie verifica
 * el adelanto, y es precisamente la que mas margen queda de salvar.
 *
 * SE LEE `total`, NO `items.length`. La respuesta esta paginada al techo del
 * backend, asi que contar sobre `items` daria el tamaño de la pagina en cuanto
 * hubiera mas de cien — el mismo error que `PanelDeAdministracion` documenta.
 *
 * `staleTime` de 30 s, igual que la agenda: es el mismo dato compartido por un
 * mostrador y tres consultas.
 */
export function useCitasPorEstado(estado: EstadoCita) {
  return useQuery({
    queryKey: claves.citasPorEstado(estado),
    queryFn: ({ signal }) => listarCitas({ estado }, signal),
    staleTime: 30_000,
  });
}

export function useDoctores() {
  return useQuery({
    queryKey: claves.doctores,
    queryFn: ({ signal }) => listarDoctores(signal),
    // El cuadro profesional de una clinica no cambia durante una jornada.
    staleTime: 10 * 60_000,
  });
}

export function useCatalogoOfertable(doctorId: string | undefined) {
  return useQuery({
    queryKey: claves.catalogoOfertable(doctorId ?? 'sin-doctor'),
    queryFn: ({ signal }) => listarCatalogoOfertable(doctorId!, signal),
    enabled: doctorId !== undefined && doctorId.length > 0,
    staleTime: 60_000,
  });
}

/**
 * Busqueda de pacientes para el selector.
 *
 * `enabled` a partir de dos caracteres: con uno solo, el servidor devolveria
 * media clinica y la lista no ayudaria a elegir. `placeholderData` conserva los
 * resultados anteriores mientras llega la busqueda nueva, para que la lista no
 * parpadee a vacio entre teclas.
 */
export function useBusquedaDePacientes(texto: string) {
  const termino = texto.trim();

  return useQuery({
    queryKey: claves.busquedaDePacientes(termino),
    queryFn: ({ signal }) => buscarPacientes(termino, signal),
    enabled: termino.length >= 2,
    staleTime: 60_000,
    placeholderData: (anterior) => anterior,
  });
}

/**
 * Cambio de estado, optimista y con reversion.
 *
 * El estado destino viene de `transicionesPermitidas` de la propia cita, asi que
 * la maquina de estados no se replica en el cliente. Lo que si se anticipa es el
 * efecto visible: la cita cambia de color y de botones al instante.
 *
 * `ocupaAgenda` NO se toca en la escritura optimista, y es deliberado: depende
 * del `WHERE` parcial del EXCLUDE —CANCELADA libera la franja, COMPLETADA no— y
 * adivinarlo aqui seria reimplementar una regla del motor. Lo corrige la
 * respuesta real en `onSuccess`.
 */
export function useCambiarEstadoDeCita(dia: Date) {
  const clienteDeConsultas = useQueryClient();
  const clave = claves.agendaDelDia(aClaveDeDia(dia));

  return useMutation({
    mutationFn: ({ id, estado }: { id: string; estado: EstadoCita }) =>
      cambiarEstadoDeCita(id, estado),

    onMutate: async ({ id, estado }) => {
      await clienteDeConsultas.cancelQueries({ queryKey: clave });
      const anterior = clienteDeConsultas.getQueryData<PaginaDeCitas>(clave);

      clienteDeConsultas.setQueryData<PaginaDeCitas>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((cita) =>
                cita.id === id
                  ? // Se vacian las transiciones mientras el servidor confirma:
                    // dejar los botones del estado ANTERIOR permitiria encadenar
                    // una transicion ya invalida sobre un estado no confirmado.
                    { ...cita, estado, transicionesPermitidas: [] }
                  : cita,
              ),
            },
      );

      return { anterior };
    },

    onSuccess: (actualizada) => {
      clienteDeConsultas.setQueryData<PaginaDeCitas>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((cita) =>
                cita.id === actualizada.id ? actualizada : cita,
              ),
            },
      );
    },

    onError: (error: unknown, _variables, contexto) => {
      clienteDeConsultas.setQueryData<PaginaDeCitas>(clave, contexto?.anterior);
      toast.error('No se pudo cambiar el estado de la cita', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({ queryKey: clave });
    },
  });
}

/**
 * Traduce el 409 del alta de cita, que llega generico.
 *
 * `SolapamientoCitasError` extiende `ConflictoDeEstadoError`, y el filtro global
 * del backend sustituye el mensaje por uno de categoria: "La operacion entra en
 * conflicto con el estado actual del recurso". Correcto como politica —no se
 * filtran detalles internos— pero inutil en un mostrador.
 *
 * Aqui NO se inventa nada: se aprovecha que esta pantalla sabe que el 409 vino
 * de intentar ocupar una franja, que es contexto que el backend no tiene.
 */
export function mensajeDeAgendamiento(error: unknown): string {
  if (error instanceof ErrorDeApi && error.status === 409) {
    return 'Ese horario ya esta ocupado para ese doctor. Elija otra franja o revise la agenda del dia.';
  }
  return mensajeParaUsuario(error);
}

/**
 * Alta de cita. SIN optimismo, por decision explicita.
 *
 * Al confirmar, se invalida la agenda del dia para que la cita aparezca con los
 * datos que devolvio el servidor —incluidos `estado` y `transicionesPermitidas`,
 * que el cliente no puede deducir—.
 */
export function useAgendarCita(dia: Date) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: AgendarCita) => agendarCita(cuerpo),

    onSuccess: (creada) => {
      // Se invalida el dia de la cita CREADA y no el que se esta mirando: se
      // puede agendar para otra fecha desde la agenda de hoy.
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.agendaDelDia(aClaveDeDia(new Date(creada.fechaHoraInicio))),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.agendaDelDia(aClaveDeDia(dia)),
      });
      toast.success('Cita agendada');
    },

    onError: (error: unknown) => {
      toast.error('No se pudo agendar la cita', {
        description: mensajeDeAgendamiento(error),
      });
    },
  });
}

/**
 * Traduce los errores de la confirmacion del adelanto, que llegan genericos.
 *
 * Mismo criterio que `mensajeDeAgendamiento` y por la misma causa: el filtro
 * global del backend sustituye el mensaje de todo 409 por «La operacion entra en
 * conflicto con el estado actual del recurso». Correcto como politica —no se
 * filtran detalles internos— e inservible delante de un paciente que espera.
 *
 * EL 409 TIENE UNA CAUSA DOMINANTE Y UNA RESIDUAL, y el mensaje atiende a la
 * primera: la cita dejo de estar RESERVADA entre que recepcion abrio el aviso y
 * pulso confirmar —el barrido la expiro, o alguien la confirmo o cancelo desde
 * otro puesto—. La residual es una colision de claves de idempotencia, que con
 * un UUID v4 no ocurre en la practica; y si ocurriera, la salida que el mensaje
 * propone —volver a abrir el aviso, que genera una clave nueva— tambien la
 * resuelve.
 *
 * EL 403 NO SE TOCA: el filtro si deja pasar su mensaje de dominio, que ya dice
 * que este rol no confirma cobros.
 */
export function mensajeDeConfirmacionDePago(error: unknown): string {
  if (error instanceof ErrorDeApi && error.status === 409) {
    return (
      'La reserva ya no esta pendiente de pago: pudo vencer el plazo de retencion, ' +
      'o alguien la confirmo o cancelo desde otro puesto. Recargue la agenda para ver ' +
      'en que estado quedo antes de volver a intentarlo.'
    );
  }
  return mensajeParaUsuario(error);
}

/**
 * Confirmacion del adelanto del 30% (RN-06, RN-07).
 *
 * NO ES OPTIMISTA, al contrario que el cambio de estado, y la diferencia no es de
 * criterio sino de consecuencia: esto asienta dinero en un libro que no admite
 * UPDATE. Pintar la cita como AGENDADA antes de la respuesta y revertirla al
 * fallar deja a recepcion con el recuerdo de haber cobrado; y el paciente ya se
 * fue del mostrador.
 *
 * LA CLAVE LLEGA DESDE FUERA, en las variables de la mutacion. Generarla aqui
 * —en el `mutationFn`— seria generarla una vez por envio, que es exactamente lo
 * que anula la garantia: ver `nuevaClaveDeIdempotencia`. Quien abre el dialogo la
 * crea una vez y la conserva mientras ese dialogo siga abierto, asi que reintentar
 * tras un timeout es una repeticion y no un segundo cobro.
 *
 * SE INVALIDA TAMBIEN EL EXTRACTO DEL PACIENTE: la confirmacion genera un asiento
 * en `transacciones`, asi que su saldo en la pantalla de caja quedo viejo. Sin
 * esto, recepcion cobraria el adelanto y lo veria pendiente al abrir la cuenta.
 */
export function useConfirmarPagoDeReserva(dia: Date) {
  const clienteDeConsultas = useQueryClient();
  const clave = claves.agendaDelDia(aClaveDeDia(dia));

  return useMutation({
    mutationFn: ({
      citaId,
      claveIdempotencia,
    }: {
      citaId: string;
      claveIdempotencia: string;
    }) => confirmarPagoDeReserva(citaId, claveIdempotencia),

    onSuccess: (confirmacion) => {
      // La respuesta trae la cita COMPLETA —con su estado y sus transiciones—
      // precisamente para no tener que volver a pedirla aqui.
      clienteDeConsultas.setQueryData<PaginaDeCitas>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((cita) =>
                cita.id === confirmacion.cita.id ? confirmacion.cita : cita,
              ),
            },
      );

      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.extracto(confirmacion.cita.pacienteId),
      });

      /*
        DOS MENSAJES DISTINTOS, porque son dos hechos distintos para quien esta en
        el mostrador. `repetida` existe en la respuesta justamente para esto: el
        codigo HTTP es 200 en los dos casos —eso es lo que RN-07 promete— y sin
        el campo la pantalla no podria distinguir «acabo de cobrar» de «esto ya
        estaba cobrado». Decirle «adelanto confirmado» a quien reintenta tras un
        timeout le haria pensar que cobro dos veces.
      */
      if (confirmacion.repetida) {
        toast.info('Este cobro ya estaba registrado', {
          description:
            'No se asento el adelanto por segunda vez. La cita ya figura como agendada.',
        });
        return;
      }

      toast.success('Adelanto confirmado', {
        description: `Se asentaron ${formatearImporte(confirmacion.adelanto)}, el ${
          confirmacion.porcentajeAplicado
        }% de ${formatearImporte(confirmacion.precioBase)}.`,
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo confirmar el pago', {
        description: mensajeDeConfirmacionDePago(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({ queryKey: clave });
    },
  });
}
