'use client';

import {
  CalendarDaysIcon,
  ClipboardListIcon,
  Clock3Icon,
  LayoutGridIcon,
  MicIcon,
  SparklesIcon,
  StethoscopeIcon,
  SunIcon,
  UserRoundPenIcon,
} from 'lucide-react';
import { useState } from 'react';

import {
  CabeceraDePanel,
  CifraDeCabecera,
  TarjetaDeAcceso,
  TarjetaIndicador,
  TituloDeSeccion,
} from '@/components/panel/tarjeta-indicador';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatearDiaLargo, formatearHora } from '@/lib/fecha';
import { formatearDuracion } from '@/lib/formato';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { useAgendaDelDia } from '@/lib/query/use-agenda';
import { useMiPerfilDoctor } from '@/lib/query/use-catalogo';
import { useMiJornada } from '@/lib/query/use-horarios';
import { ETIQUETA_DIA } from '@/lib/validacion/jornada';
import type { CitaRespuesta, DiaSemana } from '@/types/api';

/**
 * Panel de inicio del odontologo (ODONTOLOGO).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * «MI AGENDA DEL DIA» DEJA DE SER UN PENDIENTE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El panel anterior declaraba esa tarjeta como «Pendiente», y la declaracion era
 * honesta —no habia pantalla— pero innecesaria: `GET /citas` esta abierto al rol
 * ODONTOLOGO desde que existe. Lo que faltaba era pedirla. Ahora el panel la
 * muestra resumida, que es lo que de verdad hace falta al llegar por la mañana;
 * la vista del dia completa es `/odontologo/agenda`, con su columna y nada mas.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL SERVIDOR YA DEVUELVE SOLO LAS CITAS PROPIAS (2026-10-09)
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Hasta el 2026-10-09 `useAgendaDelDia` traia las citas de TODOS los
 * odontologos y este panel las filtraba por el perfil propio. Desde entonces
 * `GET /citas` impone el `doctorId` del token en la consulta: al odontologo no le
 * llegan citas ajenas. El `.filter` de abajo se conserva como guarda redundante
 * —no cuesta nada y no amplia nada— y por el caso «sin perfil», donde el
 * servidor ya responde vacio y el filtro lo hace explicito.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SIN PERFIL DE DOCTOR NO SE PUEDE FILTRAR, Y SE DICE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `GET /doctores/mi-perfil` responde **404 a quien no tiene perfil profesional**.
 * Una cuenta con rol ODONTOLOGO pero sin fila en `doctores` es un estado real
 * —la cuenta y el perfil se crean por separado, en ese orden— y en ese caso el
 * panel no puede saber que citas son suyas. Se declara en vez de mostrar las de
 * todos como si fueran propias, que seria el error silencioso.
 */

/** `Date.getDay()` -> el valor del enum `dia_semana` del backend. */
const DIA_DE_LA_SEMANA: readonly DiaSemana[] = [
  'DOMINGO',
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
  'SABADO',
];

/** Cuantas citas se enumeran antes de remitir a la agenda completa. */
const CITAS_EN_EL_RESUMEN = 5;

/**
 * Los estados que cuentan como «jornada por delante».
 *
 * NO SE CUENTAN LAS TERMINADAS NI LAS CAIDAS. Un dia con ocho citas de las que
 * seis ya se atendieron no son ocho citas por delante, y el numero que importa a
 * media tarde es el segundo. Las canceladas, expiradas y no asistidas tampoco:
 * ya no ocupan tiempo del profesional.
 */
const ESTADOS_POR_DELANTE: readonly CitaRespuesta['estado'][] = [
  'RESERVADA',
  'AGENDADA',
  'CONFIRMADA',
  'CHECKIN',
  'EN_ATENCION',
];

function ResumenDeCitas({
  citas,
  cargando,
  error,
  sinPerfil,
}: {
  readonly citas: readonly CitaRespuesta[];
  readonly cargando: boolean;
  readonly error: string | undefined;
  readonly sinPerfil: boolean;
}) {
  return (
    <Card size="sm" className="h-full shadow-sm transition hover:shadow-md">
      <CardHeader className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800"
        >
          <ClipboardListIcon className="size-5" />
        </span>
        <div className="space-y-1">
          <CardTitle>Proximas citas de hoy</CardTitle>
          <CardDescription>
            Las {CITAS_EN_EL_RESUMEN} primeras que quedan por atender.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        {cargando ? (
          <div role="status" aria-live="polite" className="space-y-2">
            <span className="sr-only">Cargando sus citas de hoy...</span>
            <Skeleton aria-hidden="true" className="h-5 w-full" />
            <Skeleton aria-hidden="true" className="h-5 w-4/5" />
            <Skeleton aria-hidden="true" className="h-5 w-3/5" />
          </div>
        ) : sinPerfil ? (
          <p className="text-sm text-muted-foreground">
            Su cuenta todavia no tiene perfil profesional asociado, asi que no se
            pueden identificar sus citas. Solicitelo a administracion.
          </p>
        ) : error !== undefined ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : citas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No le quedan citas por atender hoy.
          </p>
        ) : (
          <ul className="list-none space-y-2 p-0">
            {citas.slice(0, CITAS_EN_EL_RESUMEN).map((cita) => (
              <li
                key={cita.id}
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 text-sm last:border-b-0 last:pb-0"
              >
                <span className="font-medium tabular-nums text-foreground">
                  {formatearHora(cita.fechaHoraInicio)}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{formatearDuracion(cita.duracionMinutos)}</span>
                  {/*
                    EL NOMBRE DEL PACIENTE NO SALE AQUI, y no es pudor: la
                    respuesta de `GET /citas` trae `pacienteId`, no el nombre.
                    Resolverlo exigiria una peticion al padron por cada cita
                    distinta. Se muestra la hora, que es lo que ordena la jornada,
                    y el detalle esta en la agenda.
                  */}
                  <Badge variant="outline">
                    {cita.estado.toLowerCase().replaceAll('_', ' ')}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function PanelDelOdontologo() {
  // El dia se fija al montar: ver el comentario equivalente en `PanelDeRecepcion`.
  const [hoy] = useState(() => new Date());

  const miPerfil = useMiPerfilDoctor();
  const agenda = useAgendaDelDia(hoy);
  const jornada = useMiJornada();

  const miDoctorId = miPerfil.data?.id;

  /*
    SIN PERFIL NO SE FILTRA: se devuelve vacio. La alternativa —no filtrar— daria
    las citas de toda la clinica presentadas como «las suyas», que es peor que no
    mostrar nada.
  */
  const misCitasDeHoy =
    miDoctorId === undefined
      ? []
      : (agenda.data?.items ?? []).filter(
          (cita) => cita.doctorId === miDoctorId,
        );

  const porDelante = misCitasDeHoy
    .filter((cita) => ESTADOS_POR_DELANTE.includes(cita.estado))
    .slice()
    /*
      SE ORDENA AQUI y no se confia en el orden del servidor. `GET /citas` no
      documenta ninguno, y un resumen de «las proximas» con las filas en orden
      arbitrario diria algo falso. Se comparan instantes, no horas de pared.
    */
    .sort(
      (a, b) =>
        new Date(a.fechaHoraInicio).getTime() -
        new Date(b.fechaHoraInicio).getTime(),
    );

  const diaDeHoy = DIA_DE_LA_SEMANA[hoy.getDay()] as DiaSemana;
  const bandasDeHoy =
    jornada.data?.dias.find((dia) => dia.dia === diaDeHoy)?.bandas ?? [];

  const sinPerfil = miPerfil.isError || (miPerfil.isSuccess && miDoctorId === undefined);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <CabeceraDePanel
        icono={StethoscopeIcon}
        antetitulo={formatearDiaLargo(hoy)}
        titulo="Mi consulta"
        descripcion="Su agenda, su catalogo y las fichas que usted firmo. La separacion entre odontologos la impone el backend, no esta pantalla."
      >
        <CifraDeCabecera
          valor={sinPerfil || agenda.isPending ? undefined : porDelante.length}
          etiqueta="por atender hoy"
        />
      </CabeceraDePanel>

      <section aria-label="Mi jornada de hoy" className="space-y-3">
        <TituloDeSeccion icono={SunIcon}>Hoy</TituloDeSeccion>
        <div className="grid gap-4 lg:grid-cols-3">
          <TarjetaIndicador
            icono={CalendarDaysIcon}
            tono="cielo"
            etiqueta="Citas por atender"
            valor={sinPerfil ? undefined : porDelante.length}
            cargando={miPerfil.isPending || agenda.isPending}
            error={
              agenda.isError ? mensajeParaUsuario(agenda.error) : undefined
            }
            /*
              SE DICE QUE SON LAS QUE QUEDAN, no «las de hoy». A las cinco de la
              tarde un «8» que incluyera lo ya atendido seria un numero
              desmoralizador y falso.
            */
            nota="Sin contar las ya atendidas, canceladas ni las que no se presentaron."
            unidad="pendientes"
            href="/odontologo/agenda"
          />

          {/*
            JORNADA ACTIVA: se responde con los TRAMOS DE HOY, no con un «si/no».

            Un indicador que dijera «activa» sin mas no distingue atender de 8 a
            12 de atender de 8 a 20, y es la diferencia que organiza el dia. Si hoy
            no hay tramos, se dice que no se atiende — que tambien es informacion,
            y es la que explica una agenda vacia.
          */}
          <Card size="sm" className="h-full shadow-sm transition hover:shadow-md">
            <CardHeader className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-800"
              >
                <Clock3Icon className="size-5" />
              </span>
              <div className="space-y-1">
                <CardTitle>Jornada de hoy</CardTitle>
                <CardDescription>
                  {ETIQUETA_DIA[diaDeHoy]}, segun los tramos que tiene declarados.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {jornada.isPending ? (
                <div role="status" aria-live="polite">
                  <span className="sr-only">Cargando su jornada...</span>
                  <Skeleton aria-hidden="true" className="h-9 w-32" />
                </div>
              ) : jornada.isError ? (
                <p role="alert" className="text-sm text-destructive">
                  {mensajeParaUsuario(jornada.error)}
                </p>
              ) : bandasDeHoy.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Hoy no atiende. Declare sus tramos en «Mi jornada laboral» si
                  esto no es correcto.
                </p>
              ) : (
                <>
                  <ul className="flex flex-wrap gap-2 p-0">
                    {bandasDeHoy.map((banda) => (
                      <li key={`${banda.horaInicio}-${banda.horaFin}`}>
                        <Badge variant="secondary" className="tabular-nums">
                          {banda.horaInicio} – {banda.horaFin}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-muted-foreground">
                    {/*
                      `minutosSemanales` LO CALCULA EL BACKEND. No se recalcula
                      aqui aunque sea una suma trivial: dos implementaciones de la
                      misma cuenta acaban discrepando, y la que manda es la del
                      dominio.
                    */}
                    {formatearDuracion(jornada.data.minutosSemanales)} declarados
                    en la semana.
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          <ResumenDeCitas
            citas={porDelante}
            cargando={miPerfil.isPending || agenda.isPending}
            error={agenda.isError ? mensajeParaUsuario(agenda.error) : undefined}
            sinPerfil={sinPerfil}
          />
        </div>
      </section>

      <section aria-label="Mis pantallas" className="space-y-3">
        <TituloDeSeccion icono={LayoutGridIcon}>Mis pantallas</TituloDeSeccion>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TarjetaDeAcceso
            icono={CalendarDaysIcon}
            tono="cielo"
            etiqueta="Mi agenda"
            href="/odontologo/agenda"
            nota="Sus citas del dia, con su columna. Las de sus colegas no se le envian."
          />
          <TarjetaDeAcceso
            icono={Clock3Icon}
            tono="ambar"
            etiqueta="Mi jornada laboral"
            href="/odontologo/jornada"
            nota="Tramos de atencion, excepciones de calendario y los huecos que su configuracion oferta."
          />
          <TarjetaDeAcceso
            icono={SparklesIcon}
            tono="violeta"
            etiqueta="Catalogo de tratamientos"
            href="/odontologo/tratamientos"
            nota="Publique, edite y retire lo que ofrece. Es lo que recepcion selecciona al agendar."
          />
          <TarjetaDeAcceso
            icono={StethoscopeIcon}
            tono="esmeralda"
            etiqueta="Fichas clinicas y odontograma"
            href="/odontologo/fichas"
            nota="Historial por consulta con su odontograma, imprimible para el paciente. Lo que se registra es definitivo."
          />
          <TarjetaDeAcceso
            icono={UserRoundPenIcon}
            tono="turquesa"
            etiqueta="Mi perfil publico"
            href="/odontologo/perfil"
            nota="Su foto y su presentacion en «Nuestro equipo», con vista previa en vivo."
          />
          <TarjetaDeAcceso
            icono={MicIcon}
            tono="rosa"
            etiqueta="Documentacion asistida"
            href="/odontologo/documentacion"
            nota="Dicte la consulta y revise la propuesta por pieza. Nada se guarda sin su firma."
          />
        </div>
      </section>
    </div>
  );
}
