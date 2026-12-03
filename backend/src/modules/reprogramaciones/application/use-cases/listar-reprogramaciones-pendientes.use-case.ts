import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { SolicitudDeReprogramacionNoEncontradaError } from '../../domain/errors/reprogramaciones.errors';
import {
  SOLICITUD_REPROGRAMACION_REPOSITORY,
  SolicitudPendiente,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { puedeResolverReprogramacion } from '../visibilidad';

export interface CriteriosDeBandeja {
  readonly pagina?: number;
  readonly tamanoPagina?: number;
}

/**
 * La bandeja de tramites pendientes de recepcion (RN-12, RF-12).
 *
 * ES LA PANTALLA QUE HACE QUE EL TRAMITE EXISTA DE VERDAD. Sin ella, una solicitud
 * es una fila que nadie mira: el paciente la envia, recibe su 201, y la peticion
 * se queda esperando a que alguien la descubra consultando la base a mano. Con
 * ella, RN-12 deja de ser «hay una tabla» y pasa a ser un flujo.
 *
 * NO FILTRA POR NADA MAS QUE EL ESTADO, y la ausencia de filtros es deliberada
 * para esta primera version. Un filtro por doctor o por fecha seria util cuando la
 * bandeja tenga cientos de filas; hoy anadirlos seria inventar la forma de una
 * pantalla que nadie ha usado todavia. La paginacion si va, porque es la unica que
 * protege al servidor.
 */
@Injectable()
export class ListarReprogramacionesPendientesUseCase {
  constructor(
    @Inject(SOLICITUD_REPROGRAMACION_REPOSITORY)
    private readonly solicitudes: SolicitudReprogramacionRepositoryPort,
  ) {}

  async ejecutar(
    criterios: CriteriosDeBandeja,
    solicitante: Solicitante,
  ): Promise<PaginaDe<SolicitudPendiente>> {
    /*
      SEGUNDA CAPA DE AUTORIZACION (ASVS V4.1.3), y aqui es la unica que puede
      haber: a diferencia de la solicitud, no hay «recurso concreto» cuya
      propiedad comprobar — la bandeja es de toda la clinica. Asi que la
      comprobacion es solo de rol, y se repite fuera del guard porque la segunda
      capa no debe depender de que el decorador siga puesto.

      SE RESPONDE 404 Y NO 403. Un paciente que descubriera esta ruta no debe
      poder confirmar que existe una bandeja de tramites: el 403 le diria «existe
      y no es para ti», que es informacion sobre la forma del sistema. Mismo
      criterio que la solicitud aplica a los roles que no son paciente.
    */
    if (!puedeResolverReprogramacion(solicitante.rol)) {
      throw new SolicitudDeReprogramacionNoEncontradaError();
    }

    /*
      EL TECHO SE VUELVE A APLICAR AQUI aunque el DTO ya lo valide, por la razon
      que deja escrita `pagina.ts`: este caso de uso tambien se puede invocar
      desde sitios que no pasan por un DTO —una prueba, un comando futuro— y
      entonces el DTO no seria ninguna proteccion.
    */
    const tamanoPagina = Math.min(
      criterios.tamanoPagina ?? TAMANO_PAGINA_POR_DEFECTO,
      TAMANO_PAGINA_MAXIMO,
    );

    return this.solicitudes.listarPendientes({
      pagina: Math.max(1, criterios.pagina ?? 1),
      tamanoPagina: Math.max(1, tamanoPagina),
    });
  }
}
