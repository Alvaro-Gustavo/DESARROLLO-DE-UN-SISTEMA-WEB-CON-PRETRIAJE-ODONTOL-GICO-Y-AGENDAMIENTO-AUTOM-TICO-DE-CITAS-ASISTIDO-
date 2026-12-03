import { RolUsuario as RolUsuarioPrisma } from '@prisma/client';

import { RolUsuario } from './usuario.entity';

/**
 * Test de arquitectura: sincronia entre el enum del dominio y el de Prisma.
 *
 * Por que existe. El dominio declara su propio RolUsuario y NO importa el de
 * @prisma/client, a proposito: si lo importara, la capa de negocio dependeria
 * de un tipo generado por el ORM. El precio de esa independencia es que hay
 * dos definiciones del mismo concepto, y nada obliga a que coincidan.
 *
 * Que divergencia atrapa. Anadir un rol al schema.prisma y olvidarlo en el
 * dominio compila sin una sola queja. El fallo aparece mucho despues, en
 * PrismaUsuarioRepository.aDominio(), donde `RolUsuario[fila.rol]` devuelve
 * undefined para el rol nuevo: la entidad se construye con un rol indefinido y
 * las comprobaciones de autorizacion empiezan a decidir sobre la nada. Es un
 * fallo silencioso y en produccion; este test lo convierte en uno ruidoso y en
 * CI.
 *
 * Que NO cubre. La coincidencia entre el enum de Prisma y el tipo real de
 * PostgreSQL (rol_usuario): eso lo garantiza `prisma generate` contra el
 * schema, y el schema contra la base lo garantiza el estado de las
 * migraciones. Este test compara dos artefactos de TypeScript, no toca la
 * base de datos.
 *
 * Nota sobre el enum de Prisma: el cliente generado lo exporta como objeto
 * constante, no como enum de TypeScript, asi que Object.keys/values operan
 * sobre el igual que sobre el del dominio.
 */
describe('Sincronia del enum RolUsuario entre dominio y Prisma', () => {
  const clavesDominio = Object.keys(RolUsuario).sort();
  const clavesPrisma = Object.keys(RolUsuarioPrisma).sort();
  const valoresDominio = Object.values(RolUsuario).sort();
  const valoresPrisma = Object.values(RolUsuarioPrisma).sort();

  /**
   * Guarda contra un falso verde: si ambas colecciones quedaran vacias —por un
   * import roto o un cliente sin generar— las comparaciones de abajo pasarian
   * sin comparar nada.
   */
  it('ambos enums declaran al menos un rol', () => {
    expect(clavesDominio.length).toBeGreaterThan(0);
    expect(clavesPrisma.length).toBeGreaterThan(0);
  });

  it('declaran exactamente las mismas claves', () => {
    expect(clavesDominio).toEqual(clavesPrisma);
  });

  it('declaran exactamente los mismos valores', () => {
    expect(valoresDominio).toEqual(valoresPrisma);
  });

  /**
   * En el enum del dominio cada clave es identica a su valor. De eso depende
   * el mapeo `RolUsuario[fila.rol]` del repositorio: recibe el valor que viene
   * de la base y lo usa como clave. Si alguien escribiera
   * `ODONTOLOGO = 'DENTISTA'`, los dos tests anteriores seguirian en verde
   * —las claves cuadran con Prisma— y el mapeo devolveria undefined igual.
   */
  it('en el dominio cada clave coincide con su valor', () => {
    for (const [clave, valor] of Object.entries(RolUsuario)) {
      expect(valor).toBe(clave);
    }
  });
});
