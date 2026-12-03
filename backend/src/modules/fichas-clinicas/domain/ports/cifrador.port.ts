/**
 * Puerto de cifrado simetrico de datos clinicos.
 *
 * POR QUE ES UN PUERTO Y NO UNA FUNCION SUELTA. La decision registrada del
 * proyecto es cifrar en la capa de aplicacion con la clave maestra en una
 * variable de entorno "para el alcance de tesis, abstraida detras de un puerto
 * para permitir migrar a Vault/KMS sin tocar el dominio". Este archivo es esa
 * abstraccion: el dia que la clave pase a un gestor de secretos, cambia el
 * adaptador y nada mas.
 *
 * POR QUE NO pgcrypto. Cifrar dentro de PostgreSQL obliga a que la clave viaje
 * al motor en cada consulta y acabe en `pg_stat_activity`, en los logs de
 * sentencias lentas y en cualquier volcado de la base. Un atacante que se lleve
 * el backup se lleva tambien la llave, y el cifrado no habria protegido nada.
 * Cifrando fuera, la base comprometida entrega bytes opacos.
 *
 * El token de inyeccion es un Symbol, como el resto de puertos del sistema.
 */
export const CIFRADOR = Symbol('CIFRADOR');

export interface CifradorPort {
  /**
   * Cifra texto en claro y devuelve el sobre listo para guardar en una columna
   * BYTEA.
   *
   * El formato del sobre —donde van el IV y la etiqueta de autenticacion— es
   * asunto exclusivo del adaptador. El llamante trata el Buffer como opaco.
   */
  cifrar(textoEnClaro: string): Buffer;

  /**
   * Descifra un sobre y VERIFICA su integridad.
   *
   * Lanza si el contenido fue alterado. Esa es la diferencia entre GCM y un modo
   * sin autenticar como CBC: con CBC, un atacante con acceso de escritura a la
   * base puede voltear bits del texto cifrado y el descifrado devuelve basura
   * silenciosamente —o, peor, texto plausible— sin que nadie se entere. Con GCM
   * la etiqueta no cuadra y el descifrado falla. En un historial medico, "el
   * diagnostico fue manipulado" tiene que ser un error ruidoso, no un dato raro.
   */
  descifrar(sobre: Buffer): string;
}
