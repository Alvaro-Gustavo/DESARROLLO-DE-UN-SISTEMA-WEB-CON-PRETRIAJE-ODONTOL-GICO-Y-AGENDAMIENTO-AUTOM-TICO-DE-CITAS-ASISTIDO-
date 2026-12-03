'use client';

import { useCuentasSinPerfil } from '@/lib/query/use-usuarios';
import type { RolUsuario } from '@/types/api';

/** Mismo estilo que los <select> nativos del resto de formularios. */
export const CLASE_SELECT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none';

/** Nombre legible de cada rol, compartido por la tabla y los formularios. */
export const ETIQUETA_ROL: Readonly<Record<RolUsuario, string>> = {
  SUPERADMIN: 'Administracion',
  RECEPCIONISTA: 'Recepcion',
  ODONTOLOGO: 'Odontologo',
  PACIENTE: 'Paciente',
};

interface Props {
  readonly id: string;
  /** Rol de las cuentas a ofrecer: la ficha de paciente cuelga de una cuenta PACIENTE. */
  readonly rol: RolUsuario;
  readonly valor: string;
  readonly onCambio: (usuarioId: string) => void;
  readonly invalido: boolean;
  readonly idAyuda: string;
}

/**
 * Selector de la cuenta a la que se vincula un perfil nuevo (paciente o
 * recepcionista). Sustituye a pegar el UUID a mano.
 *
 * Ofrece solo cuentas ACTIVAS, del rol adecuado y SIN PERFIL: una cuenta que ya
 * tiene ficha daria 409 al enviar, y ofrecerla seria un control que siempre
 * falla. Solo lo usa un SUPERADMIN, porque listar cuentas es suyo; quien
 * no lo es sigue con el campo manual (ver el formulario que lo monta).
 *
 * <select> nativo, como en el agendamiento: navegacion por teclado, busqueda por
 * letra inicial y anuncio correcto en lectores de pantalla sin JavaScript propio.
 */
export function SelectorDeCuenta({
  id,
  rol,
  valor,
  onCambio,
  invalido,
  idAyuda,
}: Props) {
  const cuentas = useCuentasSinPerfil(rol, true);
  const items = cuentas.data?.items ?? [];
  const hayMas = (cuentas.data?.total ?? 0) > items.length;

  return (
    <>
      <select
        id={id}
        value={valor}
        onChange={(evento) => onCambio(evento.target.value)}
        aria-invalid={invalido}
        aria-describedby={idAyuda}
        aria-busy={cuentas.isPending}
        disabled={cuentas.isPending || cuentas.isError}
        className={CLASE_SELECT}
      >
        <option value="">
          {cuentas.isPending
            ? 'Cargando cuentas…'
            : items.length === 0
              ? 'No hay cuentas disponibles'
              : 'Seleccione una cuenta…'}
        </option>
        {items.map((cuenta) => (
          <option key={cuenta.id} value={cuenta.id}>
            {cuenta.email}
          </option>
        ))}
      </select>
      <p id={idAyuda} className="text-xs text-muted-foreground">
        {cuentas.isError
          ? 'No se pudieron cargar las cuentas. Cierre y vuelva a abrir el formulario.'
          : items.length === 0 && !cuentas.isPending
            ? `No hay cuentas activas de ${ETIQUETA_ROL[rol].toLowerCase()} sin perfil. Creela primero en Administracion.`
            : `Cuentas activas de ${ETIQUETA_ROL[rol].toLowerCase()} que aun no tienen perfil.${hayMas ? ' Se muestran las primeras 100, por orden de correo.' : ''}`}
      </p>
    </>
  );
}
