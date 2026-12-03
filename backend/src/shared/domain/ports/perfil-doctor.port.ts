/**
 * Puerto para resolver la identidad del token hasta el perfil de doctor.
 *
 * NUCLEO COMPARTIDO. Es el tercer concepto que recorre este camino, despues del
 * `RELOJ` y de `Dinero`, y llega aqui por la condicion de cierre que quedo
 * escrita cuando se duplico por segunda vez:
 *
 *   "un puerto se comparte cuando hay un TERCER consumidor, no al segundo.
 *    Adelantarse produce abstracciones moldeadas sobre un solo caso de uso."
 *
 * Fichas Clinicas lo declaro primero (PerfilClinicoPort), Presupuestos lo
 * duplico a sabiendas (PerfilDoctorPort), y el catalogo de Tipos de Tratamiento
 * es el tercero: necesita saber que doctor esta dando de alta un tratamiento
 * para atribuirselo a SU catalogo y no al de un colega. Con tres copias, la
 * duplicacion deja de ser prudencia y pasa a ser deuda: un cambio en como se
 * resuelve el perfil obligaria a tocar tres adaptadores identicos.
 *
 * POR QUE EXISTE EL PUERTO. El token trae `usuarioId`; las columnas `doctor_id`
 * apuntan a la tabla `doctores`, que es otra cosa. El doctor debe salir SIEMPRE
 * del token y nunca del cuerpo de la peticion: si el cliente pudiera enviarlo,
 * cualquiera con permiso de escritura podria atribuir un diagnostico, una oferta
 * de precio o un tratamiento a un colega que nunca lo hizo. Es el mismo
 * argumento que saco `creadoPor` del cuerpo en Citas.
 *
 * POR QUE UN PUERTO Y NO IMPORTAR DoctoresModule. Los modulos consumidores
 * declaran la unica pregunta que necesitan hacer en vez de arrastrar el
 * repositorio entero de Doctores con sus altas, bajas y actualizaciones de
 * colegiatura. La superficie acoplada es una funcion, no un modulo.
 *
 * LO QUE **NO** SE UNIFICO, y es deliberado: el error que se lanza cuando la
 * cuenta no tiene perfil. Cada modulo conserva su propio `DoctorSinPerfilError`
 * y su propia funcion `resolverDoctorIdObligatorio`, porque el mensaje que el
 * usuario puede accionar es distinto en cada contexto ("antes de emitir
 * presupuestos", "antes de firmar fichas", "antes de publicar tratamientos").
 * Compartir el puerto es compartir la PREGUNTA; la respuesta a "que hago si no
 * hay perfil" sigue siendo de cada dominio.
 */
export const PERFIL_DOCTOR_REPOSITORY = Symbol('PERFIL_DOCTOR_REPOSITORY');

export interface PerfilDoctorPort {
  /**
   * Devuelve el `doctores.id` de la cuenta indicada, o null si no tiene perfil.
   *
   * Null no es un error: es la distincion ROL / PERFIL. Una cuenta puede tener
   * rol ODONTOLOGO sin tener todavia la fila de `doctores` dada de alta, y quien
   * decide como tratar ese caso es el caso de uso, no el adaptador.
   */
  resolverDoctorIdPorUsuario(usuarioId: string): Promise<string | null>;
}
