'use client';

import { useSearchParams } from 'next/navigation';

/**
 * El motivo por el que la vuelta de Google trajo al usuario de nuevo al login
 * (`/login?error=google-<motivo>`), en palabras que pueda entender.
 *
 * Los codigos los fija el backend (AuthController). Uno desconocido cae en el
 * mensaje generico: mejor eso que un codigo crudo en pantalla.
 */
const MENSAJES: Readonly<Record<string, string>> = {
  'google-vinculacion': 'Para usar Google con una cuenta existente, primero debes vincularla con Duodent.',
  'google-no-configurado':
    'El acceso con Google no esta disponible en este momento. Use su correo y contrasena.',
  'google-cancelado': 'Se cancelo el acceso con Google.',
  'google-estado':
    'La sesion de Google caduco o no se pudo verificar. Vuelva a intentarlo.',
  'google-proveedor':
    'Google no confirmo el acceso. Vuelva a intentarlo en unos segundos.',
  'google-correo-no-verificado':
    'Google no confirma que ese correo este verificado. Verifiquelo en su cuenta de Google o use su contrasena.',
  'google-cuenta-inactiva':
    'Su cuenta esta desactivada. Comuniquese con la clinica.',
  'google-solo-pacientes':
    'El acceso con Google es solo para pacientes. El personal de la clinica debe entrar con su correo y contrasena.',
  'google-cuenta-bloqueada':
    'Su cuenta esta bloqueada temporalmente por intentos fallidos. Intente mas tarde.',
};

const GENERICO = 'No se pudo iniciar sesion con Google. Vuelva a intentarlo.';

export function AvisoDeGoogle() {
  const codigo = useSearchParams().get('error');

  if (codigo === null || !codigo.startsWith('google-')) {
    return null;
  }

  return (
    <p
      role="alert"
      className="mt-6 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"
    >
      {MENSAJES[codigo] ?? GENERICO}
    </p>
  );
}
