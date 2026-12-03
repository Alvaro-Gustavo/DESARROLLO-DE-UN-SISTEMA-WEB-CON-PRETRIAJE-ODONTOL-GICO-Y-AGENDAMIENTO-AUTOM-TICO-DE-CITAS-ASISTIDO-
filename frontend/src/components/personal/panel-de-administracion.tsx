'use client';

import { InfoIcon } from 'lucide-react';
import { useState } from 'react';

import {
  TarjetaDeAcceso,
  TarjetaIndicador,
} from '@/components/panel/tarjeta-indicador';
import { GestionDeCuentas } from '@/components/personal/gestion-de-cuentas';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { formatearDiaLargo } from '@/lib/fecha';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { useAgendaDelDia, useDoctores } from '@/lib/query/use-agenda';
import { usePadron, useRecepcionistas } from '@/lib/query/use-padron';
import { useReprogramacionesPendientes } from '@/lib/query/use-reprogramaciones';
import { useUsuarios } from '@/lib/query/use-usuarios';

/**
 * Panel de administracion (SUPERADMIN).
 *
 * Desde el 2026-10-03 gobierna las CUENTAS ademas de supervisar los perfiles. El
 * backend publica `/usuarios` (alta, rol, estado y contrasena asignada) y la
 * tabla de `GestionDeCuentas` lo consume. Antes este panel solo podia declarar
 * el hueco, porque no habia modulo de identidad.
 *
 * LA DISTINCION QUE SIGUE HACIENDO FALTA ENTENDER: un *perfil* (paciente,
 * doctor, recepcionista) y una *cuenta* (`usuarios`) son cosas distintas. La
 * cuenta decide quien entra y con que rol; el perfil, que datos de negocio
 * cuelgan de ella. Se crean por separado y en ese orden: primero la cuenta.
 */

/*
  EL `Recuento` LOCAL QUE HABIA AQUI SE RETIRO EN LA FASE 5.

  Hacia exactamente lo que hace `TarjetaIndicador` —valor, esqueleto, error y
  nota— pero con su propia maquetacion y su propia altura de esqueleto. Con tres
  paneles de inicio pintando indicadores, dos implementaciones del mismo widget
  significan dos saltos de maquetacion distintos al cargar y dos sitios donde
  arreglar el siguiente detalle de accesibilidad. Ver `tarjeta-indicador.tsx`.
*/

export function PanelDeAdministracion() {
  /*
    Se reutilizan los mismos hooks que usan las pantallas de negocio, con sus
    mismas claves de cache. Abrir el panel despues del padron no vuelve a pedir
    nada, y un alta hecha en el padron deja este recuento actualizado sin que
    haya que coordinar invalidaciones entre pantallas.

    `total` viene del servidor y NO se cuenta sobre `items`: la respuesta esta
    paginada, asi que `items.length` daria el tamaño de la pagina —veinte— y no
    el del registro. Es un error facil de cometer y difícil de notar hasta que la
    clinica pasa de veinte pacientes.
  */
  const padron = usePadron('', 1);
  const doctores = useDoctores();
  const recepcionistas = useRecepcionistas(1);

  // El dia se fija al montar: ver el comentario equivalente en `PanelDeRecepcion`.
  const [hoy] = useState(() => new Date());

  /*
    ──────────────────────────────────────────────────────────────────────────
    EL SUMARIO DE ACTIVIDAD, Y POR QUE «CUENTAS ACTIVAS» NO ES «PERSONAS»
    ──────────────────────────────────────────────────────────────────────────

    Se filtra `activo: 'true'` sobre `/usuarios` y se lee el `total` que devuelve
    el servidor. Ese numero son las CUENTAS que pueden entrar al sistema, que no
    coincide con la suma de los perfiles de arriba y no deberia: un paciente
    puede existir en el padron sin cuenta —recepcion le abre la ficha en su
    primera visita— y una cuenta desactivada conserva su perfil. Son dos
    preguntas distintas, y mezclarlas daria un indicador que nadie puede cuadrar.

    `pagina: 1` CON `total` ES LO QUE HACE ESTO BARATO: se pide la primera pagina
    por el contador, no por las filas. La tabla de `GestionDeCuentas` pide su
    propia pagina con sus propios filtros y tiene su propia clave de cache, asi
    que este indicador no se la pisa.
  */
  const cuentasActivas = useUsuarios({
    texto: '',
    rol: '',
    activo: 'true',
    pagina: 1,
  });

  const agendaDeHoy = useAgendaDelDia(hoy);
  const reprogramaciones = useReprogramacionesPendientes(1);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">
          Administracion
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {formatearDiaLargo(hoy)}. Supervision de los registros de personas del
          sistema, actividad del dia y acceso a las operaciones reservadas a
          administracion.
        </p>
      </div>

      <section aria-label="Registros del sistema">
        <h2 className="text-sm font-medium text-foreground">
          Registros del sistema
        </h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TarjetaIndicador
            etiqueta="Pacientes"
            valor={padron.data?.total}
            cargando={padron.isPending}
            error={padron.isError ? mensajeParaUsuario(padron.error) : undefined}
            nota="Fichas del padron, con historial clinico y financiero asociado."
          />
          <TarjetaIndicador
            etiqueta="Odontologos"
            valor={doctores.data?.total}
            cargando={doctores.isPending}
            error={
              doctores.isError ? mensajeParaUsuario(doctores.error) : undefined
            }
            nota="Cada uno con su propio catalogo de tratamientos y su agenda."
          />
          <TarjetaIndicador
            etiqueta="Personal de recepcion"
            valor={recepcionistas.data?.total}
            cargando={recepcionistas.isPending}
            error={
              recepcionistas.isError
                ? mensajeParaUsuario(recepcionistas.error)
                : undefined
            }
            nota="Perfiles de mostrador. Su alta y revocacion son de administracion."
          />
          <TarjetaIndicador
            etiqueta="Cuentas activas"
            valor={cuentasActivas.data?.total}
            cargando={cuentasActivas.isPending}
            error={
              cuentasActivas.isError
                ? mensajeParaUsuario(cuentasActivas.error)
                : undefined
            }
            nota="Cuentas que pueden iniciar sesion. No es la suma de los perfiles: hay fichas sin cuenta."
          />
        </div>
      </section>

      {/*
        ────────────────────────────────────────────────────────────────────────
        ACTIVIDAD DEL DIA: DOS NUMEROS QUE ESTE PANEL NO TENIA
        ────────────────────────────────────────────────────────────────────────

        Administracion veia inventario —cuantas personas hay registradas— y nada
        de lo que esta pasando. Los dos indicadores de aqui son los que este rol
        puede consultar y que cambian cada dia: `GET /citas` esta abierto a
        SUPERADMIN, y `GET /reprogramaciones` tambien, junto con RECEPCIONISTA.

        SON LOS MISMOS HOOKS Y LAS MISMAS CLAVES que usa el panel de recepcion,
        asi que no cuestan una peticion extra si ya se visitaron esas pantallas.
      */}
      <section aria-label="Actividad del dia">
        <h2 className="text-sm font-medium text-foreground">Actividad de hoy</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <TarjetaIndicador
            etiqueta="Citas del dia"
            valor={agendaDeHoy.data?.total}
            cargando={agendaDeHoy.isPending}
            error={
              agendaDeHoy.isError
                ? mensajeParaUsuario(agendaDeHoy.error)
                : undefined
            }
            nota="Todas las agendas del consultorio, en cualquier estado."
            unidad="citas"
            href="/recepcion/agenda"
          />
          <TarjetaIndicador
            etiqueta="Solicitudes de cambio"
            valor={reprogramaciones.data?.total}
            cargando={reprogramaciones.isPending}
            error={
              reprogramaciones.isError
                ? mensajeParaUsuario(reprogramaciones.error)
                : undefined
            }
            nota="Tramites abiertos por pacientes. Administracion los resuelve igual que recepcion."
            unidad="pendientes"
            avisaSiHay
            href="/recepcion/reprogramaciones"
          />
        </div>
      </section>

      <GestionDeCuentas />

      <section aria-label="Operaciones de administracion">
        <h2 className="text-sm font-medium text-foreground">Operaciones</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TarjetaDeAcceso
            etiqueta="Personal de recepcion"
            href="/admin/recepcionistas"
            nota="Asignar y revocar perfiles de mostrador. Revocarlo no cierra el acceso de esa persona al sistema."
          />
          <TarjetaDeAcceso
            etiqueta="Padron de pacientes"
            href="/recepcion/pacientes"
            nota="Altas y correccion de datos personales. Administracion comparte este permiso con recepcion."
          />
          <TarjetaDeAcceso
            etiqueta="Solicitudes de cambio de fecha"
            href="/recepcion/reprogramaciones"
            nota="Aprobar o rechazar reprogramaciones. SUPERADMIN resuelve tramites aunque no pueda abrirlos."
          />
        </div>
      </section>

      {/*
        Los pendientes se enumeran con su causa concreta. Un «proximamente»
        generico haria pensar que falta pintar una pantalla, cuando lo que falta
        es la API debajo.
      */}
      <section aria-label="Operaciones sin interfaz">
        <Alert>
          <InfoIcon aria-hidden="true" />
          <AlertTitle>Lo que este panel todavia no puede hacer</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>
                <strong>Cambio de contrasena por el propio usuario.</strong> Hoy
                solo administracion puede asignar una contrasena; falta el flujo
                en que cada persona la cambia presentando la actual.
              </li>
              <li>
                <strong>Alta de odontologos.</strong> El endpoint existe y es de
                administracion, pero todavia no tiene formulario.
              </li>
              <li>
                <strong>Ajustes del ledger financiero.</strong> Es la unica
                operacion que puede compensar un asiento equivocado y esta
                reservada a este rol. Sin pantalla por ahora.
              </li>
            </ul>
          </AlertDescription>
        </Alert>
      </section>
    </div>
  );
}
