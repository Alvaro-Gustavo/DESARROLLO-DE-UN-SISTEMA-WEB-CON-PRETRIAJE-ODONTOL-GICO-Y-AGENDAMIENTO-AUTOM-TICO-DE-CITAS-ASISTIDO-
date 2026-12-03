import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Presupuesto } from '../../domain/entities/presupuesto.entity';
import { PresupuestoNoEncontradoError } from '../../domain/errors/presupuestos.errors';
import {
  PRESUPUESTO_REPOSITORY,
  PresupuestoRepositoryPort,
} from '../../domain/ports/presupuesto.repository.port';
import { EstadoPresupuesto } from '../../domain/value-objects/estado-presupuesto.vo';
import { tieneAccesoComercial } from '../visibilidad';

export interface ListarPresupuestosComando {
  readonly pacienteId?: string;
  readonly estado?: EstadoPresupuesto;
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Listado de presupuestos, paginado y cronologico inverso.
 *
 * FILTRAR POR VENCIDO NO ESTA SOPORTADO, y conviene que la limitacion conste en
 * vez de disimularse. El filtro llega al `WHERE` de la consulta, que solo puede
 * mirar la columna `estado` — y esa columna nunca guarda VENCIDO, porque el
 * vencimiento se deriva del reloj al leer. Pedir `?estado=VENCIDO` devolveria
 * siempre una pagina vacia.
 *
 * Es el precio de haber elegido un estado derivado sobre uno almacenado, y se
 * paga a sabiendas: a cambio, ningun presupuesto puede aparecer como vigente
 * cuando ya caduco. Soportar ese filtro exigiria trasladar la condicion
 * temporal al SQL (`estado = 'ENVIADO' AND fecha_vencimiento <= now()`), que es
 * perfectamente viable y queda como trabajo pendiente.
 *
 * Lo que SI ve el cliente es el estado vigente de cada elemento devuelto: el
 * mapeador de respuesta lo calcula por fila.
 *
 * UN PACIENTE VE LOS SUYOS, desde el 2026-09-25, y no pasa por
 * `tieneAccesoComercial`: ese predicado responde "puede operar comercialmente",
 * que sigue siendo falso para el. Lo que puede es **leer lo que se le ofrecio a
 * el**, que es otra pregunta.
 *
 * EL FILTRO SE IMPONE, NO SE ANADE. Para ese rol `pacienteId` se sobrescribe con
 * la ficha resuelta desde el token y se descarta la del query string: si se
 * respetara la del cliente, `?pacienteId=<otro>` expondria las ofertas
 * economicas hechas a cualquier paciente.
 */
@Injectable()
export class ListarPresupuestosUseCase {
  constructor(
    @Inject(PRESUPUESTO_REPOSITORY)
    private readonly presupuestos: PresupuestoRepositoryPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
  ) {}

  async ejecutar(
    comando: ListarPresupuestosComando,
    solicitante: Solicitante,
  ): Promise<PaginaDe<Presupuesto>> {
    const esPaciente = solicitante.rol === RolUsuario.PACIENTE;

    if (!esPaciente && !tieneAccesoComercial(solicitante)) {
      throw new PresupuestoNoEncontradoError();
    }

    // Se acota aqui aunque el DTO ya declare el techo: este caso de uso tambien
    // se invoca desde codigo que no pasa por un DTO, y es el ultimo punto donde
    // la garantia se sostiene. Mismo criterio que ListarCitasUseCase.
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    let pacienteId = comando.pacienteId;

    if (esPaciente) {
      const propio = await this.perfilesDePaciente.resolverPacienteIdPorUsuario(
        solicitante.usuarioId,
      );

      /*
        Sin ficha no hay presupuestos que mostrar: la cuenta existe pero
        recepcion no la dio de alta. Pagina vacia y no error — es la verdad, y
        un codigo propio le diria a quien sondea si una cuenta tiene ficha.
      */
      if (propio === null) {
        return {
          items: [],
          total: 0,
          pagina: Math.max(1, Math.trunc(comando.pagina)),
          tamanoPagina,
        };
      }

      pacienteId = propio;
    }

    return this.presupuestos.listar({
      pacienteId,
      estado: comando.estado,
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }
}
