import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { TransaccionFinanciera } from '../../domain/entities/transaccion-financiera.entity';
import {
  AjusteNoPermitidoError,
  TransaccionCorregidaNoEncontradaError,
} from '../../domain/errors/transacciones.errors';
import {
  TRANSACCION_FINANCIERA_REPOSITORY,
  TransaccionFinancieraRepositoryPort,
} from '../../domain/ports/transaccion-financiera.repository.port';
import { MontoMovimiento } from '../../domain/value-objects/monto-movimiento.vo';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';
import { puedeAjustar } from '../visibilidad';

export interface RegistrarAjusteComando {
  /** El asiento que se corrige. De el se toma el paciente. */
  readonly transaccionCorregidaId: string;
  /** Cadena decimal CON SIGNO. Un ajuste corrige en cualquier direccion. */
  readonly monto: string;
}

/**
 * Registro de un AJUSTE: la unica via de rectificacion del ledger.
 *
 * ES EL CASO DE USO QUE JUSTIFICA LA INMUTABILIDAD. Los triggers impiden
 * reescribir un asiento equivocado; sin una forma de corregirlo, el sistema
 * seria inmutable y tambien inutilizable en cuanto alguien se equivocara al
 * teclear. La correccion es un asiento NUEVO que apunta al anterior, de modo que
 * el historico conserva las dos filas: el error y su rectificacion.
 *
 * `pacienteId` NO ESTA EN EL COMANDO, Y ESA AUSENCIA ES LA DEFENSA PRINCIPAL DEL
 * MODULO. Se toma de la transaccion corregida en vez de aceptarlo del cliente.
 *
 * La clave foranea garantiza que `transaccion_corregida_id` existe, pero NO que
 * pertenezca al mismo paciente que el ajuste. Si el comando trajera ambos, un
 * cliente podria descontar de la cuenta de un paciente citando como origen el
 * cargo de otro: dos cuentas descuadradas, ninguna restriccion violada y un
 * rastro que parece correcto porque todas las claves resuelven. Derivarlo hace
 * que esa combinacion sea IMPOSIBLE DE EXPRESAR, que es mejor que detectarla.
 */
@Injectable()
export class RegistrarAjusteUseCase {
  constructor(
    @Inject(TRANSACCION_FINANCIERA_REPOSITORY)
    private readonly transacciones: TransaccionFinancieraRepositoryPort,
  ) {}

  async ejecutar(
    comando: RegistrarAjusteComando,
    solicitante: Solicitante,
  ): Promise<TransaccionFinanciera> {
    // Defensa en profundidad sobre el permiso mas estrecho del sistema.
    if (!puedeAjustar(solicitante)) {
      throw new AjusteNoPermitidoError();
    }

    const origen = await this.transacciones.buscarPorId(
      comando.transaccionCorregidaId,
    );

    // 404 y no 403 aunque el solicitante sea SUPERADMIN: el mensaje no debe
    // distinguir "no existe" de "existe y es de otro", porque esa diferencia es
    // lo que convierte el endpoint en un oraculo de identificadores ajenos
    // (ASVS V4.1.1). Aqui es casi teorico —solo SUPERADMIN llega— pero el
    // criterio se mantiene: el dia que se amplie el rol, la fuga no aparece.
    if (origen === null) {
      throw new TransaccionCorregidaNoEncontradaError();
    }

    const monto = MontoMovimiento.desdeCadenaDecimal(comando.monto);

    TransaccionFinanciera.exigirCoherencia(
      TipoMovimientoFinanciero.AJUSTE,
      monto,
      comando.transaccionCorregidaId,
    );

    return this.transacciones.registrar({
      // Derivado del origen, nunca del cliente. Ver la nota de la cabecera.
      pacienteId: origen.pacienteId,
      // Tambien se hereda: el ajuste corrige un movimiento de esa cita, y
      // atribuirlo a otra —o a ninguna— desconectaria la correccion del hecho
      // clinico que la motivo.
      citaId: origen.citaId,
      tipoMovimiento: TipoMovimientoFinanciero.AJUSTE,
      monto,
      registradoPor: solicitante.usuarioId,
      transaccionCorregidaId: comando.transaccionCorregidaId,
    });
  }
}

/*
 * LO QUE ESTE CASO DE USO NO IMPIDE, anotado para que no se confunda con una
 * garantia que no da.
 *
 * No impide ajustar dos veces el mismo asiento. Podria comprobarse que no exista
 * ya un AJUSTE apuntando al origen, pero seria incorrecto: un ajuste puede
 * quedarse corto, y corregir una correccion es legitimo en contabilidad. La
 * cadena completa es reconstruible por `transaccion_corregida_id`, que es
 * justamente para lo que se anadio (H-06).
 *
 * Tampoco comprueba que el ajuste "cuadre" con el importe del origen. Un ajuste
 * parcial es valido —se devuelve la mitad, se condona una parte— y exigir que
 * coincidiera convertiria el ajuste en una anulacion, que es una operacion
 * distinta y mas pobre.
 */
