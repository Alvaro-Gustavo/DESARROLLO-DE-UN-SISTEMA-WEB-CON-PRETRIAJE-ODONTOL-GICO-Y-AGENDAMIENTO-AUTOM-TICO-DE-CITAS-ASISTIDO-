import { CLINICA, MODULOS_POR_ROL, NOMBRE_DE_ROL } from './clinica';

/**
 * Contenido del portal de inicio.
 *
 * Es texto estatico, pero tiene dos invariantes que se rompen en silencio: un
 * rol nuevo sin modulo dejaria a su usuario sin tarjeta resaltada, y un
 * telefono mal escrito en `tel:` haria que el movil marcara otro numero.
 */
describe('MODULOS_POR_ROL', () => {
  it('describe cada rol exactamente una vez', () => {
    const roles = MODULOS_POR_ROL.map((modulo) => modulo.rol).sort();
    expect(roles).toEqual(Object.keys(NOMBRE_DE_ROL).sort());
  });
});

describe('CLINICA.telefonos', () => {
  it('enlaza el mismo numero que muestra, con prefijo de Bolivia', () => {
    for (const telefono of CLINICA.telefonos) {
      const digitos = telefono.visible.replace(/\D/g, '');
      expect(telefono.enlace).toBe(`tel:+591${digitos}`);
    }
  });
});
