'use client';

import { Loader2Icon } from 'lucide-react';
import { useId, useState } from 'react';

import { SelectorDeCuenta } from '@/components/personal/selector-de-cuenta';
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
import { usePerfilActual } from '@/lib/query/use-clinico';
import {
  hayErrores,
  validarAltaDePaciente,
  validarDatosDelPaciente,
  type ErroresDelPaciente,
} from '@/lib/validacion/paciente';
import type {
  ActualizarPaciente,
  CrearPaciente,
  PacienteRespuesta,
} from '@/types/api';

/**
 * Alta y rectificacion de una ficha de paciente.
 *
 * UN SOLO COMPONENTE PARA LOS DOS CASOS, porque los campos son los mismos y
 * separarlos duplicaria la validacion —que es donde estan las reglas— para
 * ganar solo un titulo distinto. Lo que cambia se concentra en dos sitios: el
 * campo `usuarioId`, que solo existe al dar de alta, y la forma del cuerpo que
 * se envia.
 *
 * LA DIFERENCIA DEL CUERPO NO ES COSMETICA. El alta manda los cuatro campos; la
 * edicion manda **solo lo que cambio**, porque en el PATCH del backend un campo
 * ausente significa "no tocar" y `telefonoContacto: null` significa "borrarlo".
 * Mandar el objeto entero en cada edicion convertiria un campo que el usuario no
 * toco en un borrado silencioso.
 *
 * LA CUENTA SE ELIGE DE UNA LISTA SI QUIEN DA EL ALTA ES SUPERADMIN. Una ficha
 * se cuelga de una cuenta de `usuarios` que ya debe existir; desde el 2026-10-03
 * administracion las crea en su panel y `GET /usuarios?sinPerfil=true` ofrece
 * las cuentas PACIENTE todavia sin ficha.
 *
 * Una RECEPCIONISTA tambien puede dar de alta fichas, pero no listar cuentas
 * (`/usuarios` es solo SUPERADMIN, y ampliarlo daria a recepcion el directorio
 * de correos de todo el personal). Para ese rol se conserva el campo manual,
 * con el identificador que le facilite administracion.
 */

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  /** Ausente = alta. Presente = rectificacion de esa ficha. */
  readonly paciente?: PacienteRespuesta;
  readonly onCrear: (cuerpo: CrearPaciente) => void;
  readonly onActualizar: (id: string, cambios: ActualizarPaciente) => void;
  readonly enviando: boolean;
}

export function DialogoPaciente({
  abierto,
  onCambioApertura,
  paciente,
  onCrear,
  onActualizar,
  enviando,
}: Props) {
  const idUsuario = useId();
  const idNombre = useId();
  const idFecha = useId();
  const idTelefono = useId();

  const esAlta = paciente === undefined;
  const perfil = usePerfilActual();
  const puedeElegirCuenta = perfil.data?.rol === 'SUPERADMIN';

  const [usuarioId, setUsuarioId] = useState('');
  const [nombreCompleto, setNombreCompleto] = useState(
    paciente?.nombreCompleto ?? '',
  );
  const [fechaNacimiento, setFechaNacimiento] = useState(
    paciente?.fechaNacimiento ?? '',
  );
  const [telefonoContacto, setTelefonoContacto] = useState(
    paciente?.telefonoContacto ?? '',
  );
  const [validado, setValidado] = useState(false);

  const valores = { nombreCompleto, fechaNacimiento, telefonoContacto };
  const errores: ErroresDelPaciente = esAlta
    ? validarAltaDePaciente({ ...valores, usuarioId }, new Date())
    : validarDatosDelPaciente(valores, new Date());

  function manejarEnvio() {
    setValidado(true);

    if (hayErrores(errores)) {
      return;
    }

    const telefono = telefonoContacto.trim();

    if (esAlta) {
      onCrear({
        usuarioId: usuarioId.trim(),
        nombreCompleto: nombreCompleto.trim(),
        fechaNacimiento: fechaNacimiento.trim(),
        // Cadena vacia -> null. El backend distingue los dos, y "" no es un
        // telefono: es la ausencia de uno.
        telefonoContacto: telefono.length === 0 ? null : telefono,
      });
      return;
    }

    /*
      Solo lo que cambio. Se compara contra los valores que trajo el servidor,
      no contra el estado inicial del formulario, para que reabrir el dialogo sin
      tocar nada y pulsar Guardar no envie ningun campo.
    */
    const cambios: {
      nombreCompleto?: string;
      fechaNacimiento?: string;
      telefonoContacto?: string | null;
    } = {};

    if (nombreCompleto.trim() !== paciente.nombreCompleto) {
      cambios.nombreCompleto = nombreCompleto.trim();
    }
    if (fechaNacimiento.trim() !== paciente.fechaNacimiento) {
      cambios.fechaNacimiento = fechaNacimiento.trim();
    }

    const telefonoNuevo = telefono.length === 0 ? null : telefono;
    if (telefonoNuevo !== paciente.telefonoContacto) {
      cambios.telefonoContacto = telefonoNuevo;
    }

    // Un PATCH con el cuerpo vacio es una peticion que no pide nada. Se cierra
    // el dialogo sin llamar al servidor.
    if (Object.keys(cambios).length === 0) {
      onCambioApertura(false);
      return;
    }

    onActualizar(paciente.id, cambios);
  }

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {esAlta ? 'Registrar paciente' : 'Corregir datos del paciente'}
          </DialogTitle>
          <DialogDescription>
            {esAlta
              ? 'La ficha se cuelga de una cuenta de usuario que ya debe existir.'
              : 'Solo se enviaran los campos que usted modifique.'}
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
          {esAlta && (
            <div className="space-y-2">
              <Label htmlFor={idUsuario}>
                {puedeElegirCuenta
                  ? 'Cuenta del paciente'
                  : 'Identificador de la cuenta'}
              </Label>
              {puedeElegirCuenta ? (
                <SelectorDeCuenta
                  id={idUsuario}
                  rol="PACIENTE"
                  valor={usuarioId}
                  onCambio={setUsuarioId}
                  invalido={validado && errores.usuarioId !== undefined}
                  idAyuda={`${idUsuario}-ayuda`}
                />
              ) : (
                <>
                  <Input
                    id={idUsuario}
                    value={usuarioId}
                    onChange={(evento) => setUsuarioId(evento.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="00000000-0000-4000-8000-000000000000"
                    aria-invalid={validado && errores.usuarioId !== undefined}
                    aria-describedby={`${idUsuario}-ayuda`}
                    className="font-mono text-xs"
                  />
                  <p
                    id={`${idUsuario}-ayuda`}
                    className="text-xs text-muted-foreground"
                  >
                    Las cuentas las crea administracion. Pegue aqui el
                    identificador de la cuenta que le hayan facilitado.
                  </p>
                </>
              )}
              {validado && errores.usuarioId !== undefined && (
                <p role="alert" className="text-sm text-destructive">
                  {errores.usuarioId}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor={idNombre}>Nombre completo</Label>
            <Input
              id={idNombre}
              value={nombreCompleto}
              onChange={(evento) => setNombreCompleto(evento.target.value)}
              autoComplete="off"
              placeholder="Maria Quispe Mamani"
              aria-invalid={validado && errores.nombreCompleto !== undefined}
            />
            {validado && errores.nombreCompleto !== undefined && (
              <p role="alert" className="text-sm text-destructive">
                {errores.nombreCompleto}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={idFecha}>Fecha de nacimiento</Label>
            <Input
              id={idFecha}
              type="date"
              value={fechaNacimiento}
              onChange={(evento) => setFechaNacimiento(evento.target.value)}
              aria-invalid={validado && errores.fechaNacimiento !== undefined}
              aria-describedby={`${idFecha}-ayuda`}
            />
            <p id={`${idFecha}-ayuda`} className="text-xs text-muted-foreground">
              Determina la edad y si el paciente es menor de edad, que el sistema
              calcula solo.
            </p>
            {validado && errores.fechaNacimiento !== undefined && (
              <p role="alert" className="text-sm text-destructive">
                {errores.fechaNacimiento}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor={idTelefono}>Telefono de contacto</Label>
            <Input
              id={idTelefono}
              type="tel"
              inputMode="tel"
              value={telefonoContacto}
              onChange={(evento) => setTelefonoContacto(evento.target.value)}
              autoComplete="off"
              placeholder="71234567"
              aria-invalid={validado && errores.telefonoContacto !== undefined}
              aria-describedby={`${idTelefono}-ayuda`}
            />
            <p id={`${idTelefono}-ayuda`} className="text-xs text-muted-foreground">
              Opcional. Dejarlo vacio
              {esAlta ? ' registra la ficha sin telefono.' : ' borra el que hubiera.'}
            </p>
            {validado && errores.telefonoContacto !== undefined && (
              <p role="alert" className="text-sm text-destructive">
                {errores.telefonoContacto}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onCambioApertura(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={enviando} aria-busy={enviando}>
              {enviando && (
                <Loader2Icon aria-hidden="true" className="animate-spin" />
              )}
              {esAlta ? 'Registrar paciente' : 'Guardar cambios'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
