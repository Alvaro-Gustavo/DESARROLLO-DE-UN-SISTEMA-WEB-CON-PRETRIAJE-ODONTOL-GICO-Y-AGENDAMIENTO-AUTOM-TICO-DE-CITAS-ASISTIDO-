/**
 * Puerto para resolver la identidad del token hasta el perfil de paciente.
 *
 * POR QUE EXISTE. El token trae `usuarioId`; las columnas `paciente_id` de
 * `citas` y `presupuestos` apuntan a la tabla `pacientes`, que es otra cosa. Un
 * paciente no conoce su propio `pacienteId` —nunca se le muestra— y, sobre
 * todo, **el identificador por el que se filtra debe salir del token y jamas
 * del query string**: si el cliente pudiera enviarlo, cualquier paciente leeria
 * las citas y los presupuestos de otro cambiando un parametro de la URL.
 *
 * SE COMPARTE DESDE EL PRIMER DIA, y eso se aparta de la regla que dejo escrita
 * `perfil-doctor.port.ts`: *«un puerto se comparte cuando hay un TERCER
 * consumidor, no al segundo»*. Aqui hay dos —Citas y Presupuestos— y aun asi va
 * directo a `shared`. Dos motivos:
 *
 *   1. La forma NO se esta inventando. Es el reflejo exacto de `PerfilDoctorPort`,
 *      que ya sirve a tres consumidores. El riesgo que la regla previene
 *      —abstraer moldeando sobre un unico caso— no aplica cuando el molde ya
 *      existe y esta probado.
 *   2. Esto decide **de quien son los datos que se devuelven**. Dos copias de un
 *      resolutor de doctor que divergen producen una atribucion equivocada; dos
 *      copias de este que divergen producen una fuga de datos clinicos entre
 *      pacientes. La duplicacion deliberada es asumible para una regla de
 *      atribucion y no lo es para una de aislamiento.
 *
 * Como en el puerto de doctores, lo que se comparte es la PREGUNTA. Que hacer
 * cuando no hay perfil lo decide cada caso de uso.
 */
export const PERFIL_PACIENTE_REPOSITORY = Symbol('PERFIL_PACIENTE_REPOSITORY');

export interface PerfilPacientePort {
  /**
   * Devuelve el `pacientes.id` de la cuenta indicada, o null si no tiene ficha.
   *
   * Null NO es un error: es la distincion ROL / PERFIL. Una cuenta con rol
   * PACIENTE puede existir antes de que recepcion le abra la ficha, y esa
   * persona simplemente no tiene todavia citas ni presupuestos. Quien decide
   * como tratarlo es el caso de uso, no el adaptador.
   */
  resolverPacienteIdPorUsuario(usuarioId: string): Promise<string | null>;
}
