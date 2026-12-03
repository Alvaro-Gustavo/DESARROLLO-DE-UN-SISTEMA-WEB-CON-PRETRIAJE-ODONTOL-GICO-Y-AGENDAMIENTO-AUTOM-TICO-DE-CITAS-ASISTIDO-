import { Logger } from '@nestjs/common';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import type { PerfilDoctorPort } from '../../../../shared/domain/ports/perfil-doctor.port';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import type {
  LlmPort,
  PeticionEstructurada,
} from '../../../ia/domain/ports/llm.port';
import { CategoriaPii } from '../../../ia/domain/sanitizador-pii';
import { TipoTratamiento } from '../../domain/entities/tipo-tratamiento.entity';
import {
  DoctorDelCatalogoNoIndicadoError,
  TipoTratamientoNoEncontradoError,
} from '../../domain/errors/tipos-tratamiento.errors';
import type { TipoTratamientoRepositoryPort } from '../../domain/ports/tipo-tratamiento.repository.port';
import { DuracionTratamiento } from '../../domain/value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from '../../domain/value-objects/nombre-tratamiento.vo';
import { ResponderFaqTratamientosUseCase } from './responder-faq-tratamientos.use-case';

/**
 * La garantia que mas se prueba aqui: **el modelo no produce ni un solo importe**.
 * Elige lineas del catalogo; los precios salen de las entidades reales.
 */
describe('ResponderFaqTratamientosUseCase', () => {
  const DOCTOR_ID = '22222222-2222-4222-8222-222222222222';
  const OTRO_DOCTOR = '33333333-3333-4333-8333-333333333333';

  const SIN_REDACCIONES: Record<CategoriaPii, number> = {
    EMAIL: 0,
    TELEFONO: 0,
    DOCUMENTO: 0,
    URL: 0,
    FECHA: 0,
  };

  const RECEPCION: Solicitante = {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    rol: RolUsuario.RECEPCIONISTA,
  };
  const ODONTOLOGO: Solicitante = {
    usuarioId: '44444444-4444-4444-8444-444444444444',
    rol: RolUsuario.ODONTOLOGO,
  };

  const tratamiento = (
    id: string,
    nombre: string,
    precio: string,
    minutos: number,
  ): TipoTratamiento =>
    TipoTratamiento.reconstituir({
      id,
      doctorId: DOCTOR_ID,
      nombre: NombreTratamiento.crear(nombre),
      precioBase: Dinero.desdeCadenaDecimal(precio),
      duracion: DuracionTratamiento.crear(minutos),
      activo: true,
    });

  const CATALOGO = [
    tratamiento('55555555-5555-4555-8555-555555555551', 'Limpieza dental', '150.00', 30),
    tratamiento('55555555-5555-4555-8555-555555555552', 'Endodoncia', '450.50', 90),
    tratamiento('55555555-5555-4555-8555-555555555553', 'Corona de porcelana', '1200.00', 60),
  ];

  let enviado: PeticionEstructurada | undefined;
  let criteriosUsados: unknown;

  function repositorio(
    items: readonly TipoTratamiento[] = CATALOGO,
    total?: number,
  ): TipoTratamientoRepositoryPort {
    return {
      crear: () => Promise.reject(new Error('no deberia llamarse')),
      buscarPorId: () => Promise.resolve(null),
      actualizar: () => Promise.reject(new Error('no deberia llamarse')),
      actualizarImagen: () => Promise.reject(new Error('no deberia llamarse')),
      listar: (criterios): Promise<PaginaDe<TipoTratamiento>> => {
        criteriosUsados = criterios;
        return Promise.resolve({
          items: [...items],
          total: total ?? items.length,
          pagina: 1,
          tamanoPagina: 60,
        });
      },
    };
  }

  function llm(datos: Record<string, unknown>): LlmPort {
    return {
      identificadorModelo: 'gemini-3.1-flash-lite',
      completarEstructurado: (peticion) => {
        enviado = peticion;
        return Promise.resolve({
          datos,
          modelo: 'gemini-3.1-flash-lite',
          redacciones: SIN_REDACCIONES,
          huboRedacciones: false,
        });
      },
    };
  }

  const perfiles = (doctorId: string | null): PerfilDoctorPort => ({
    resolverDoctorIdPorUsuario: () => Promise.resolve(doctorId),
  });

  const SALIDA_OK = {
    indicesRelevantes: [1],
    respuesta:
      'La endodoncia trata el interior de la pieza cuando el nervio esta afectado. Consulte el detalle adjunto.',
    hayRespuesta: true,
  };

  function caso(
    datos: Record<string, unknown> = SALIDA_OK,
    items: readonly TipoTratamiento[] = CATALOGO,
    doctorPropio: string | null = DOCTOR_ID,
    total?: number,
  ) {
    return new ResponderFaqTratamientosUseCase(
      llm(datos),
      repositorio(items, total),
      perfiles(doctorPropio),
    );
  }

  beforeEach(() => {
    enviado = undefined;
    criteriosUsados = undefined;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('recuperacion: el contexto acotado', () => {
    it('pide SOLO el catalogo activo del doctor indicado', async () => {
      await caso().ejecutar(
        { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      expect(criteriosUsados).toMatchObject({
        doctorId: DOCTOR_ID,
        // Lo retirado no se oferta: responder con ello prometeria algo que la
        // clinica ya no hace.
        activo: true,
        pagina: 1,
      });
    });

    it('inyecta el catalogo numerado, con precios exactos, junto a la pregunta', async () => {
      await caso().ejecutar(
        { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      const texto = enviado?.textoUsuario ?? '';

      expect(texto).toContain('0. Limpieza dental');
      expect(texto).toContain('1. Endodoncia');
      // Cadena decimal del VO Dinero, no un flotante.
      expect(texto).toContain('450.50');
      expect(texto).toContain('cuanto cuesta una endodoncia');
    });

    it('no llama al modelo si el catalogo esta vacio', async () => {
      const resultado = await caso(SALIDA_OK, []).ejecutar(
        { pregunta: 'cuanto cuesta una limpieza', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      // Un contexto vacio solo puede producir una respuesta inventada o una
      // negativa, y la negativa se sabe dar aqui sin pagar una llamada.
      expect(enviado).toBeUndefined();
      expect(resultado.hayRespuesta).toBe(false);
      expect(resultado.tratamientos).toEqual([]);
    });
  });

  describe('los precios NO pasan por el modelo', () => {
    it('devuelve las entidades reales del catalogo, no lo que dijo el modelo', async () => {
      const resultado = await caso().ejecutar(
        { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      expect(resultado.tratamientos).toHaveLength(1);
      // Identidad, no igualdad: es exactamente el objeto que vino del repositorio.
      expect(resultado.tratamientos[0]).toBe(CATALOGO[1]);
      expect(resultado.tratamientos[0].precioBase.aCadenaDecimal()).toBe('450.50');
    });

    it('rechaza una respuesta en prosa que contenga cifras', async () => {
      /*
        Es la defensa central de esta funcion. Un modelo que escribe "450 Bs" lo
        esta GENERANDO aunque lo tenga delante, y un digito cambiado convierte
        esto en una oferta comercial falsa de la clinica.
      */
      await expect(
        caso({
          indicesRelevantes: [1],
          respuesta: 'La endodoncia cuesta 450 Bs y dura 90 minutos.',
          hayRespuesta: true,
        }).ejecutar(
          { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
          RECEPCION,
        ),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });

    it('rechaza cualquier digito, tambien un numero de sesiones', async () => {
      await expect(
        caso({
          indicesRelevantes: [1],
          respuesta: 'Suele requerir 2 sesiones.',
          hayRespuesta: true,
        }).ejecutar(
          { pregunta: 'cuantas sesiones lleva una endodoncia', doctorId: DOCTOR_ID },
          RECEPCION,
        ),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });
  });

  describe('indices fuera del catalogo', () => {
    it('descarta el indice inexistente y lo informa', async () => {
      const resultado = await caso({
        indicesRelevantes: [1, 7],
        respuesta: 'Consulte el detalle adjunto.',
        hayRespuesta: true,
      }).ejecutar(
        { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      expect(resultado.tratamientos).toHaveLength(1);
      expect(resultado.indicesDescartados).toEqual([7]);
    });

    it('no ajusta un indice fuera de rango al mas cercano', async () => {
      const resultado = await caso({
        indicesRelevantes: [3],
        respuesta: 'Consulte el detalle adjunto.',
        hayRespuesta: true,
      }).ejecutar(
        { pregunta: 'cuanto cuesta una corona', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      // Ajustar 3 a 2 devolveria el precio de un tratamiento distinto del que
      // se pregunto, y nadie podria notarlo.
      expect(resultado.tratamientos).toEqual([]);
      expect(resultado.indicesDescartados).toEqual([3]);
    });

    it('rechaza indices negativos', async () => {
      const resultado = await caso({
        indicesRelevantes: [-1, 0],
        respuesta: 'Consulte el detalle adjunto.',
        hayRespuesta: true,
      }).ejecutar(
        { pregunta: 'cuanto cuesta una limpieza', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      expect(resultado.indicesDescartados).toEqual([-1]);
      expect(resultado.tratamientos).toHaveLength(1);
    });

    it('colapsa el mismo indice repetido', async () => {
      const resultado = await caso({
        indicesRelevantes: [0, 0, 0],
        respuesta: 'Consulte el detalle adjunto.',
        hayRespuesta: true,
      }).ejecutar(
        { pregunta: 'cuanto cuesta una limpieza', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      expect(resultado.tratamientos).toHaveLength(1);
    });
  });

  describe('coherencia de la respuesta', () => {
    it('no afirma tener respuesta si no quedo ningun tratamiento', async () => {
      const resultado = await caso({
        indicesRelevantes: [99],
        respuesta: 'Puedo ayudarle con eso.',
        hayRespuesta: true,
      }).ejecutar(
        { pregunta: 'hacen implantes dentales', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      // Una afirmacion sin tratamientos detras es la respuesta plausible y
      // vacia que esta funcion existe para evitar. La coherencia la decide el
      // caso de uso, no el modelo.
      expect(resultado.hayRespuesta).toBe(false);
    });

    it('respeta una negativa honesta del modelo', async () => {
      const resultado = await caso({
        indicesRelevantes: [],
        respuesta: 'El catalogo de este odontologo no incluye ese tratamiento.',
        hayRespuesta: false,
      }).ejecutar(
        { pregunta: 'hacen ortodoncia invisible', doctorId: DOCTOR_ID },
        RECEPCION,
      );

      expect(resultado.hayRespuesta).toBe(false);
      expect(resultado.tratamientos).toEqual([]);
    });

    it('rechaza una salida con un campo no declarado', async () => {
      await expect(
        caso({
          indicesRelevantes: [0],
          respuesta: 'Consulte el detalle.',
          hayRespuesta: true,
          precioEstimado: 'unos quinientos bolivianos',
        }).ejecutar(
          { pregunta: 'cuanto cuesta una limpieza', doctorId: DOCTOR_ID },
          RECEPCION,
        ),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });
  });

  describe('de que doctor es el catalogo', () => {
    it('un odontologo sin doctorId consulta el suyo', async () => {
      const resultado = await caso().ejecutar(
        { pregunta: 'cuanto cuesta una endodoncia' },
        ODONTOLOGO,
      );

      expect(resultado.doctorId).toBe(DOCTOR_ID);
      expect(criteriosUsados).toMatchObject({ doctorId: DOCTOR_ID });
    });

    it('recepcion DEBE indicar de quien: no hay catalogo de la clinica', async () => {
      /*
        `@@unique([doctorId, nombre])` significa que "cuanto cuesta una
        endodoncia" tiene tantas respuestas como odontologos la ofrezcan.
        Elegir uno por el usuario seria inventar la respuesta.
      */
      await expect(
        caso().ejecutar({ pregunta: 'cuanto cuesta una endodoncia' }, RECEPCION),
      ).rejects.toThrow(DoctorDelCatalogoNoIndicadoError);
    });

    it('un odontologo sin perfil dado de alta tampoco puede omitirlo', async () => {
      await expect(
        caso(SALIDA_OK, CATALOGO, null).ejecutar(
          { pregunta: 'cuanto cuesta una endodoncia' },
          ODONTOLOGO,
        ),
      ).rejects.toThrow(DoctorDelCatalogoNoIndicadoError);
    });

    it('recepcion puede consultar el catalogo de cualquier doctor', async () => {
      const resultado = await caso().ejecutar(
        { pregunta: 'cuanto cuesta una endodoncia', doctorId: OTRO_DOCTOR },
        RECEPCION,
      );

      // El aislamiento entre odontologos es de ESCRITURA, no de lectura.
      expect(resultado.doctorId).toBe(OTRO_DOCTOR);
    });
  });

  describe('autorizacion', () => {
    /*
      REGRESION DE UN FALLO REAL DEL CIERRE DE LA FASE 4.

      Esta FAQ compartia predicado con el listado del catalogo
      (`puedeLeerCatalogo`). Al abrir el catalogo al rol PACIENTE —para que pudiera
      elegir tratamiento al reservar— el rol quedo autorizado tambien aqui. El
      endpoint no se expuso, porque su `@Roles` sigue siendo de personal, pero la
      segunda capa de ASVS V4.1.3 dejo de respaldarlo: si alguien reetiquetara el
      controlador, el paciente entraria.

      Ahora usa `puedeConsultarFaq`, que es mas restrictivo a proposito: cada
      llamada invoca un LLM —cuesta dinero— y la pregunta entra en su contexto.
      Esta prueba es lo que impide que los dos predicados se vuelvan a fundir.
    */
    it('un PACIENTE no accede: para el, el catalogo no existe', async () => {
      await expect(
        caso().ejecutar(
          { pregunta: 'cuanto cuesta una limpieza', doctorId: DOCTOR_ID },
          { usuarioId: RECEPCION.usuarioId, rol: RolUsuario.PACIENTE },
        ),
      ).rejects.toThrow(TipoTratamientoNoEncontradoError);
    });

    it('rechaza ANTES de llamar al modelo', async () => {
      await expect(
        caso().ejecutar(
          { pregunta: 'cuanto cuesta una limpieza', doctorId: DOCTOR_ID },
          { usuarioId: RECEPCION.usuarioId, rol: RolUsuario.PACIENTE },
        ),
      ).rejects.toThrow(TipoTratamientoNoEncontradoError);

      expect(enviado).toBeUndefined();
    });
  });

  it('declara cuantas lineas del catalogo vio el modelo', async () => {
    const resultado = await caso(SALIDA_OK, CATALOGO, DOCTOR_ID, 80).ejecutar(
      { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
      RECEPCION,
    );

    // El catalogo real tiene 80 activos pero solo se enviaron 3: quien lea la
    // respuesta debe poder saber sobre que se construyo.
    expect(resultado.tratamientosEnContexto).toBe(3);
  });

  it('registra la procedencia del resultado', async () => {
    const resultado = await caso().ejecutar(
      { pregunta: 'cuanto cuesta una endodoncia', doctorId: DOCTOR_ID },
      RECEPCION,
    );

    expect(resultado.modelo).toBe('gemini-3.1-flash-lite');
    expect(resultado.versionPrompt).toBe('faq-v1');
  });
});
