/**
 * Estado clinico de una pieza dental.
 *
 * Declarado en el dominio y NO importado de @prisma/client, por la misma razon
 * que EstadoCita y RolUsuario: el dominio no depende de un tipo generado por el
 * ORM. El precio de esa independencia es que existen dos definiciones del mismo
 * concepto sin nada que obligue a que coincidan, y por eso hay un test de
 * sincronia (estado-pieza.spec.ts) que falla si divergen.
 *
 * A DIFERENCIA DE EstadoCita, AQUI NO HAY MAQUINA DE ESTADOS, y la ausencia es
 * deliberada. Una cita sigue un recorrido conocido y acotado —agendada,
 * confirmada, atendida— donde saltar pasos falsea el registro. Una pieza dental
 * no: una CORONA puede fracturarse y pasar a EXTRACCION_INDICADA, una
 * ENDODONCIA puede reinfectarse, y una pieza dada por AUSENTE puede resultar
 * incluida y aparecer despues como SANA tras la cirugia. Prohibir transiciones
 * aqui no protegeria ningun invariante; impediria registrar la realidad clinica.
 *
 * Lo que sustituye a la maquina de estados es la inmutabilidad del ledger: no se
 * controla HACIA donde puede cambiar una pieza, se conserva TODO por donde paso.
 */
export enum EstadoPieza {
  SANA = 'SANA',
  CARIES = 'CARIES',
  OBTURADA = 'OBTURADA',
  AUSENTE = 'AUSENTE',
  CORONA = 'CORONA',
  ENDODONCIA = 'ENDODONCIA',
  EXTRACCION_INDICADA = 'EXTRACCION_INDICADA',
}

/**
 * ¿El estado describe una pieza que ya no esta en boca?
 *
 * Util para el recuento del odontograma. AUSENTE es el unico: EXTRACCION_INDICADA
 * es una indicacion pendiente, la pieza sigue presente.
 */
export const estaAusente = (estado: EstadoPieza): boolean =>
  estado === EstadoPieza.AUSENTE;

/**
 * ¿El estado exige seguimiento?
 *
 * CARIES y EXTRACCION_INDICADA son hallazgos sin resolver. OBTURADA, CORONA y
 * ENDODONCIA son tratamientos ya ejecutados.
 */
export const requiereTratamiento = (estado: EstadoPieza): boolean =>
  estado === EstadoPieza.CARIES || estado === EstadoPieza.EXTRACCION_INDICADA;
