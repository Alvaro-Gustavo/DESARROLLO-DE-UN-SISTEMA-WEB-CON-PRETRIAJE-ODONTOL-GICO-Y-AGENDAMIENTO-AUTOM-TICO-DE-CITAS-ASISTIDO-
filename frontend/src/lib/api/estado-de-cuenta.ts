import { api } from '@/lib/http/cliente';
import type {
  EstadoDeCuentaRespuesta,
  RegistrarAbono,
  TransaccionRespuesta,
} from '@/types/api';

/**
 * Estado de cuenta y abonos (solo RECEPCIONISTA).
 *
 * El saldo lo calcula el BACKEND sobre todo el ledger del paciente. Es la
 * diferencia con el extracto de `/transacciones`, que suma la pagina cargada.
 */
export const obtenerEstadoDeCuenta = (
  pacienteId: string,
  signal?: AbortSignal,
): Promise<EstadoDeCuentaRespuesta> =>
  api.get<EstadoDeCuentaRespuesta>(
    `/pacientes/${pacienteId}/estado-cuenta`,
    signal,
  );

/** Un abono parcial. El importe va en positivo; el servidor pone el signo. */
export const registrarAbono = (
  cuerpo: RegistrarAbono,
): Promise<TransaccionRespuesta> =>
  api.post<TransaccionRespuesta>('/pagos', cuerpo);
