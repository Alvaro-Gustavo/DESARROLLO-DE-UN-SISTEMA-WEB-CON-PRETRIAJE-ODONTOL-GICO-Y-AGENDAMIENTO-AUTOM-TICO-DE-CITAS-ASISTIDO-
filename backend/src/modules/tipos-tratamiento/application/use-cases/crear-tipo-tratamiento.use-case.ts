import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import {
  TipoTratamiento,
  normalizarDescripcion,
} from '../../domain/entities/tipo-tratamiento.entity';
import { GestionDeCatalogoNoPermitidaError } from '../../domain/errors/tipos-tratamiento.errors';
import {
  TIPO_TRATAMIENTO_REPOSITORY,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import { DuracionTratamiento } from '../../domain/value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from '../../domain/value-objects/nombre-tratamiento.vo';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeGestionarCatalogo } from '../visibilidad';

export interface CrearTipoTratamientoComando {
  readonly nombre: string;
  /**
   * Importe como CADENA decimal ('150.00'), no como numero.
   *
   * Si llegara como numero JSON, `JSON.parse` ya lo habria convertido a flotante
   * IEEE 754 antes de que ninguna validacion pudiera opinar. Recibirlo como
   * texto conserva exactamente los digitos que escribio el cliente hasta que
   * `Dinero` los pasa a centavos enteros. Es la misma decision que en
   * Presupuestos, y aqui importa igual: este precio es el que despues se copia
   * en las lineas de un presupuesto.
   */
  readonly precioBase: string;
  readonly duracionMinutos: number;
  readonly descripcion?: string | null;
}

/**
 * Alta de un tratamiento en el catalogo propio del odontologo.
 *
 * `doctorId` NO ESTA EN EL COMANDO: se resuelve desde el token. Es la salvaguarda
 * central del modulo. Si el cliente pudiera enviarlo, cualquier odontologo
 * —o cualquiera con permiso de escritura— podria publicar tratamientos y precios
 * en el catalogo de un colega, que despues apareceran en las citas y presupuestos
 * de ese colega como si los hubiera fijado el. Es el mismo argumento que saco
 * `creadoPor` del cuerpo en Citas y `doctorId` en Fichas Clinicas y Presupuestos.
 *
 * `activo` TAMPOCO ESTA, y es igual de deliberado: todo tratamiento nace activo
 * por el DEFAULT de la columna. Crear uno ya desactivado no significa nada —seria
 * una fila que no se ofrece y que nadie pidio— y aceptarlo solo abriria un estado
 * inicial mas que probar.
 *
 * LA UNICIDAD NO SE COMPRUEBA AQUI, se delega a `@@unique([doctorId, nombre])`.
 * Un SELECT previo dejaria una ventana TOCTOU entre la comprobacion y el INSERT;
 * la restriccion del motor es atomica. El adaptador traduce el 23505 a
 * NombreDeTratamientoDuplicadoError.
 */
@Injectable()
export class CrearTipoTratamientoUseCase {
  constructor(
    @Inject(TIPO_TRATAMIENTO_REPOSITORY)
    private readonly tipos: TipoTratamientoRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    comando: CrearTipoTratamientoComando,
    solicitante: Solicitante,
  ): Promise<TipoTratamiento> {
    // Defensa en profundidad: RolesGuard ya restringe el endpoint a ODONTOLOGO.
    // Se repite aqui porque la autorizacion a nivel de recurso es logica de
    // negocio y debe sostenerse aunque manana se reetiquete el controlador
    // (ASVS V4.1.3).
    if (!puedeGestionarCatalogo(solicitante)) {
      throw new GestionDeCatalogoNoPermitidaError();
    }

    // Los value objects validan ANTES de tocar la base, sobre los datos sueltos:
    // `id` lo genera el motor, asi que cuando existiria una entidad que validar
    // la fila ya estaria escrita. Mismo criterio que Presupuesto.exigirItems.
    const nombre = NombreTratamiento.crear(comando.nombre);
    const precioBase = Dinero.desdeCadenaDecimal(comando.precioBase);
    const duracion = DuracionTratamiento.crear(comando.duracionMinutos);

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    const descripcion = normalizarDescripcion(comando.descripcion);

    return this.tipos.crear({
      doctorId,
      nombre,
      precioBase,
      duracion,
      descripcion,
    });
  }
}
