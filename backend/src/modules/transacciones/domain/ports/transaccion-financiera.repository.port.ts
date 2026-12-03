import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  DatosNuevaTransaccion,
  TransaccionFinanciera,
} from '../entities/transaccion-financiera.entity';
import { TipoMovimientoFinanciero } from '../value-objects/tipo-movimiento.vo';

/**
 * Puerto de persistencia del ledger financiero. El dominio declara QUE necesita;
 * infraestructura decide COMO.
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest: asi
 * el dominio sigue sin importar el framework.
 */
export const TRANSACCION_FINANCIERA_REPOSITORY = Symbol(
  'TRANSACCION_FINANCIERA_REPOSITORY',
);

/**
 * Criterios del listado del ledger.
 *
 * `pacienteId` es OPCIONAL, como en Presupuestos y a diferencia del historial
 * clinico. La razon es la misma: administracion necesita revisar el movimiento
 * del dia sin saber de antemano de que pacientes es. Lo que acota el riesgo no
 * es obligar al filtro, sino el conjunto de roles con acceso, que en este modulo
 * es el mas estrecho del sistema.
 */
export interface CriteriosListadoTransacciones {
  readonly pacienteId?: string;
  /**
   * Movimientos de esta cita Y DE LAS CITAS DE LAS QUE PROCEDE por
   * reprogramacion (`cita_origen_id`, hasta dos saltos por RN-13). Es lo que
   * hace visible el traslado del adelanto: el pago sigue asentado en la cita
   * original, que quedo CANCELADA, y sin recorrer la cadena la cita nueva
   * apareceria sin un centimo pagado.
   */
  readonly citaId?: string;
  readonly tipoMovimiento?: TipoMovimientoFinanciero;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface TransaccionFinancieraRepositoryPort {
  /**
   * Inserta un asiento. Es la UNICA escritura que admite la tabla.
   *
   * Lanza ReferenciaDeTransaccionNoEncontradaError si el paciente, la cita, el
   * usuario que registra o la transaccion corregida no existen (23503 / P2003).
   */
  registrar(datos: DatosNuevaTransaccion): Promise<TransaccionFinanciera>;

  buscarPorId(id: string): Promise<TransaccionFinanciera | null>;

  /**
   * Listado CRONOLOGICO y paginado.
   *
   * El orden lo fija el puerto y no el cliente: un ledger se lee en el orden en
   * que ocurrieron los hechos, y dejar que la peticion lo invierta o lo ordene
   * por importe convertiria el extracto en un informe cualquiera. El indice
   * `idx_transacciones_paciente (paciente_id, registrado_en)` esta construido
   * para exactamente esta consulta.
   */
  listar(
    criterios: CriteriosListadoTransacciones,
  ): Promise<PaginaDe<TransaccionFinanciera>>;
}

/*
 * AUSENCIA DE `actualizar` Y DE `eliminar`, que aqui no es una omision sino LA
 * DECLARACION CENTRAL DEL MODULO.
 *
 * Los demas puertos del sistema los tienen —`actualizarEstado` en Citas y en
 * Presupuestos, el unico `eliminar` del sistema en Recepcionistas—. Este no, y
 * no porque se hayan olvidado: la tabla lleva `trg_bloquear_update_ledger`
 * (BEFORE UPDATE OR DELETE, FOR EACH ROW) y `trg_bloquear_truncate_ledger`
 * (BEFORE TRUNCATE, FOR EACH STATEMENT), que responden SQLSTATE 23001 a
 * cualquiera de las tres operaciones. Declarar aqui un metodo para ellas seria
 * ofrecer una operacion que el motor va a rechazar siempre.
 *
 * LA GARANTIA NO ESTA EN ESTA AUSENCIA, y conviene no confundirlo. Que el puerto
 * no declare `eliminar` impide el borrado POR DESCUIDO desde la aplicacion; lo
 * que impide el borrado de verdad —por otra aplicacion, por una consola psql,
 * por un script de mantenimiento— son los triggers. Esta ausencia es coherencia
 * con el motor, no la defensa.
 *
 * El limite de esa defensa quedo anotado en el hallazgo H-08 de la auditoria del
 * DDL: ningun trigger protege frente a `DROP TABLE`, `ALTER TABLE ... DISABLE
 * TRIGGER` ni frente a una conexion SUPERUSER. Protegen contra el error, no
 * contra el adversario con privilegios; eso se cierra con separacion de roles de
 * base de datos, que es trabajo de despliegue y no de codigo.
 */
