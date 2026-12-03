import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { TipoTratamiento } from '../../domain/entities/tipo-tratamiento.entity';
import { TipoTratamientoNoEncontradoError } from '../../domain/errors/tipos-tratamiento.errors';
import {
  TIPO_TRATAMIENTO_REPOSITORY,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import { puedeLeerCatalogo, veSoloLoOfertable } from '../visibilidad';

export interface ListarTiposTratamientoComando {
  readonly doctorId?: string;
  readonly activo?: boolean;
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Listado del catalogo, paginado y filtrable por doctor y por estado.
 *
 * ABIERTO A TODO EL PERSONAL CLINICO Y ADMINISTRATIVO, sin acotar por doctor. Es
 * la asimetria caracteristica del modulo y conviene entenderla: el aislamiento
 * entre los tres odontologos es de ESCRITURA, no de lectura. Recepcion agenda
 * con los tres y necesita el catalogo completo para reservar la franja correcta
 * y cobrar el importe correcto; un odontologo consulta el ajeno para derivar un
 * paciente con conocimiento de causa. Lo que nadie puede es publicar o modificar
 * en el catalogo de otro, y de eso se ocupan los casos de uso de escritura.
 *
 * Un tratamiento del catalogo dice "ofrezco esto, dura esto y cuesta esto". No
 * dice que se le hizo a ningun paciente, asi que no hay dato clinico que
 * proteger. Por eso el criterio es mas laxo que el del historial clinico sin
 * contradecirlo.
 *
 * `activo` TIENE TRES ESTADOS, no dos: `true` devuelve solo lo ofertable —lo que
 * quiere quien va a agendar—, `false` solo lo retirado, y omitirlo devuelve
 * todo. El tercero no es un lujo: sin el, un doctor no tiene forma de encontrar
 * un tratamiento que dio de baja para reactivarlo, y acabaria creando un
 * duplicado con el nombre ligeramente cambiado, que es justo lo que la clave
 * unica no puede evitar.
 *
 * SE DEVUELVE UN 404 Y NO UN 403 cuando el rol no tiene acceso, siguiendo al
 * resto de listados del sistema.
 *
 * EL PACIENTE ENTRO EN EL CIERRE DE LA FASE 4, y no ve lo mismo que el personal:
 * se le IMPONE `activo = true`, descartando lo que pida en el query string. Es la
 * misma doctrina de `ListarCitasUseCase`, que impone el `pacienteId` del token en
 * vez de confiar en el filtro recibido, y aqui la consecuencia de no hacerlo
 * seria concreta: el paciente podria pedir `?activo=false`, elegir un tratamiento
 * retirado y producir una reserva que recepcion no podria cobrar, porque ese
 * tratamiento ya no se ofrece.
 *
 * SE IMPONE, NO SE RECHAZA, al contrario que en `AgendarCitaUseCase` —donde un
 * `pacienteId` ajeno da 403—. La diferencia es la de siempre: imponer en una
 * LECTURA solo estrecha lo que se devuelve, y nadie se lleva una sorpresa; imponer
 * en una ESCRITURA crearia algo distinto de lo pedido.
 */
@Injectable()
export class ListarTiposTratamientoUseCase {
  constructor(
    @Inject(TIPO_TRATAMIENTO_REPOSITORY)
    private readonly tipos: TipoTratamientoRepositoryPort,
  ) {}

  async ejecutar(
    comando: ListarTiposTratamientoComando,
    solicitante: Solicitante,
  ): Promise<PaginaDe<TipoTratamiento>> {
    if (!puedeLeerCatalogo(solicitante)) {
      throw new TipoTratamientoNoEncontradoError();
    }

    // Para el paciente, lo retirado no existe. Ver la cabecera de esta clase.
    const activo = veSoloLoOfertable(solicitante) ? true : comando.activo;

    // Se acota aqui aunque el DTO ya declare el techo: este caso de uso tambien
    // se invoca desde codigo que no pasa por un DTO, y es el ultimo punto donde
    // la garantia se sostiene. Mismo criterio que los demas listados.
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    return this.tipos.listar({
      doctorId: comando.doctorId,
      activo,
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }
}
