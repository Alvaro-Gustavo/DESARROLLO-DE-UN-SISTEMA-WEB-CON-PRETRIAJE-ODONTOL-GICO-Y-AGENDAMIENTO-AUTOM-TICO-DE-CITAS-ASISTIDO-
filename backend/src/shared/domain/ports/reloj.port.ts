export const RELOJ = Symbol('RELOJ');

/**
 * El tiempo como dependencia explicita, no como efecto global.
 *
 * Sin esto, probar el bloqueo por intentos fallidos exigiria esperar 15 minutos
 * reales o parchear Date globalmente. Con el puerto, el test inyecta un reloj fijo.
 *
 * POR QUE VIVE EN shared/ Y NO EN auth/. Nacio dentro del modulo de
 * autenticacion, que fue el primero en necesitarlo, y AuthModule acabo
 * exportandolo para que PacientesModule pudiera usarlo. Eso dejaba a dos modulos
 * de negocio importando el modulo de identidad por una razon que no tiene nada
 * que ver con identificar a nadie: el reloj no es un concepto de autenticacion.
 *
 * La condicion para moverlo quedo escrita cuando aparecio la arruga —"cuando un
 * tercer modulo lo pida"— y Presupuestos es ese tercero: necesita saber la hora
 * para decidir si un presupuesto esta vencido. Mantenerlo en auth/ habria
 * obligado al modulo de facturacion a importar el de login.
 */
export interface RelojPort {
  ahora(): Date;
}
