import { VerificacionEnDosPasos } from '@/components/seguridad/verificacion-en-dos-pasos';

/**
 * Seguridad de la cuenta, para TODOS los roles (2026-10-12): personal y
 * pacientes. Con el MFA activo, tambien el acceso con Google pide el codigo.
 */
export default function PaginaSeguridad() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-gray-900">Seguridad de la cuenta</h1>
        <p className="mt-1 text-sm text-gray-600">
          Proteja su acceso con un segundo factor. Tambien se pedira al entrar con
          Google.
        </p>
      </header>
      <VerificacionEnDosPasos />
    </div>
  );
}
