import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  DatosNuevoPresupuesto,
  Presupuesto,
} from '../entities/presupuesto.entity';
import { EstadoPresupuesto } from '../value-objects/estado-presupuesto.vo';

/**
 * Puerto de persistencia de Presupuestos. El dominio declara QUE necesita;
 * infraestructura decide COMO.
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest: asi
 * el dominio sigue sin importar el framework.
 */
export const PRESUPUESTO_REPOSITORY = Symbol('PRESUPUESTO_REPOSITORY');

/**
 * Criterios del listado de presupuestos.
 *
 * `pacienteId` es opcional, a diferencia del historial clinico, donde era
 * obligatorio. La diferencia no es descuido: alli el dato era el diagnostico y
 * listar sin acotar habria sido un volcado de historiales medicos. Un
 * presupuesto es un documento comercial, y recepcion necesita ver los que estan
 * pendientes de respuesta sin saber de antemano de que paciente son.
 *
 * `doctorId` acota por emisor. Lo rellena el caso de uso cuando corresponde, no
 * el cliente.
 */
export interface CriteriosListadoPresupuestos {
  readonly pacienteId?: string;
  readonly doctorId?: string;
  /** Filtra por el estado ALMACENADO. VENCIDO no es filtrable aqui: ver nota. */
  readonly estado?: EstadoPresupuesto;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface PresupuestoRepositoryPort {
  /**
   * Crea el presupuesto Y SUS LINEAS en una sola transaccion.
   *
   * LA ATOMICIDAD NO ES UN DETALLE DE IMPLEMENTACION, ES PARTE DEL CONTRATO, y
   * por eso se declara aqui y no solo en el adaptador. Un presupuesto es su
   * cabecera mas sus lineas: el total se calcula sumandolas. Si la cabecera se
   * escribiera y las lineas no, quedaria una fila valida para el motor —cumple
   * todas sus restricciones— que representa una oferta de importe cero. Y como
   * `presupuestos` no es un ledger, nadie se enteraria de que falta algo.
   *
   * Lanza ReferenciaDePresupuestoNoEncontradaError si el paciente, el doctor o
   * algun tipo de tratamiento no existe (23503 / P2003).
   */
  crear(datos: DatosNuevoPresupuesto): Promise<Presupuesto>;

  /** Devuelve el presupuesto CON sus lineas cargadas, o null. */
  buscarPorId(id: string): Promise<Presupuesto | null>;

  listar(
    criterios: CriteriosListadoPresupuestos,
  ): Promise<PaginaDe<Presupuesto>>;

  /**
   * Persiste UNICAMENTE el estado y la fecha de vencimiento.
   *
   * Nunca las lineas ni las claves foraneas. Si volcara la entidad entera, una
   * instancia leida hace rato reescribiria los items con precios obsoletos —o,
   * peor, borraria lineas anadidas por otra peticion— al cambiar un simple
   * estado. Es la misma restriccion que `actualizarEstado` en Citas, y aqui
   * pesa mas porque lo que se perderia son importes.
   *
   * Lanza PresupuestoNoEncontradoError si la fila ya no existe.
   */
  actualizarEstado(presupuesto: Presupuesto): Promise<Presupuesto>;
}

/*
 * AUSENCIA DE BORRADO Y DE EDICION DE LINEAS, deliberada.
 *
 * No hay `eliminar` ni `reemplazarItems`. `presupuestos` NO es un ledger —no
 * tiene triggers de inmutabilidad, a diferencia de fichas_clinicas y
 * transacciones_financieras— asi que tecnicamente ambos serian posibles. Se
 * omiten por una razon de negocio, no de motor:
 *
 * Un presupuesto ENVIADO es una oferta que el paciente ya vio. Cambiarle las
 * lineas o borrarlo dejaria al sistema sin constancia de lo que realmente se
 * ofrecio, que es justo el dato que importa cuando alguien reclama un precio.
 * La correccion es emitir un presupuesto nuevo; el anterior se RECHAZA, y el
 * historico conserva las dos ofertas.
 *
 * Queda una consecuencia anotada: un BORRADOR equivocado tampoco se puede
 * corregir ni retirar, solo abandonar. Cerrar ese hueco exige decidir si la
 * edicion se limita a BORRADOR —lo que el dominio ya contempla con
 * `admiteEdicion`— y merece decidirse aparte.
 */
