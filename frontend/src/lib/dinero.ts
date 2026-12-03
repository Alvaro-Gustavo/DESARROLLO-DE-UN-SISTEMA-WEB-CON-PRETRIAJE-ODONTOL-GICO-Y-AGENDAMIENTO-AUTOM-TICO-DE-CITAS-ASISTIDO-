import { sumarImportes } from '@/lib/formato';
import type {
  ImporteDecimal,
  PaginaRespuesta,
  TipoMovimientoFinanciero,
  TransaccionRespuesta,
} from '@/types/api';

/**
 * Las dos reglas de dinero que la caja no puede equivocarse.
 *
 * Viven aparte de `formato.ts` porque aquello es presentacion —como se ESCRIBE
 * un importe— y esto es significado: que signo lleva un asiento y que dice el
 * saldo. Mezclarlos invita a que un componente "arregle" un negativo por
 * estetica y con ello invierta un movimiento contable.
 */

/**
 * El signo que exige cada tipo de movimiento, tal y como lo impone el dominio
 * del backend (`SIGNO_POR_TIPO`).
 *
 *   CARGO      (+)  factura un tratamiento: aumenta lo que el paciente debe.
 *   PAGO       (−)  el paciente abona: lo reduce.
 *   REEMBOLSO  (+)  la clinica devuelve: deshace un PAGO, asi que vuelve a subir.
 *
 * El saldo ES lo que el paciente debe. Por eso un PAGO es negativo y no al
 * reves, y por eso el signo no se decide en la pantalla.
 */
const SIGNO_POR_TIPO: Record<
  Exclude<TipoMovimientoFinanciero, 'AJUSTE'>,
  '+' | '-'
> = {
  CARGO: '+',
  PAGO: '-',
  REEMBOLSO: '+',
};

/**
 * Convierte el importe positivo que teclea la caja en el monto con signo que
 * espera la API.
 *
 * ES LA FUNCION MAS PELIGROSA DE LA PANTALLA DE COBROS y por eso esta sola, con
 * un solo llamante posible. Quien registra un cobro escribe "500.00", no
 * "-500.00": nadie teclea el signo de un pago. Si esta conversion se hiciera en
 * el componente y alguien la olvidara, el backend aceptaria un PAGO positivo…
 * no: lo rechazaria, porque el dominio exige el signo. El fallo real es el
 * contrario —mandar el signo dos veces, o mandarlo donde no toca— y produciria
 * un asiento que aumenta la deuda del paciente al pagarla.
 *
 * Opera sobre TEXTO, sin pasar por `Number` en ningun momento.
 */
export function montoConSigno(
  tipo: Exclude<TipoMovimientoFinanciero, 'AJUSTE'>,
  importePositivo: ImporteDecimal,
): ImporteDecimal {
  const limpio = importePositivo.trim().replace(/^[+-]/u, '');
  return SIGNO_POR_TIPO[tipo] === '-' ? `-${limpio}` : limpio;
}

/** Como se lee cada tipo en la interfaz. */
export const ETIQUETA_DE_MOVIMIENTO: Record<TipoMovimientoFinanciero, string> = {
  CARGO: 'Cargo',
  PAGO: 'Pago recibido',
  REEMBOLSO: 'Reembolso',
  AJUSTE: 'Ajuste',
};

export interface SaldoCalculado {
  readonly saldo: ImporteDecimal;
  /**
   * `false` cuando el extracto tiene mas paginas de las que se trajeron.
   *
   * Entonces la cifra NO es el saldo de la cuenta, sino la suma de lo que se ve.
   * La distincion se arrastra hasta la etiqueta de la pantalla a proposito.
   */
  readonly esCompleto: boolean;
  readonly movimientosSumados: number;
}

/**
 * Saldo del paciente, sumado en el cliente.
 *
 * SE CALCULA AQUI PORQUE EL BACKEND NO LO EXPONE: no hay endpoint de saldo, y
 * esta registrado como deuda del ledger financiero en el vault. La suma es
 * exacta —`sumarImportes` opera en centavos enteros con `BigInt`— pero eso no la
 * hace completa: si el extracto tiene mas de una pagina, esto suma solo la
 * pagina traida.
 *
 * Por eso devuelve `esCompleto` en vez de un numero a secas. Un total al pie de
 * veinte movimientos se lee como el saldo de la cuenta aunque no lo sea, y un
 * paciente discutiendo un cargo en el mostrador merece que la pantalla diga cual
 * de las dos cosas esta mirando.
 */
export function calcularSaldo(
  pagina: PaginaRespuesta<TransaccionRespuesta> | undefined,
): SaldoCalculado {
  if (pagina === undefined) {
    return { saldo: '0.00', esCompleto: true, movimientosSumados: 0 };
  }

  return {
    saldo: sumarImportes(pagina.items.map((movimiento) => movimiento.monto)),
    esCompleto: pagina.totalPaginas <= 1,
    movimientosSumados: pagina.items.length,
  };
}
