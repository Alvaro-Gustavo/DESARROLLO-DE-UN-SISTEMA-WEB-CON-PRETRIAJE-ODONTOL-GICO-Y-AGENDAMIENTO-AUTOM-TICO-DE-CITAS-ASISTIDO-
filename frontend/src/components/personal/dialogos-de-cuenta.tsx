'use client';

import { ClockIcon, Loader2Icon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  CLASE_SELECT,
  ETIQUETA_ROL,
} from '@/components/personal/selector-de-cuenta';
import {
  useCambiarEstadoUsuario,
  useCambiarRolUsuario,
  useCrearUsuario,
  useRestablecerPasswordUsuario,
} from '@/lib/query/use-usuarios';
import { errorDeEmail, errorDePassword } from '@/lib/validacion/cuenta';
import type { RolUsuario, UsuarioCuenta } from '@/types/api';

/**
 * Dialogos de la administracion de cuentas.
 *
 * Cada uno monta su propia mutacion y se cierra solo al confirmar el servidor:
 * ninguna escritura es optimista (ver `use-usuarios.ts`).
 */

const ROLES: readonly RolUsuario[] = [
  'SUPERADMIN',
  'RECEPCIONISTA',
  'ODONTOLOGO',
  'PACIENTE',
];

/**
 * Aviso del riesgo residual del TTL del JWT. Se repite en cada dialogo que lo
 * provoca porque es el momento en que el administrador decide: si creyera que
 * desactivar expulsa en el acto, actuaria con una seguridad que no tiene.
 */
export function AvisoDeDemora() {
  return (
    <Alert>
      <ClockIcon aria-hidden="true" />
      <AlertTitle>Puede tardar hasta 15 minutos en aplicarse del todo</AlertTitle>
      <AlertDescription>
        Las sesiones de esa persona se cierran de inmediato y ya no podra
        renovarlas, pero la pagina que tenga abierta conserva sus permisos
        anteriores hasta que caduque su acceso actual (15 minutos como maximo).
      </AlertDescription>
    </Alert>
  );
}

function BotonEnviar({
  enviando,
  variante = 'default',
  children,
}: {
  enviando: boolean;
  variante?: 'default' | 'destructive';
  children: ReactNode;
}) {
  return (
    <Button type="submit" variant={variante} disabled={enviando} aria-busy={enviando}>
      {enviando && <Loader2Icon aria-hidden="true" className="animate-spin" />}
      {children}
    </Button>
  );
}

function ErrorDeCampo({ mensaje }: { mensaje: string | undefined }) {
  return mensaje === undefined ? null : (
    <p role="alert" className="text-sm text-destructive">
      {mensaje}
    </p>
  );
}

/** Contrasena + confirmacion, compartido por el alta y la asignacion. */
function CamposDePassword({
  password,
  confirmacion,
  onPassword,
  onConfirmacion,
  validado,
}: {
  password: string;
  confirmacion: string;
  onPassword: (valor: string) => void;
  onConfirmacion: (valor: string) => void;
  validado: boolean;
}) {
  const idPassword = useId();
  const idConfirmacion = useId();
  const error = errorDePassword(password);
  const noCoincide = password !== confirmacion;

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={idPassword}>Contrasena</Label>
        <Input
          id={idPassword}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(evento) => onPassword(evento.target.value)}
          aria-invalid={validado && error !== undefined}
          aria-describedby={`${idPassword}-ayuda`}
        />
        <p id={`${idPassword}-ayuda`} className="text-xs text-muted-foreground">
          Minimo 12 caracteres. Comuniquela a la persona por un canal seguro: el
          sistema no la envia ni la vuelve a mostrar.
        </p>
        {validado && <ErrorDeCampo mensaje={error} />}
      </div>
      <div className="space-y-2">
        <Label htmlFor={idConfirmacion}>Repita la contrasena</Label>
        <Input
          id={idConfirmacion}
          type="password"
          autoComplete="new-password"
          value={confirmacion}
          onChange={(evento) => onConfirmacion(evento.target.value)}
          aria-invalid={validado && noCoincide}
        />
        {validado && noCoincide && (
          <ErrorDeCampo mensaje="Las dos contrasenas no coinciden." />
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------

export function DialogoAltaDeCuenta({
  abierto,
  onCambioApertura,
}: {
  abierto: boolean;
  onCambioApertura: (abierto: boolean) => void;
}) {
  const idEmail = useId();
  const idRol = useId();
  const [email, setEmail] = useState('');
  const [rol, setRol] = useState<RolUsuario>('PACIENTE');
  const [password, setPassword] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [validado, setValidado] = useState(false);
  const alta = useCrearUsuario();

  const errorEmail = errorDeEmail(email);

  function reiniciar() {
    setEmail('');
    setRol('PACIENTE');
    setPassword('');
    setConfirmacion('');
    setValidado(false);
  }

  function manejarEnvio() {
    setValidado(true);
    if (
      errorEmail !== undefined ||
      errorDePassword(password) !== undefined ||
      password !== confirmacion
    ) {
      return;
    }
    alta.mutate(
      { email: email.trim(), rol, password },
      {
        onSuccess: () => {
          reiniciar();
          onCambioApertura(false);
        },
      },
    );
  }

  return (
    <Dialog
      open={abierto}
      onOpenChange={(siguiente) => {
        if (!siguiente) {
          reiniciar();
        }
        onCambioApertura(siguiente);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nueva cuenta</DialogTitle>
          <DialogDescription>
            La cuenta da acceso al sistema. El perfil (ficha de paciente,
            odontologo o recepcion) se vincula despues desde su propia pantalla.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(evento) => {
            evento.preventDefault();
            manejarEnvio();
          }}
          className="space-y-5"
        >
          <div className="space-y-2">
            <Label htmlFor={idEmail}>Correo</Label>
            <Input
              id={idEmail}
              type="email"
              autoComplete="off"
              value={email}
              onChange={(evento) => setEmail(evento.target.value)}
              aria-invalid={validado && errorEmail !== undefined}
            />
            {validado && <ErrorDeCampo mensaje={errorEmail} />}
          </div>
          <div className="space-y-2">
            <Label htmlFor={idRol}>Rol</Label>
            <select
              id={idRol}
              value={rol}
              onChange={(evento) => setRol(evento.target.value as RolUsuario)}
              className={CLASE_SELECT}
            >
              {ROLES.map((opcion) => (
                <option key={opcion} value={opcion}>
                  {ETIQUETA_ROL[opcion]}
                </option>
              ))}
            </select>
          </div>
          <CamposDePassword
            password={password}
            confirmacion={confirmacion}
            onPassword={setPassword}
            onConfirmacion={setConfirmacion}
            validado={validado}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onCambioApertura(false)}>
              Cancelar
            </Button>
            <BotonEnviar enviando={alta.isPending}>Crear cuenta</BotonEnviar>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------

interface PropsSobreCuenta {
  /** Cuenta sobre la que se actua; `undefined` = dialogo cerrado. */
  readonly cuenta: UsuarioCuenta | undefined;
  readonly onCerrar: () => void;
}

/** Envoltorio comun: titulo, correo de la cuenta afectada y cierre. */
function DialogoSobreCuenta({
  cuenta,
  onCerrar,
  titulo,
  descripcion,
  onEnviar,
  children,
}: PropsSobreCuenta & {
  titulo: string;
  descripcion: string;
  onEnviar: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open={cuenta !== undefined}
      onOpenChange={(abierto) => {
        if (!abierto) {
          onCerrar();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descripcion}</DialogDescription>
        </DialogHeader>
        {cuenta !== undefined && (
          <form
            noValidate
            onSubmit={(evento) => {
              evento.preventDefault();
              onEnviar();
            }}
            className="space-y-5"
          >
            <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm break-all">
              {cuenta.email}
            </p>
            {children}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DialogoCambioDeRol({ cuenta, onCerrar }: PropsSobreCuenta) {
  const idRol = useId();
  const [rol, setRol] = useState<RolUsuario | ''>('');
  const cambio = useCambiarRolUsuario();
  const elegido = rol === '' ? cuenta?.rol : rol;

  function cerrar() {
    setRol('');
    onCerrar();
  }

  return (
    <DialogoSobreCuenta
      cuenta={cuenta}
      onCerrar={cerrar}
      titulo="Cambiar el rol"
      descripcion="El rol decide que puede ver y hacer esta persona en el sistema."
      onEnviar={() => {
        if (cuenta === undefined || elegido === undefined || elegido === cuenta.rol) {
          cerrar();
          return;
        }
        cambio.mutate({ id: cuenta.id, rol: elegido }, { onSuccess: cerrar });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor={idRol}>Rol nuevo</Label>
        <select
          id={idRol}
          value={elegido}
          onChange={(evento) => setRol(evento.target.value as RolUsuario)}
          className={CLASE_SELECT}
        >
          {ROLES.map((opcion) => (
            <option key={opcion} value={opcion}>
              {ETIQUETA_ROL[opcion]}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          Cambiar el rol no crea ni borra perfiles: una ficha de paciente o un
          perfil de recepcion siguen vinculados a la cuenta.
        </p>
      </div>
      <AvisoDeDemora />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={cerrar}>
          Cancelar
        </Button>
        <BotonEnviar enviando={cambio.isPending}>Cambiar rol</BotonEnviar>
      </DialogFooter>
    </DialogoSobreCuenta>
  );
}

export function DialogoCambioDeEstado({ cuenta, onCerrar }: PropsSobreCuenta) {
  const cambio = useCambiarEstadoUsuario();
  const desactivar = cuenta?.activo === true;

  return (
    <DialogoSobreCuenta
      cuenta={cuenta}
      onCerrar={onCerrar}
      titulo={desactivar ? 'Desactivar la cuenta' : 'Reactivar la cuenta'}
      descripcion={
        desactivar
          ? 'La persona no podra iniciar sesion por ninguna via. Nada se borra: su historial y lo que firmo se conservan.'
          : 'La persona podra volver a iniciar sesion con su contrasena actual.'
      }
      onEnviar={() => {
        if (cuenta !== undefined) {
          cambio.mutate({ id: cuenta.id, activo: !cuenta.activo }, { onSuccess: onCerrar });
        }
      }}
    >
      {desactivar && <AvisoDeDemora />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCerrar}>
          Cancelar
        </Button>
        <BotonEnviar
          enviando={cambio.isPending}
          variante={desactivar ? 'destructive' : 'default'}
        >
          {desactivar ? 'Desactivar' : 'Reactivar'}
        </BotonEnviar>
      </DialogFooter>
    </DialogoSobreCuenta>
  );
}

export function DialogoAsignarPassword({ cuenta, onCerrar }: PropsSobreCuenta) {
  const [password, setPassword] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [validado, setValidado] = useState(false);
  const asignacion = useRestablecerPasswordUsuario();

  function cerrar() {
    setPassword('');
    setConfirmacion('');
    setValidado(false);
    onCerrar();
  }

  return (
    <DialogoSobreCuenta
      cuenta={cuenta}
      onCerrar={cerrar}
      titulo="Asignar una contrasena nueva"
      descripcion="Sustituye la contrasena actual, levanta un bloqueo por intentos fallidos y cierra las sesiones abiertas de esta persona."
      onEnviar={() => {
        setValidado(true);
        if (
          cuenta === undefined ||
          errorDePassword(password) !== undefined ||
          password !== confirmacion
        ) {
          return;
        }
        asignacion.mutate({ id: cuenta.id, password }, { onSuccess: cerrar });
      }}
    >
      <CamposDePassword
        password={password}
        confirmacion={confirmacion}
        onPassword={setPassword}
        onConfirmacion={setConfirmacion}
        validado={validado}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={cerrar}>
          Cancelar
        </Button>
        <BotonEnviar enviando={asignacion.isPending}>Asignar contrasena</BotonEnviar>
      </DialogFooter>
    </DialogoSobreCuenta>
  );
}
