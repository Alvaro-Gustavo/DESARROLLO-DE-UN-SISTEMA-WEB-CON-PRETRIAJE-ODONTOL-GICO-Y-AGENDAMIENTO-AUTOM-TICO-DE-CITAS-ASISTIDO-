'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  cambiarEstadoDePresupuesto,
  crearPresupuesto,
  listarPresupuestos,
  listarTransacciones,
  registrarMovimiento,
} from '@/lib/api/recepcion';
import { obtenerEstadoDeCuenta, registrarAbono } from '@/lib/api/estado-de-cuenta';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type {
  CrearPresupuesto,
  EstadoPresupuesto,
  RegistrarAbono,
  RegistrarMovimiento,
} from '@/types/api';

/**
 * Estado de servidor de la caja.
 *
 * NINGUNA ESCRITURA DE ESTE MODULO ES OPTIMISTA, y no es una omision.
 *
 * El ledger es inmutable por construccion: sus triggers rechazan UPDATE, DELETE
 * y TRUNCATE con SQLSTATE 23001. Un asiento equivocado no se borra, se compensa
 * con un AJUSTE que solo puede registrar un SUPERADMIN. Anticipar visualmente un
 * cobro que despues no existe deja a la caja creyendo que cobro, y el desfase se
 * descubre al cuadrar el dia.
 *
 * Con dinero, la confirmacion del servidor no es un detalle de latencia: es el
 * hecho.
 */

export function usePresupuestos(pacienteId: string | undefined) {
  return useQuery({
    queryKey: claves.presupuestos(pacienteId),
    queryFn: ({ signal }) => listarPresupuestos({ pacienteId }, signal),
    staleTime: 30_000,
  });
}

export function useExtracto(pacienteId: string | undefined) {
  return useQuery({
    queryKey: claves.extracto(pacienteId ?? 'sin-paciente'),
    queryFn: ({ signal }) => listarTransacciones(pacienteId!, signal),
    enabled: pacienteId !== undefined && pacienteId.length > 0,
    staleTime: 30_000,
  });
}

/**
 * Registro de un cobro.
 *
 * Al confirmar se invalida el extracto del paciente —para que el asiento y el
 * saldo se recalculen desde el servidor— y tambien sus presupuestos: aunque el
 * backend NO vincula transacciones con presupuestos, quien cobra suele cambiar
 * despues el estado de la oferta, y conviene que la lista no quede rancia.
 */
export function useRegistrarCobro(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: RegistrarMovimiento) => registrarMovimiento(cuerpo),

    onSuccess: () => {
      toast.success('Movimiento registrado en el ledger');
    },

    onError: (error: unknown) => {
      toast.error('No se pudo registrar el movimiento', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.extracto(pacienteId),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.presupuestos(pacienteId),
      });
    },
  });
}

/**
 * Emision de un presupuesto nuevo.
 *
 * TAMPOCO ES OPTIMISTA, por el mismo criterio del resto del modulo. Aqui el
 * motivo no es un trigger sino una asimetria del ciclo de vida: `presupuestos`
 * no expone DELETE, asi que una oferta emitida por error no se retira — se
 * rechaza cambiando su estado, y queda en el historial comercial del paciente.
 * Anticipar visualmente una emision que despues falla dejaria a recepcion
 * creyendo que ya ofrecio algo.
 *
 * INVALIDA TAMBIEN EL EXTRACTO, aunque emitir un presupuesto NO mueva el ledger.
 * Puede parecer de mas y no lo es: la pantalla de caja calcula el saldo en
 * cliente y muestra los presupuestos junto al extracto, asi que dejar una de las
 * dos listas sin refrescar produce una vista donde el presupuesto nuevo aparece
 * y el resumen todavia cuenta el anterior.
 */
export function useCrearPresupuesto(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: CrearPresupuesto) => crearPresupuesto(cuerpo),

    onSuccess: (presupuesto) => {
      toast.success('Presupuesto emitido', {
        description: `Total ${presupuesto.total} Bs. Vence el ${
          presupuesto.fechaVencimiento === null
            ? 'sin fecha'
            : new Date(presupuesto.fechaVencimiento).toLocaleDateString('es-BO')
        }.`,
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo emitir el presupuesto', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.presupuestos(pacienteId),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.extracto(pacienteId),
      });
    },
  });
}

/**
 * Cambio de estado de un presupuesto: enviar, aceptar o rechazar.
 *
 * TAMPOCO ES OPTIMISTA, como el resto del modulo, pero aqui el motivo es
 * distinto del ledger: **la transicion puede ser rechazada por quien la pide,
 * no solo por el estado**. Aceptar un presupuesto exige ser recepcion o
 * administracion y NO ser el odontologo que lo emitio; enviarlo exige ser
 * justamente ese odontologo. Anticipar visualmente un cambio que el backend va
 * a rechazar por segregacion de funciones dejaria a quien mira creyendo que
 * registro la respuesta del paciente.
 *
 * SE INVALIDA TAMBIEN EL EXTRACTO aunque cambiar de estado no mueva el ledger:
 * la pantalla de caja muestra ambas cosas juntas y quien acepta un presupuesto
 * suele cobrar a continuacion.
 */
export function useCambiarEstadoDePresupuesto(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: ({ id, estado }: { id: string; estado: EstadoPresupuesto }) =>
      cambiarEstadoDePresupuesto(id, estado),

    onSuccess: (presupuesto) => {
      toast.success(`Presupuesto ${ETIQUETA_DE_ESTADO[presupuesto.estadoAlmacenado]}`);
    },

    onError: (error: unknown) => {
      toast.error('No se pudo cambiar el estado del presupuesto', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.presupuestos(pacienteId),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.extracto(pacienteId),
      });
    },
  });
}

/**
 * Como se lee cada estado tras confirmarse.
 *
 * Se usa el estado ALMACENADO y no el vigente: tras aceptar, ambos coinciden,
 * pero usar el vigente haria que un presupuesto que venciera entre la peticion
 * y la respuesta anunciara "vencido" cuando lo que acaba de ocurrir es otra cosa.
 */
const ETIQUETA_DE_ESTADO: Record<EstadoPresupuesto, string> = {
  BORRADOR: 'devuelto a borrador',
  ENVIADO: 'enviado al paciente',
  ACEPTADO: 'aceptado',
  RECHAZADO: 'rechazado',
  VENCIDO: 'vencido',
};

/**
 * Estado de cuenta calculado por el backend. Solo se pide para recepcion: al
 * resto de roles el endpoint responde 403, y pedirlo seria una llamada que se
 * sabe fallida.
 */
export function useEstadoDeCuenta(
  pacienteId: string | undefined,
  habilitado: boolean,
) {
  return useQuery({
    queryKey: claves.estadoDeCuenta(pacienteId ?? 'sin-paciente'),
    queryFn: ({ signal }) => obtenerEstadoDeCuenta(pacienteId!, signal),
    enabled: habilitado && pacienteId !== undefined,
    staleTime: 30_000,
  });
}

/** Registrar un abono. Refresca el estado de cuenta y el extracto. */
export function useRegistrarAbono(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: RegistrarAbono) => registrarAbono(cuerpo),

    onSuccess: (movimiento) => {
      toast.success('Abono registrado', {
        description: `${movimiento.importe} Bs asentados en la cuenta del paciente.`,
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo registrar el abono', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.estadoDeCuenta(pacienteId),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.extracto(pacienteId),
      });
    },
  });
}
