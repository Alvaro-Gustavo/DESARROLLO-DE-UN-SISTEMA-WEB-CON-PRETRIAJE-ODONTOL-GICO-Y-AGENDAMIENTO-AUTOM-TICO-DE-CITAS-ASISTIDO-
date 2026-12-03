'use client';

import {
  CalendarClockIcon,
  CalendarDaysIcon,
  ConciergeBellIcon,
  GaugeIcon,
  GlobeIcon,
  LayoutGridIcon,
  MessageCircleQuestionIcon,
  QrCodeIcon,
  ReceiptIcon,
  UsersIcon,
  WalletIcon,
} from 'lucide-react';
import { useState } from 'react';

import { CobrosPendientes } from '@/components/panel/cobros-pendientes';
import { DialogoQrDeCobro } from '@/components/panel/dialogo-qr-de-cobro';
import {
  CabeceraDePanel,
  CifraDeCabecera,
  TarjetaDeAcceso,
  TarjetaIndicador,
  TituloDeSeccion,
} from '@/components/panel/tarjeta-indicador';
import { formatearDiaLargo } from '@/lib/fecha';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { useAgendaDelDia, useCitasPorEstado } from '@/lib/query/use-agenda';
import { useReprogramacionesPendientes } from '@/lib/query/use-reprogramaciones';

/**
 * Panel de inicio de recepcion (RECEPCIONISTA).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SUSTITUYE UN MENU DE SEIS ENLACES, Y EL CAMBIO NO ES DECORATIVO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El panel anterior era una cuadricula de enlaces con su descripcion: correcto
 * para orientarse el primer dia e inutil a partir del segundo, porque no decia
 * nada sobre el estado del consultorio. Quien abre esto por la mañana necesita
 * saber tres cosas antes de decidir que hacer: cuantas citas hay hoy, cuantas
 * reservas estan sin cobrar, y cuantos pacientes esperan respuesta a un cambio
 * de fecha. Las tres son numeros que el backend ya publica.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * TRES INDICADORES, Y SOLO DOS AVISAN EN COLOR
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Las citas del dia son informativas: veinte citas no es un problema, es una
 * jornada. Las reservas sin cobrar y las solicitudes pendientes SI avisan,
 * porque las dos tienen un plazo corriendo detras:
 *
 *   RESERVADAS       RN-05 las expira. Una reserva que vence es una franja
 *                    liberada y un paciente que creia tener cita.
 *   REPROGRAMACIONES RN-12 exige 24 h de anticipacion. Un tramite que envejece
 *                    llega a ser irresoluble aunque nadie haga nada mal.
 *
 * Si todo avisara, el color dejaria de informar. Es la razon por la que
 * `avisaSiHay` es una opcion y no el comportamiento por omision.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SE REUTILIZAN LAS CLAVES DE CACHE DE LAS PANTALLAS DE NEGOCIO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `useAgendaDelDia` es el mismo hook —y la misma clave— que usa la multi-agenda.
 * Abrir el panel despues de la agenda no vuelve a pedir nada, y un cobro hecho
 * en la agenda deja este recuento actualizado sin coordinar invalidaciones entre
 * pantallas. Es el criterio que `PanelDeAdministracion` ya seguia.
 *
 * `useCitasPorEstado` SI es una clave nueva, porque es otra pregunta: un estado
 * de todos los dias, no un dia de todos los estados.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * REDISENO INMERSIVO (2026-10-09)
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Cabecera con el degradado de la marca —el del portal del paciente— y las dos
 * cifras que piden accion, tarjetas con icono y sombra suave. La informacion es
 * la misma; lo que cambia es que el panel deja de parecer una hoja en blanco.
 */
export function PanelDeRecepcion() {
  /*
    EL DIA SE FIJA AL MONTAR y no se recalcula en cada render.

    `new Date()` en el cuerpo del componente daria un objeto nuevo cada vez, y
    `useAgendaDelDia` lo convierte en clave de cache: una clave que cambia en cada
    render es una peticion en cada render. El estado inicial perezoso lo resuelve
    sin un `useEffect`, igual que `ReservarCita` con sus fechas.

    La consecuencia es que una pestaña abierta durante toda la noche seguiria
    mostrando la agenda de ayer. Se acepta: el panel es un punto de partida, no un
    tablero de vigilancia, y la fecha va escrita en pantalla para que no haya duda
    de que dia se esta mirando.
  */
  const [hoy] = useState(() => new Date());

  const agenda = useAgendaDelDia(hoy);
  const reservas = useCitasPorEstado('RESERVADA');
  const reprogramaciones = useReprogramacionesPendientes(1);
  const [cobrosAbiertos, setCobrosAbiertos] = useState(false);
  const [qrAbierto, setQrAbierto] = useState(false);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <CabeceraDePanel
        icono={ConciergeBellIcon}
        antetitulo={formatearDiaLargo(hoy)}
        titulo="Recepcion"
        descripcion="Agenda de todos los odontologos, padron y caja en un solo lugar. Las fichas clinicas no se muestran aqui: esa exclusion la impone el backend."
      >
        <div className="flex gap-3">
          <CifraDeCabecera valor={agenda.data?.total} etiqueta="citas hoy" />
          <CifraDeCabecera valor={reservas.data?.total} etiqueta="por cobrar" />
        </div>
      </CabeceraDePanel>

      <section aria-label="Estado del consultorio" className="space-y-3">
        <TituloDeSeccion icono={GaugeIcon}>
          Estado del consultorio
        </TituloDeSeccion>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TarjetaIndicador
            icono={CalendarDaysIcon}
            tono="cielo"
            etiqueta="Citas de hoy"
            valor={agenda.data?.total}
            cargando={agenda.isPending}
            error={
              agenda.isError ? mensajeParaUsuario(agenda.error) : undefined
            }
            nota="Todas las agendas del dia, en una sola vista."
            unidad="citas"
            href="/recepcion/agenda"
          />

          <TarjetaIndicador
            icono={ReceiptIcon}
            tono="ambar"
            etiqueta="Pendientes de cobro"
            valor={reservas.data?.total}
            cargando={reservas.isPending}
            error={
              reservas.isError ? mensajeParaUsuario(reservas.error) : undefined
            }
            /*
              SE DICE QUE EXPIRAN, no solo que estan reservadas. El estado
              RESERVADA es jerga del enum; lo accionable es que el reloj de RN-05
              corre y que la franja se libera si nadie verifica el adelanto.
            */
            nota="Reservas cuyo adelanto del 30% no se ha verificado. Expiran solas si nadie las confirma."
            unidad="reservas"
            avisaSiHay
            href="/recepcion/agenda"
            accion={
              (reservas.data?.total ?? 0) > 0
                ? {
                    texto: 'Revisar y confirmar',
                    onClick: () => setCobrosAbiertos(true),
                  }
                : undefined
            }
          />

          <TarjetaIndicador
            icono={CalendarClockIcon}
            tono="violeta"
            etiqueta="Solicitudes de cambio"
            valor={reprogramaciones.data?.total}
            cargando={reprogramaciones.isPending}
            error={
              reprogramaciones.isError
                ? mensajeParaUsuario(reprogramaciones.error)
                : undefined
            }
            nota="Pacientes esperando una fecha nueva. Se atienden por antiguedad."
            unidad="pendientes"
            avisaSiHay
            href="/recepcion/reprogramaciones"
          />
        </div>
      </section>

      <CobrosPendientes
        abierto={cobrosAbiertos}
        onCambioApertura={setCobrosAbiertos}
      />

      <section aria-label="Operaciones de mostrador" className="space-y-3">
        <TituloDeSeccion icono={LayoutGridIcon}>Operaciones</TituloDeSeccion>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TarjetaDeAcceso
            icono={CalendarDaysIcon}
            tono="cielo"
            etiqueta="Agenda del consultorio"
            href="/recepcion/agenda"
            nota="Alta de citas, cambios de estado y confirmacion del adelanto por QR."
          />
          <TarjetaDeAcceso
            icono={WalletIcon}
            tono="esmeralda"
            etiqueta="Caja"
            href="/recepcion/caja"
            nota="Presupuestos, estado de cuenta del paciente y movimientos del ledger."
          />
          <TarjetaDeAcceso
            icono={UsersIcon}
            tono="turquesa"
            etiqueta="Padron de pacientes"
            href="/recepcion/pacientes"
            nota="Altas y correccion de datos personales, con busqueda en el servidor."
          />
          {/*
            EL «ACCESO AL CATALOGO» DE RECEPCION ES ESTA PANTALLA, Y CONVIENE
            EXPLICAR POR QUE NO ES `/odontologo/tratamientos`.

            El catalogo lo administra cada odontologo: su pantalla permite
            publicar, editar y retirar, y recepcion no tiene ese permiso. Lo que
            recepcion necesita del catalogo es CONSULTARLO —precio y duracion de
            un tratamiento mientras habla con alguien por telefono— y para eso
            esta la consulta asistida, cuyos precios salen del catalogo real.

            Enlazar a la pantalla del odontologo habria dado una pagina que carga
            y despues falla al intentar escribir.
          */}
          <TarjetaDeAcceso
            icono={MessageCircleQuestionIcon}
            tono="violeta"
            etiqueta="Consulta de tratamientos"
            href="/recepcion/faq"
            nota="Precios y duraciones del catalogo de un odontologo, preguntando en lenguaje natural."
          />
          <TarjetaDeAcceso
            icono={GlobeIcon}
            tono="ambar"
            etiqueta="Contenido del portal"
            href="/recepcion/portal"
            nota="Los servicios que ven los visitantes en la pagina de inicio."
          />
          <TarjetaDeAcceso
            icono={QrCodeIcon}
            tono="esmeralda"
            etiqueta="Codigo QR de pagos"
            onClick={() => setQrAbierto(true)}
            nota="La imagen del QR del banco con la que los pacientes pagan el adelanto."
          />
        </div>
      </section>

      <DialogoQrDeCobro abierto={qrAbierto} onCambioApertura={setQrAbierto} />
    </div>
  );
}
