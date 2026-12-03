'use client';

import { Loader2Icon, UserRoundXIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { CajaCargando, CajaConError } from '@/components/caja/estados-caja';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { usePerfilActual } from '@/lib/query/use-clinico';
import {
  useCrearRecepcionista,
  useEliminarRecepcionista,
  useRecepcionistas,
} from '@/lib/query/use-padron';
import { SelectorDeCuenta } from '@/components/personal/selector-de-cuenta';
import { PATRON_UUID_V4 } from '@/lib/validacion/paciente';
import type { RecepcionistaRespuesta } from '@/types/api';

/**
 * Gestion del personal de recepcion.
 *
 * ESTA PANTALLA MUESTRA MENOS DE LO QUE PARECERIA RAZONABLE, y el motivo es del
 * contrato, no del diseno: `RecepcionistaRespuesta` tiene **tres campos y
 * ninguno es el nombre**. El backend lo declara a proposito —«el nombre de la
 * persona vive en su Usuario y no se duplica en el perfil»— y no publica ninguna
 * proyeccion que cruce ambas tablas. Asi que el directorio identifica a cada
 * persona por un UUID.
 *
 * Se decidio ensenar el limite en lugar de disimularlo con una columna vacia o
 * un nombre inventado. Es la misma postura que toma la agenda, que rotula las
 * columnas con especialidad y colegiatura porque tampoco puede saber el nombre
 * del odontologo.
 *
 * REVOCAR UN PERFIL NO CIERRA UN ACCESO. El backend deja `usuarios.rol` y
 * `usuarios.activo` intactos. Es la confusion mas peligrosa que puede producir
 * esta pantalla —creer que se ha dado de baja a alguien que sigue entrando— y
 * por eso se advierte en la confirmacion, no en una nota al pie.
 */

interface PropsConfirmacion {
  readonly recepcionista: RecepcionistaRespuesta | undefined;
  readonly onCancelar: () => void;
  readonly onConfirmar: (id: string) => void;
  readonly enviando: boolean;
}

function DialogoRevocar({
  recepcionista,
  onCancelar,
  onConfirmar,
  enviando,
}: PropsConfirmacion) {
  return (
    <Dialog
      open={recepcionista !== undefined}
      onOpenChange={(abierto) => {
        if (!abierto) {
          onCancelar();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Revocar el perfil de recepcion</DialogTitle>
          <DialogDescription>
            Es la unica operacion de borrado real del sistema: la fila desaparece
            y no se recupera.
          </DialogDescription>
        </DialogHeader>

        {recepcionista !== undefined && (
          <div className="space-y-4">
            <p className="rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs break-all">
              {recepcionista.usuarioId}
            </p>

            <Alert>
              <UserRoundXIcon aria-hidden="true" />
              <AlertTitle>Esto no cierra su acceso al sistema</AlertTitle>
              <AlertDescription>
                La cuenta de esa persona conserva su rol y sigue activa: podra
                iniciar sesion igual que antes. Para retirarle el acceso,
                desactive su cuenta en el panel de Administracion.
              </AlertDescription>
            </Alert>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancelar}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={enviando}
            aria-busy={enviando}
            onClick={() => {
              if (recepcionista !== undefined) {
                onConfirmar(recepcionista.id);
              }
            }}
          >
            {enviando && (
              <Loader2Icon aria-hidden="true" className="animate-spin" />
            )}
            Revocar el perfil
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PanelDeRecepcionistas() {
  const idUsuario = useId();

  const [pagina, setPagina] = useState(1);
  const [usuarioId, setUsuarioId] = useState('');
  const [validado, setValidado] = useState(false);
  const [aRevocar, setARevocar] = useState<RecepcionistaRespuesta | undefined>(
    undefined,
  );

  const directorio = useRecepcionistas(pagina);
  const alta = useCrearRecepcionista();
  const revocacion = useEliminarRecepcionista();

  const perfil = usePerfilActual();
  /*
    Alta y revocacion son de SUPERADMIN. Una recepcionista PUEDE listar el
    directorio —lo dice `@Roles(SUPERADMIN, RECEPCIONISTA)` en el backend— pero
    no administrarlo, asi que ve la tabla sin los controles de escritura.
  */
  const esAdministrador = perfil.data?.rol === 'SUPERADMIN';

  const recepcionistas = directorio.data?.items ?? [];
  const totalPaginas = directorio.data?.totalPaginas ?? 1;

  const identificador = usuarioId.trim();
  const identificadorValido = PATRON_UUID_V4.test(identificador);

  function manejarAlta() {
    setValidado(true);
    if (!identificadorValido) {
      return;
    }
    alta.mutate(
      { usuarioId: identificador },
      {
        onSuccess: () => {
          setUsuarioId('');
          setValidado(false);
        },
      },
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">
          Personal de recepcion
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Perfiles del equipo de mostrador. El alta y la revocacion son
          competencia de administracion.
        </p>
      </div>

      <Alert>
        <AlertTitle>El directorio no incluye nombres</AlertTitle>
        <AlertDescription>
          El perfil de recepcionista guarda solo su vinculo con una cuenta: el
          nombre de la persona vive en la tabla de usuarios y el backend no
          publica ninguna consulta que cruce ambas. Cada fila se identifica por
          el identificador de su cuenta.
        </AlertDescription>
      </Alert>

      {esAdministrador && (
        <section
          aria-label="Alta de un perfil de recepcion"
          className="rounded-xl border border-border p-5"
        >
          <h2 className="text-sm font-medium text-foreground">
            Asignar un perfil de recepcion
          </h2>

          <form
            noValidate
            onSubmit={(evento) => {
              evento.preventDefault();
              manejarAlta();
            }}
            className="mt-3 space-y-3"
          >
            <div className="space-y-2">
              <Label htmlFor={idUsuario}>Cuenta de la persona</Label>
              {/*
                Esta seccion solo la ve un SUPERADMIN, que es quien puede listar
                cuentas: el selector sustituye a pegar el UUID a mano.
              */}
              <SelectorDeCuenta
                id={idUsuario}
                rol="RECEPCIONISTA"
                valor={usuarioId}
                onCambio={setUsuarioId}
                invalido={validado && !identificadorValido}
                idAyuda={`${idUsuario}-ayuda`}
              />
              {validado && !identificadorValido && (
                <p role="alert" className="text-sm text-destructive">
                  Seleccione la cuenta a la que se asigna el perfil.
                </p>
              )}
            </div>

            <Button type="submit" disabled={alta.isPending} aria-busy={alta.isPending}>
              {alta.isPending && (
                <Loader2Icon aria-hidden="true" className="animate-spin" />
              )}
              Asignar perfil
            </Button>
          </form>
        </section>
      )}

      {directorio.isPending ? (
        <CajaCargando filas={3} />
      ) : directorio.isError ? (
        <CajaConError
          titulo="No se pudo cargar el directorio"
          mensaje={mensajeParaUsuario(directorio.error)}
          onReintentar={() => void directorio.refetch()}
        />
      ) : recepcionistas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
          No hay ningun perfil de recepcion registrado.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">
                Perfiles del personal de recepcion, identificados por su cuenta.
              </caption>
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left">
                  <th scope="col" className="px-4 py-3 font-medium text-foreground">
                    Cuenta asociada
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium text-foreground">
                    Alta del perfil
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right font-medium text-foreground"
                  >
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {recepcionistas.map((recepcionista) => (
                  <tr
                    key={recepcionista.id}
                    className="border-b border-border last:border-b-0"
                  >
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-mono text-xs font-normal break-all text-foreground"
                    >
                      {recepcionista.usuarioId}
                    </th>
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                      {new Date(recepcionista.creadoEn).toLocaleDateString(
                        'es-BO',
                        { day: '2-digit', month: '2-digit', year: 'numeric' },
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {esAdministrador && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setARevocar(recepcionista)}
                        >
                          Revocar
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPaginas > 1 && (
            <nav
              aria-label="Paginacion del directorio"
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

      <DialogoRevocar
        recepcionista={aRevocar}
        onCancelar={() => setARevocar(undefined)}
        onConfirmar={(id) =>
          revocacion.mutate(id, {
            onSuccess: () => setARevocar(undefined),
          })
        }
        enviando={revocacion.isPending}
      />
    </div>
  );
}
