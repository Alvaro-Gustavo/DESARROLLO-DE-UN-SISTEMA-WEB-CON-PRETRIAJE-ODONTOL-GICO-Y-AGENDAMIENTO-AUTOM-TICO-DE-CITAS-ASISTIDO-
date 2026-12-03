import type { ImporteDecimal } from '@/types/api';

/**
 * Formatea un importe para mostrarlo, SIN pasar por `number`.
 *
 * Es la funcion que hace util la regla de `ImporteDecimal`. La via obvia seria
 * `new Intl.NumberFormat(...).format(Number(importe))`, y estaria mal: convertir
 * a `number` reintroduce el flotante IEEE 754 justo en el ultimo paso, despues
 * de que el importe haya cruzado intacto la base, el dominio, la API y el
 * cliente. Un error de redondeo en el renderizado es igual de falso que uno en
 * el calculo, y ademas es el que ve el paciente.
 *
 * Se opera sobre el texto: se parte por el punto, se agrupan los miles de la
 * parte entera y se conservan los dos decimales tal y como llegaron.
 */
export function formatearImporte(
  importe: ImporteDecimal,
  moneda = 'Bs',
): string {
  const negativo = importe.startsWith('-');
  const sinSigno = negativo ? importe.slice(1) : importe;

  const [entera = '0', decimal = '00'] = sinSigno.split('.');
  const agrupada = entera.replace(/\B(?=(\d{3})+(?!\d))/gu, '.');
  const decimales = decimal.padEnd(2, '0').slice(0, 2);

  return `${negativo ? '-' : ''}${moneda} ${agrupada},${decimales}`;
}

/**
 * Suma importes SIN convertirlos a `number`, operando en centavos enteros.
 *
 * Es la misma tecnica que usa el value object `Dinero` del backend, y por la
 * misma razon: `0.1 + 0.2` en coma flotante da `0.30000000000000004`, y una
 * suma de precios que no cuadra por un centavo es exactamente el defecto que la
 * regla de `ImporteDecimal` existe para impedir. `BigInt` no tiene ese problema
 * porque no tiene parte fraccionaria: los centavos son enteros.
 *
 * Solo admite importes con el formato que emite el backend. Un valor con coma,
 * vacio o con notacion cientifica se descarta en lugar de producir `NaN`
 * silencioso: una suma corrupta es peor que una suma que falta.
 */
export function sumarImportes(importes: readonly ImporteDecimal[]): ImporteDecimal {
  const centavos = importes.reduce((total, importe) => {
    if (!/^-?\d+(\.\d{1,2})?$/u.test(importe)) {
      return total;
    }

    const negativo = importe.startsWith('-');
    const [entera = '0', decimal = ''] = (
      negativo ? importe.slice(1) : importe
    ).split('.');
    const magnitud = BigInt(entera) * 100n + BigInt(decimal.padEnd(2, '0'));

    return total + (negativo ? -magnitud : magnitud);
  }, 0n);

  const negativo = centavos < 0n;
  const absoluto = negativo ? -centavos : centavos;

  return `${negativo ? '-' : ''}${absoluto / 100n}.${String(absoluto % 100n).padStart(2, '0')}`;
}

/**
 * Duracion en minutos -> texto legible ("1 h 30 min").
 *
 * El backend guarda minutos enteros y admite de 5 a 480 (una jornada). Mostrar
 * "90 min" obliga a quien lee a dividir mentalmente; mostrar "1 h 30 min" no.
 */
export function formatearDuracion(minutos: number): string {
  if (minutos < 60) {
    return `${minutos} min`;
  }

  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;

  return resto === 0 ? `${horas} h` : `${horas} h ${resto} min`;
}

/**
 * Como se lee el signo de un asiento del ledger.
 *
 * El saldo es lo que el paciente debe: positivo aumenta la deuda, negativo la
 * reduce. Se expone como funcion para que ningun componente decida por su
 * cuenta que el rojo es "malo" — aqui un negativo es un pago recibido.
 */
export function sentidoDelMovimiento(
  monto: ImporteDecimal,
): 'aumenta-deuda' | 'reduce-deuda' {
  return monto.startsWith('-') ? 'reduce-deuda' : 'aumenta-deuda';
}
