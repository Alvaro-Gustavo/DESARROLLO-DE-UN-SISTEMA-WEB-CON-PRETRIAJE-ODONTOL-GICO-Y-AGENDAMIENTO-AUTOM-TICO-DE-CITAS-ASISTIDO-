import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import {
  ROLES_CON_ACCESO_AL_CATALOGO,
  puedeConsultarFaq,
  puedeGestionarCatalogo,
  puedeLeerCatalogo,
  veSoloLoOfertable,
} from './visibilidad';

/*
  PRUEBAS DE LOS CUATRO PREDICADOS DE VISIBILIDAD DEL CATALOGO.

  Existen por un fallo concreto del cierre de la fase 4: la FAQ con LLM compartia
  predicado con el listado, y abrir el listado al rol PACIENTE —para que pudiera
  elegir tratamiento al reservar— lo autorizo tambien en la FAQ. El endpoint no se
  expuso, porque su `@Roles` sigue siendo de personal y el guard cierra primero,
  pero la segunda capa de ASVS V4.1.3 dejo de respaldarlo.

  Un predicado de autorizacion sin prueba es una linea que alguien cambia con la
  mejor intencion. Estas pruebas no comprueban que el codigo haga lo que dice:
  comprueban que CUATRO conjuntos distintos sigan siendo distintos.
*/

const como = (rol: RolUsuario): Solicitante => ({
  usuarioId: '11111111-1111-4111-8111-111111111111',
  rol,
});

const TODOS_LOS_ROLES = Object.values(RolUsuario);

describe('puedeLeerCatalogo — quien ve los tratamientos', () => {
  it.each([
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
    RolUsuario.PACIENTE,
  ])('%s puede leer el catalogo', (rol) => {
    expect(puedeLeerCatalogo(como(rol))).toBe(true);
  });

  /*
    EL PACIENTE ENTRO EN EL CIERRE DE LA FASE 4, y la nota de alcance de este
    modulo lo habia prescrito: «cuando se abra el autoservicio, este endpoint,
    filtrado a activo = true, deberia ser el primero en abrirse».
  */
  it('el conjunto declarado y el predicado no pueden divergir', () => {
    for (const rol of TODOS_LOS_ROLES) {
      expect(puedeLeerCatalogo(como(rol))).toBe(
        ROLES_CON_ACCESO_AL_CATALOGO.includes(rol),
      );
    }
  });
});

describe('veSoloLoOfertable — el paciente no ve lo retirado', () => {
  it('el paciente solo ve lo ofertable', () => {
    expect(veSoloLoOfertable(como(RolUsuario.PACIENTE))).toBe(true);
  });

  /*
    EL PERSONAL SIGUE VIENDO LO RETIRADO, y hace falta: un odontologo necesita
    encontrar un tratamiento que dio de baja para reactivarlo. Sin esto acabaria
    creando un duplicado con el nombre ligeramente cambiado, que es justo lo que la
    clave unica por (doctor, nombre) no puede evitar.
  */
  it.each([
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
  ])('%s ve tambien lo retirado', (rol) => {
    expect(veSoloLoOfertable(como(rol))).toBe(false);
  });
});

describe('puedeConsultarFaq — mas restrictivo que el catalogo, a proposito', () => {
  /*
    LA PRUEBA QUE IMPIDE QUE LOS DOS PREDICADOS SE VUELVAN A FUNDIR.

    Cada llamada a la FAQ invoca un modelo de lenguaje —cuesta dinero real— y la
    pregunta del usuario entra en su contexto, que es superficie de inyeccion de
    prompt. Que entre desde una cuenta de personal, trazable e interna, no es lo
    mismo que desde cualquier cuenta de paciente.

    El paciente no pierde la informacion: `GET /tipos-tratamiento` le da el
    catalogo con precios y duraciones. Lo que no tiene es el atajo conversacional.
  */
  it('un PACIENTE NO consulta la FAQ, aunque SI lea el catalogo', () => {
    const paciente = como(RolUsuario.PACIENTE);

    expect(puedeLeerCatalogo(paciente)).toBe(true);
    expect(puedeConsultarFaq(paciente)).toBe(false);
  });

  it.each([
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
  ])('%s si consulta la FAQ', (rol) => {
    expect(puedeConsultarFaq(como(rol))).toBe(true);
  });

  /*
    LA RELACION ENTRE LOS DOS CONJUNTOS, FIJADA COMO INVARIANTE.

    Quien consulta la FAQ tiene que poder leer el catalogo —la FAQ responde SOBRE
    el catalogo, asi que lo contrario seria incoherente— pero no al reves. Esta
    prueba falla tanto si alguien abre la FAQ de mas como si cierra el catalogo de
    menos.
  */
  it('el conjunto de la FAQ es un subconjunto ESTRICTO del del catalogo', () => {
    const conFaq = TODOS_LOS_ROLES.filter((rol) =>
      puedeConsultarFaq(como(rol)),
    );
    const conCatalogo = TODOS_LOS_ROLES.filter((rol) =>
      puedeLeerCatalogo(como(rol)),
    );

    // Subconjunto: todo el que consulta la FAQ lee el catalogo.
    for (const rol of conFaq) {
      expect(conCatalogo).toContain(rol);
    }

    // Y estricto: hay al menos un rol que lee el catalogo sin consultar la FAQ.
    expect(conCatalogo.length).toBeGreaterThan(conFaq.length);
  });
});

describe('puedeGestionarCatalogo — solo el odontologo escribe', () => {
  it('solo ODONTOLOGO gestiona', () => {
    expect(puedeGestionarCatalogo(como(RolUsuario.ODONTOLOGO))).toBe(true);
  });

  /*
    SUPERADMIN QUEDA FUERA, igual que en la emision de presupuestos y la firma de
    fichas. Publicar un tratamiento es decidir que se ofrece, cuanto dura y cuanto
    cuesta: un juicio clinico y comercial a la vez. Un administrador que pudiera
    hacerlo generaria oferta sin responsable profesional detras.
  */
  it.each([
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.PACIENTE,
  ])('%s NO gestiona el catalogo', (rol) => {
    expect(puedeGestionarCatalogo(como(rol))).toBe(false);
  });

  /*
    ABRIR LA LECTURA NO ABRIO LA ESCRITURA. Es el tipo de regresion que un @Roles
    mal copiado produce sin que nada mas falle, y la fase 4 toco precisamente la
    lectura de este modulo.
  */
  it('ningun rol nuevo de lectura obtuvo escritura', () => {
    for (const rol of ROLES_CON_ACCESO_AL_CATALOGO) {
      if (rol !== RolUsuario.ODONTOLOGO) {
        expect(puedeGestionarCatalogo(como(rol))).toBe(false);
      }
    }
  });
});
