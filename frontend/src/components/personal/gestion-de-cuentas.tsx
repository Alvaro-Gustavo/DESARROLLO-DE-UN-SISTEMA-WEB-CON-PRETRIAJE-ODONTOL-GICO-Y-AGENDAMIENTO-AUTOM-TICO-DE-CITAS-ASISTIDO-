'use client';

import { UserPlusIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { CajaCargando, CajaConError } from '@/components/caja/estados-caja';
import {
  DialogoAltaDeCuenta,
  DialogoAsignarPassword,
  DialogoCambioDeEstado,
  DialogoCambioDeRol,
} from '@/components/personal/dialogos-de-cuenta';
import {
  CLASE_SELECT,
  ETIQUETA_ROL,
} from '@/components/personal/selector-de-cuenta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { usePerfilActual } from '@/lib/query/use-clinico';
import { useUsuarios, type FiltroDeTabla } from '@/lib/query/use-usuarios';
import type { RolUsuario, UsuarioCuenta } from '@/types/api';

type Accion = 'rol' | 'estado' | 'password';

/**
 * Gestion de cuentas del panel de administracion (SUPERADMIN).
 *
 * LA FILA DEL PROPIO ADMINISTRADOR NO TIENE ACCIONES. El backend las rechaza con
 * 403 (cambiar el propio rol, desactivarse o cambiarse la contrasena sin la
 * actual), y un boton que siempre falla es peor que uno ausente. En su lugar se
 * marca la fila como «Su cuenta».
 *
 * El filtro de texto se resuelve en el servidor (`?texto=`), como el padron: la
 * tabla esta paginada y filtrar en el navegador solo buscaria en la pagina
 * visible.
 */
export function GestionDeCuentas() {
  const idTexto = useId();
  const idRol = useId();
  const idEstado = useId();

  const [filtro, setFiltro] = useState<FiltroDeTabla>({
    texto: '',
    rol: '',
    activo: '',
    pagina: 1,
  });
  const [altaAbierta, setAltaAbierta] = useState(false);
  const [enCurso, setEnCurso] = useState<
    { accion: Accion; cuenta: UsuarioCuenta } | undefined
  >(undefined);

  const perfil = usePerfilActual();
  const cuentas = useUsuarios(filtro);
  const items = cuentas.data?.items ?? [];
  const totalPaginas = cuentas.data?.totalPaginas ?? 1;

  /** Cualquier cambio de filtro vuelve a la pagina 1: la actual puede no existir. */
  const filtrar = (cambio: Partial<FiltroDeTabla>) =>
    setFiltro((actual) => ({ ...actual, ...cambio, pagina: 1 }));

  const cuentaDe = (accion: Accion) =>
    enCurso?.accion === accion ? enCurso.cuenta : undefined;
  const cerrar = () => setEnCurso(undefined);

  return (
    <section aria-labelledby="titulo-cuentas" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="titulo-cuentas" className="text-lg font-semibold text-foreground">
            Cuentas de acceso
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Quien puede entrar al sistema y con que rol. Una cuenta se desactiva,
            nunca se borra: lo que firmo esa persona debe seguir atribuido.
          </p>
        </div>
        <Button type="button" onClick={() => setAltaAbierta(true)}>
          <UserPlusIcon aria-hidden="true" />
          Nueva cuenta
        </Button>
      </div>

      <form
        role="search"
        aria-label="Filtrar cuentas"
        onSubmit={(evento) => evento.preventDefault()}
        className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]"
      >
        <div className="space-y-1">
          <Label htmlFor={idTexto}>Correo</Label>
          <Input
            id={idTexto}
            type="search"
            value={filtro.texto}
            onChange={(evento) => filtrar({ texto: evento.target.value })}
            placeholder="Parte del correo"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={idRol}>Rol</Label>
          <select
            id={idRol}
            value={filtro.rol}
            onChange={(evento) =>
              filtrar({ rol: evento.target.value as RolUsuario | '' })
            }
            className={CLASE_SELECT}
          >
            <option value="">Todos</option>
            {(Object.keys(ETIQUETA_ROL) as RolUsuario[]).map((rol) => (
              <option key={rol} value={rol}>
                {ETIQUETA_ROL[rol]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={idEstado}>Estado</Label>
          <select
            id={idEstado}
            value={filtro.activo}
            onChange={(evento) =>
              filtrar({ activo: evento.target.value as FiltroDeTabla['activo'] })
            }
            className={CLASE_SELECT}
          >
            <option value="">Todas</option>
            <option value="true">Activas</option>
            <option value="false">Desactivadas</option>
          </select>
        </div>
      </form>

      {cuentas.isPending ? (
        <CajaCargando filas={4} />
      ) : cuentas.isError ? (
        <CajaConError
          titulo="No se pudieron cargar las cuentas"
          mensaje={mensajeParaUsuario(cuentas.error)}
          onReintentar={() => void cuentas.refetch()}
        />
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
          Ninguna cuenta coincide con el filtro.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">
                Cuentas de acceso con su rol y estado. Pagina {filtro.pagina} de{' '}
                {totalPaginas}.
              </caption>
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left">
                  <th scope="col" className="px-4 py-3 font-medium text-foreground">
                    Correo
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium text-foreground">
                    Rol
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium text-foreground">
                    Estado
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium text-foreground">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((cuenta) => {
                  const esPropia = cuenta.id === perfil.data?.id;
                  return (
                    <tr key={cuenta.id} className="border-b border-border last:border-b-0">
                      <th
                        scope="row"
                        className="px-4 py-3 text-left font-normal break-all text-foreground"
                      >
                        {cuenta.email}
                      </th>
                      <td className="px-4 py-3 text-foreground">
                        {ETIQUETA_ROL[cuenta.rol]}
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap gap-1">
                          {/*
                            El estado se dice con texto, no solo con color: un
                            lector de pantalla o una persona daltonica deben
                            poder distinguir activa de desactivada.
                          */}
                          <Badge variant={cuenta.activo ? 'secondary' : 'destructive'}>
                            {cuenta.activo ? 'Activa' : 'Desactivada'}
                          </Badge>
                          {cuenta.bloqueado && (
                            <Badge variant="outline">Bloqueada por intentos</Badge>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {esPropia ? (
                          <span className="text-xs text-muted-foreground">Su cuenta</span>
                        ) : (
                          <span className="inline-flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={`Cambiar el rol de ${cuenta.email}`}
                              onClick={() => setEnCurso({ accion: 'rol', cuenta })}
                            >
                              Rol
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={`${cuenta.activo ? 'Desactivar' : 'Reactivar'} la cuenta de ${cuenta.email}`}
                              onClick={() => setEnCurso({ accion: 'estado', cuenta })}
                            >
                              {cuenta.activo ? 'Desactivar' : 'Reactivar'}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={`Asignar una contrasena a ${cuenta.email}`}
                              onClick={() => setEnCurso({ accion: 'password', cuenta })}
                            >
                              Contrasena
                            </Button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPaginas > 1 && (
            <nav aria-label="Paginacion de cuentas" className="flex items-center justify-between gap-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={filtro.pagina <= 1}
                onClick={() =>
                  setFiltro((actual) => ({ ...actual, pagina: Math.max(1, actual.pagina - 1) }))
                }
              >
                Anterior
              </Button>
              <span aria-live="polite" className="text-sm text-muted-foreground">
                Pagina {filtro.pagina} de {totalPaginas}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={filtro.pagina >= totalPaginas}
                onClick={() =>
                  setFiltro((actual) => ({
                    ...actual,
                    pagina: Math.min(totalPaginas, actual.pagina + 1),
                  }))
                }
              >
                Siguiente
              </Button>
            </nav>
          )}
        </>
      )}

      <DialogoAltaDeCuenta abierto={altaAbierta} onCambioApertura={setAltaAbierta} />
      <DialogoCambioDeRol cuenta={cuentaDe('rol')} onCerrar={cerrar} />
      <DialogoCambioDeEstado cuenta={cuentaDe('estado')} onCerrar={cerrar} />
      <DialogoAsignarPassword cuenta={cuentaDe('password')} onCerrar={cerrar} />
    </section>
  );
}
