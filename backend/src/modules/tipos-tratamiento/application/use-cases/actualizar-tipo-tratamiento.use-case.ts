import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import {
  CambiosDeTipoTratamiento,
  TipoTratamiento,
} from '../../domain/entities/tipo-tratamiento.entity';
import {
  CatalogoAjenoNoPermitidoError,
  GestionDeCatalogoNoPermitidaError,
  TipoTratamientoNoEncontradoError,
} from '../../domain/errors/tipos-tratamiento.errors';
import {
  TIPO_TRATAMIENTO_REPOSITORY,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import { DuracionTratamiento } from '../../domain/value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from '../../domain/value-objects/nombre-tratamiento.vo';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeGestionarCatalogo } from '../visibilidad';

export interface ActualizarTipoTratamientoComando {
  readonly nombre?: string;
  /** Cadena decimal, por la misma razon que en el alta. */
  readonly precioBase?: string;
  readonly duracionMinutos?: number;
  readonly descripcion?: string | null;
  /**
   * El flag de baja logica. `false` retira el tratamiento de la oferta; `true`
   * lo devuelve a ella.
   *
   * ES LA ALTERNATIVA AL BORRADO, no un campo mas. Ver la nota de la clase.
   */
  readonly activo?: boolean;
}

/**
 * Actualizacion y baja logica de un tratamiento del catalogo propio.
 *
 * UN SOLO CASO DE USO PARA EDITAR Y PARA DESACTIVAR, y no dos. La razon es que
 * `activo` no es un estado aparte con su propia maquina: es un campo mas de la
 * fila, con la misma regla de autorizacion que el precio o la duracion —solo su
 * dueño— y la misma forma de persistirse. Separarlos en `PATCH /:id` y
 * `DELETE /:id` habria sugerido que desactivar es borrar, que es exactamente la
 * confusion que este modulo evita.
 *
 * NO EXISTE BORRADO FISICO, y no por comodidad. `citas.tipo_tratamiento_id` y
 * `presupuesto_items.tipo_tratamiento_id` referencian esta tabla con ON DELETE
 * RESTRICT: un tratamiento ya usado no se puede borrar, y uno recien creado si.
 * Es decir, el borrado funcionaria A VECES, que es la peor garantia posible —el
 * doctor no podria predecir si "eliminar" va a funcionar—. Con `activo` la regla
 * es una sola y siempre la misma, y el historico conserva que se ofrecio, a que
 * precio y durante cuanto tiempo.
 *
 * DOS COMPROBACIONES DE AUTORIZACION, no una:
 *
 *   1. ¿Este ROL gestiona catalogos?  -> puedeGestionarCatalogo
 *   2. ¿Gestiona ESTE catalogo?       -> TipoTratamiento.esDelDoctor
 *
 * La primera la sabe RolesGuard; la segunda exige cargar el recurso y compararlo
 * con el perfil del token, y eso ya es logica de negocio (ASVS V4.1.3). Sin la
 * segunda, cualquier odontologo podria cambiarle el precio a un colega.
 */
@Injectable()
export class ActualizarTipoTratamientoUseCase {
  constructor(
    @Inject(TIPO_TRATAMIENTO_REPOSITORY)
    private readonly tipos: TipoTratamientoRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    id: string,
    comando: ActualizarTipoTratamientoComando,
    solicitante: Solicitante,
  ): Promise<TipoTratamiento> {
    if (!puedeGestionarCatalogo(solicitante)) {
      throw new GestionDeCatalogoNoPermitidaError();
    }

    const tipo = await this.tipos.buscarPorId(id);

    if (tipo === null) {
      throw new TipoTratamientoNoEncontradoError();
    }

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    // 403 y no 404, al contrario que el resto de rechazos de acceso del sistema:
    // el listado del catalogo esta abierto a todo el personal, asi que este
    // solicitante YA PUEDE VER este tratamiento. Un 404 no ocultaria nada que no
    // sepa y le haria creer que el recurso desaparecio.
    if (!tipo.esDelDoctor(doctorId)) {
      throw new CatalogoAjenoNoPermitidoError();
    }

    // Los value objects validan cada campo que SI llego. Los ausentes no se
    // tocan: `undefined` significa "no lo cambies", no "ponlo a su valor por
    // defecto". La entidad lanza ActualizacionVaciaError si no llego ninguno.
    const cambios: CambiosDeTipoTratamiento = {
      nombre:
        comando.nombre === undefined
          ? undefined
          : NombreTratamiento.crear(comando.nombre),
      precioBase:
        comando.precioBase === undefined
          ? undefined
          : Dinero.desdeCadenaDecimal(comando.precioBase),
      duracion:
        comando.duracionMinutos === undefined
          ? undefined
          : DuracionTratamiento.crear(comando.duracionMinutos),
      descripcion: comando.descripcion,
      activo: comando.activo,
    };

    const actualizado = tipo.actualizar(cambios);

    if (actualizado === tipo) {
      // `actualizar` devuelve la misma instancia cuando ningun valor cambia
      // —desactivar lo ya inactivo, reenviar el mismo precio—. Escribir seria un
      // UPDATE sin efecto, y ademas podria chocar con la clave unica al
      // reescribir el mismo nombre. Mismo criterio que en Citas y Presupuestos.
      return tipo;
    }

    return this.tipos.actualizar(actualizado);
  }
}
