'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckIcon,
  CopyIcon,
  Loader2Icon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import Image from 'next/image';
import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  confirmarAltaDeMfa,
  estadoDeMfa,
  iniciarAltaDeMfa,
} from '@/lib/api/mfa';
import { mensajeParaUsuario } from '@/lib/http/errores';
import type { AltaDeMfa } from '@/types/api';

const CLAVE_ESTADO = ['auth', 'mfa', 'estado'] as const;

type Paso =
  | { readonly tipo: 'INICIO' }
  | { readonly tipo: 'ESCANEAR'; readonly alta: AltaDeMfa }
  | { readonly tipo: 'CODIGOS'; readonly codigos: readonly string[] };

/**
 * Alta de la verificacion en dos pasos, para cualquier rol: personal y
 * pacientes.
 *
 * TRES PASOS, Y EL MFA SOLO QUEDA ACTIVO EN EL SEGUNDO:
 *   1. «Activar» pide al backend un secreto nuevo y muestra su QR.
 *   2. La persona lo escanea y escribe el primer codigo: eso demuestra que su
 *      aplicacion lo leyo bien, y solo entonces el backend lo activa. Si se
 *      activara en el paso 1, un QR mal escaneado dejaria la cuenta fuera.
 *   3. Se muestran los diez codigos de recuperacion. Es la UNICA vez: el backend
 *      solo guarda su hash. Por eso la pantalla pide confirmar que se guardaron.
 */
export function VerificacionEnDosPasos() {
  const cliente = useQueryClient();
  const idCodigo = useId();
  const idError = useId();

  const estado = useQuery({
    queryKey: CLAVE_ESTADO,
    queryFn: ({ signal }) => estadoDeMfa(signal),
  });

  const [paso, setPaso] = useState<Paso>({ tipo: 'INICIO' });
  const [codigo, setCodigo] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiados, setCopiados] = useState(false);

  async function iniciar(): Promise<void> {
    setTrabajando(true);
    setError(null);
    try {
      setPaso({ tipo: 'ESCANEAR', alta: await iniciarAltaDeMfa() });
      setCodigo('');
    } catch (causa) {
      setError(mensajeParaUsuario(causa));
    } finally {
      setTrabajando(false);
    }
  }

  async function confirmar(): Promise<void> {
    if (!/^\d{6}$/.test(codigo) || trabajando) {
      return;
    }
    setTrabajando(true);
    setError(null);
    try {
      const { codigosDeRecuperacion } = await confirmarAltaDeMfa(codigo);
      setPaso({ tipo: 'CODIGOS', codigos: codigosDeRecuperacion });
    } catch (causa) {
      setError(mensajeParaUsuario(causa));
      setCodigo('');
    } finally {
      setTrabajando(false);
    }
  }

  function terminar(): void {
    setPaso({ tipo: 'INICIO' });
    void cliente.invalidateQueries({ queryKey: CLAVE_ESTADO });
  }

  const errorVisible =
    error !== null ? (
      <p
        id={idError}
        role="alert"
        className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700"
      >
        {error}
      </p>
    ) : null;

  // PASO 3: los codigos de recuperacion, una sola vez.
  if (paso.tipo === 'CODIGOS') {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheckIcon aria-hidden="true" className="size-5 text-emerald-700" />
            Verificacion en dos pasos activada
          </CardTitle>
          <CardDescription>
            Guarde estos codigos de recuperacion en un lugar seguro, fuera del
            telefono. Cada uno sirve UNA vez para entrar si pierde el telefono.
            No se volveran a mostrar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="grid grid-cols-2 gap-2 rounded-xl bg-gray-50 p-4 font-mono text-sm tabular-nums sm:grid-cols-3">
            {paso.codigos.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard
                  .writeText(paso.codigos.join('\n'))
                  .then(() => setCopiados(true));
              }}
            >
              {copiados ? (
                <CheckIcon aria-hidden="true" className="size-4" />
              ) : (
                <CopyIcon aria-hidden="true" className="size-4" />
              )}
              {copiados ? 'Copiados' : 'Copiar codigos'}
            </Button>
            <Button type="button" onClick={terminar}>
              Ya los guarde
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // PASO 2: escanear el QR y escribir el primer codigo.
  if (paso.tipo === 'ESCANEAR') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Escanee el codigo QR</CardTitle>
          <CardDescription>
            Abra Google Authenticator, Microsoft Authenticator o Authy, elija
            «Agregar cuenta» y escanee este codigo. Despues escriba los 6 digitos
            que muestre la aplicacion.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(evento) => {
              evento.preventDefault();
              void confirmar();
            }}
            className="grid gap-6 sm:grid-cols-[auto_1fr]"
            noValidate
          >
            <div className="flex flex-col items-center gap-2">
              <Image
                src={paso.alta.qrDataUrl}
                alt="Codigo QR para la aplicacion autenticadora"
                width={220}
                height={220}
                unoptimized
                className="rounded-xl border border-gray-200 bg-white"
              />
              <details className="max-w-[220px] text-xs text-gray-600">
                <summary className="cursor-pointer">¿No puede escanearlo?</summary>
                <p className="mt-1">Escriba esta clave en la aplicacion:</p>
                <code className="mt-1 block break-all rounded bg-gray-100 px-2 py-1 font-mono text-gray-900">
                  {paso.alta.secreto}
                </code>
              </details>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor={idCodigo} className="block text-sm font-medium text-gray-800">
                  Codigo de 6 digitos
                </label>
                <input
                  id={idCodigo}
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  aria-invalid={error !== null}
                  aria-describedby={error !== null ? idError : undefined}
                  className="mt-1 w-40 rounded-xl border border-gray-300 px-3 py-2 text-center text-xl tracking-[0.3em] tabular-nums focus-visible:outline-2 focus-visible:outline-emerald-700"
                />
              </div>
              {errorVisible}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={codigo.length !== 6 || trabajando}>
                  {trabajando && (
                    <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
                  )}
                  Confirmar y activar
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setPaso({ tipo: 'INICIO' });
                    setError(null);
                  }}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>
    );
  }

  // PASO 1 (o estado final): activo, o el boton para empezar.
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {estado.data?.activo === true ? (
            <ShieldCheckIcon aria-hidden="true" className="size-5 text-emerald-700" />
          ) : (
            <ShieldAlertIcon aria-hidden="true" className="size-5 text-amber-600" />
          )}
          Verificacion en dos pasos
        </CardTitle>
        <CardDescription>
          Ademas de su contrasena, al entrar se le pedira un codigo que genera su
          telefono. Protege los datos clinicos aunque alguien conozca su
          contrasena.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {estado.isPending ? (
          <p className="text-sm text-gray-600" aria-live="polite">
            Consultando...
          </p>
        ) : estado.isError ? (
          <p role="alert" className="text-sm text-red-700">
            {mensajeParaUsuario(estado.error)}
          </p>
        ) : estado.data.activo ? (
          <p className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-900">
            <CheckIcon aria-hidden="true" className="size-4" />
            Activa. Si pierde el telefono, use uno de sus codigos de recuperacion.
          </p>
        ) : (
          <>
            {errorVisible}
            <Button type="button" onClick={() => void iniciar()} disabled={trabajando}>
              {trabajando && (
                <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
              )}
              Activar verificacion en dos pasos
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
