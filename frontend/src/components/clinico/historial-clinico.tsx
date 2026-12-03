'use client';

import { FilePlusIcon, HistoryIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { DetalleDePieza } from './detalle-pieza';
import { DialogoAnotarPieza } from './dialogo-anotar-pieza';
import { DialogoNuevaFicha } from './dialogo-nueva-ficha';
import { ListaFichas } from './lista-fichas';
import { OdontogramaFdi } from './odontograma-fdi';
import {
  ClinicoCargando,
  ClinicoConError,
  HistorialVacio,
  OdontogramaVacio,
  SinAccesoClinico,
  SinPacienteElegido,
} from './estados-clinico';
import { useQuery } from '@tanstack/react-query';

import { BuscadorDePaciente } from '@/components/agenda/buscador-de-paciente';
import { Button, buttonVariants } from '@/components/ui/button';
import { listarCitas } from '@/lib/api/recepcion';
import { mensajeParaUsuario } from '@/lib/http/errores';
import {
  esAuditor as esRolAuditor,
  puedeFirmarActoClinico,
  tieneAccesoClinico,
  useAnotarPieza,
  useHistorialClinico,
  useOdontograma,
  usePerfilActual,
  useRegistrarFicha,
  type AnotacionDePieza,
} from '@/lib/query/use-clinico';
import type { PacienteRespuesta, RegistrarFichaClinica } from '@/types/api';

/**
 * Historial clinico y odontograma de un paciente.
 *
 * DOS ALCANCES DISTINTOS EN LA MISMA PANTALLA, y es lo primero que hay que
 * entender para no leerla mal:
 *
 *   - El HISTORIAL esta acotado por autor. Un odontologo ve solo los actos que
 *     el firmo; el backend lo decide desde el token y no admite pedir los de
 *     otro. Diagnostico y notas son texto libre cifrado, y ahi se aplica el
 *     COMMENT de la tabla al pie de la letra.
 *   - El ODONTOGRAMA cruza doctores. Una pieza extraida por un colega debe
 *     verse, porque si no el mapa tendria huecos falsos: eso es riesgo clinico,
 *     no privacidad. Lo unico que se oculta ahi es la `observacion` ajena.
 *
 * La consecuencia practica es que el historial puede aparecer vacio mientras el
 * odontograma muestra piezas anotadas. No es una incoherencia: son dos
 * preguntas distintas, y la pantalla lo explica en vez de dejarlo suponer.
 */
export function HistorialClinico() {
  const perfil = usePerfilActual();
  const rol = perfil.data?.rol;

  const [paciente, setPaciente] = useState<PacienteRespuesta | undefined>(undefined);
  const [pagina, setPagina] = useState(1);
  const [piezaSeleccionada, setPiezaSeleccionada] = useState<number | undefined>(
    undefined,
  );
  const [dialogoFicha, setDialogoFicha] = useState(false);
  const [dialogoPieza, setDialogoPieza] = useState(false);
  const [aperturas, setAperturas] = useState(0);

  const historial = useHistorialClinico(paciente?.id, pagina);
  const odontograma = useOdontograma(paciente?.id);

  /**
   * Citas del paciente, para poder vincular el acto a la visita que lo origino.
   *
   * `retry: false` y el fallo se ignora en silencio A PROPOSITO: el vinculo es
   * opcional en el DTO, asi que si esta consulta falla —por ejemplo con un
   * paciente cuyo identificador no es UUID v4— el formulario sigue siendo
   * perfectamente utilizable sin desplegable. Bloquear el registro de un acto
   * clinico por no poder ofrecer un campo opcional seria desproporcionado.
   */
  const citasDelPaciente = useQuery({
    queryKey: ['citas', 'paciente', paciente?.id ?? 'sin-paciente'],
    queryFn: ({ signal }) =>
      listarCitas({ pacienteId: paciente!.id }, signal),
    enabled: paciente !== undefined,
    staleTime: 60_000,
    retry: false,
  });
  const registrar = useRegistrarFicha(paciente?.id);
  const anotar = useAnotarPieza(paciente?.id);

  const puedeFirmar = puedeFirmarActoClinico(rol);
  const auditor = esRolAuditor(rol);

  if (perfil.isPending) {
    return <ClinicoCargando filas={2} />;
  }

  // El rol decide que se PINTA; quien autoriza es el backend. Sin esta
  // comprobacion la pantalla se renderizaria y se llenaria de 404, que es peor
  // que decir claramente que este rol no accede al historial.
  if (!tieneAccesoClinico(rol)) {
    return <SinAccesoClinico />;
  }

  function abrirFicha() {
    setAperturas((veces) => veces + 1);
    setDialogoFicha(true);
  }

  function abrirAnotacion() {
    setAperturas((veces) => veces + 1);
    setDialogoPieza(true);
  }

  function manejarRegistro(cuerpo: RegistrarFichaClinica) {
    // Sin optimismo: un acto clinico que aparece y luego se desvanece deja al
    // profesional creyendo que documento algo que no consta.
    registrar.mutate(cuerpo, {
      onSuccess: () => {
        setDialogoFicha(false);
        setPagina(1);
      },
    });
  }

  function manejarAnotacion(anotacion: AnotacionDePieza) {
    anotar.mutate(anotacion, {
      onSuccess: () => setDialogoPieza(false),
    });
  }

  const piezaVigente = odontograma.data?.piezas.find(
    (pieza) => pieza.numeroPieza === piezaSeleccionada,
  );
  const fichasPropias = historial.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">
            Historial clinico y odontograma
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {auditor
              ? 'Modo auditoria: puede leer los actos de todos los profesionales, y no puede firmar ninguno.'
              : 'Ve los actos clinicos que usted firmo. El odontograma, en cambio, consolida las anotaciones de todos los odontologos.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {paciente !== undefined && (
            /*
              La linea de tiempo es otra RUTA y no una pestana: tiene su propia
              impresion, y una URL por paciente se puede abrir en otra ventana
              mientras se sigue documentando aqui.
            */
            <Link
              href={`/odontologo/historial/${paciente.id}`}
              className={buttonVariants({ variant: 'outline' })}
            >
              <HistoryIcon aria-hidden="true" />
              Linea de tiempo e impresion
            </Link>
          )}
          {puedeFirmar && paciente !== undefined && (
            <Button type="button" onClick={abrirFicha}>
              <FilePlusIcon aria-hidden="true" />
              Registrar acto clinico
            </Button>
          )}
        </div>
      </div>

      <section aria-label="Seleccion de paciente" className="max-w-xl">
        <h2 className="mb-2 text-sm font-medium text-foreground">Paciente</h2>
        <BuscadorDePaciente
          seleccionado={paciente}
          onSeleccionar={(elegido) => {
            setPaciente(elegido);
            setPagina(1);
            setPiezaSeleccionada(undefined);
          }}
        />
      </section>

      {paciente === undefined ? (
        <SinPacienteElegido />
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <section aria-label="Odontograma consolidado" className="space-y-4">
            <h2 className="text-sm font-medium text-foreground">
              Odontograma (notacion FDI)
            </h2>

            {odontograma.isPending ? (
              <ClinicoCargando filas={2} />
            ) : odontograma.isError ? (
              <ClinicoConError
                titulo="No se pudo cargar el odontograma"
                mensaje={mensajeParaUsuario(odontograma.error)}
                onReintentar={() => void odontograma.refetch()}
              />
            ) : (
              <>
                <OdontogramaFdi
                  odontograma={odontograma.data}
                  seleccionada={piezaSeleccionada}
                  onSeleccionar={setPiezaSeleccionada}
                />

                {odontograma.data?.piezasRegistradas === 0 && <OdontogramaVacio />}

                {piezaSeleccionada !== undefined && (
                  <DetalleDePieza
                    numeroPieza={piezaSeleccionada}
                    pieza={piezaVigente}
                    puedeAnotar={puedeFirmar}
                    onAnotar={abrirAnotacion}
                  />
                )}
              </>
            )}
          </section>

          <section aria-label="Historial de actos clinicos" className="space-y-4">
            <h2 className="text-sm font-medium text-foreground">
              Actos clinicos registrados
            </h2>

            {historial.isPending ? (
              <ClinicoCargando />
            ) : historial.isError ? (
              <ClinicoConError
                titulo="No se pudo cargar el historial"
                mensaje={mensajeParaUsuario(historial.error)}
                onReintentar={() => void historial.refetch()}
              />
            ) : fichasPropias.length === 0 ? (
              <HistorialVacio esAuditor={auditor} onRegistrar={abrirFicha} />
            ) : (
              <ListaFichas
                pagina={historial.data}
                numeroDePagina={pagina}
                onCambiarPagina={setPagina}
                cargandoPagina={historial.isFetching}
              />
            )}
          </section>
        </div>
      )}

      {paciente !== undefined && puedeFirmar && (
        <>
          <DialogoNuevaFicha
            key={`ficha-${aperturas}`}
            abierto={dialogoFicha}
            onCambioApertura={setDialogoFicha}
            paciente={paciente}
            citas={citasDelPaciente.data?.items ?? []}
            onRegistrar={manejarRegistro}
            enviando={registrar.isPending}
          />

          {piezaSeleccionada !== undefined && (
            <DialogoAnotarPieza
              key={`pieza-${aperturas}`}
              abierto={dialogoPieza}
              onCambioApertura={setDialogoPieza}
              numeroPieza={piezaSeleccionada}
              estadoVigente={piezaVigente?.estado}
              fichasPropias={fichasPropias}
              onAnotar={manejarAnotacion}
              enviando={anotar.isPending}
            />
          )}
        </>
      )}
    </div>
  );
}
