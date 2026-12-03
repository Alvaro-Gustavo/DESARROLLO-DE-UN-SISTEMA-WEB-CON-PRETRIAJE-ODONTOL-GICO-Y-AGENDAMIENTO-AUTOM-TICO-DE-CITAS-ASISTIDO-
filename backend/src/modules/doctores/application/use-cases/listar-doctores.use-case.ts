import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import { Doctor } from '../../domain/entities/doctor.entity';
import {
  DOCTOR_REPOSITORY,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';
import { Especialidad } from '../../domain/value-objects/especialidad.vo';

export interface ListarDoctoresComando {
  readonly texto?: string;
  readonly especialidad?: string;
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Listado paginado del cuadro profesional.
 *
 * Restringido al personal por RolesGuard en el endpoint. Es una decision de rol
 * puro, asi que no se duplica aqui.
 *
 * Nota para el modulo de Citas: cuando un paciente deba elegir odontologo para
 * agendar, NO debe reutilizar este endpoint. Necesitara una proyeccion propia
 * con solo lo que el paciente tiene que ver —nombre y especialidad—, sin el
 * numero de colegiatura ni el usuarioId, que son datos internos.
 */
@Injectable()
export class ListarDoctoresUseCase {
  constructor(
    @Inject(DOCTOR_REPOSITORY)
    private readonly doctores: DoctorRepositoryPort,
  ) {}

  async ejecutar(comando: ListarDoctoresComando): Promise<PaginaDe<Doctor>> {
    // El DTO ya acota el tamano en el borde HTTP. Se vuelve a acotar aqui
    // porque este caso de uso tambien se invoca desde codigo que no pasa por un
    // DTO —un job, un export— y sin techo un tamano enorme obliga a
    // materializar el cuadro entero en memoria (ASVS V13.2.2).
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    const texto = comando.texto?.trim();

    // La especialidad del filtro pasa por su value object para que se normalice
    // igual que al escribirla: sin esto, buscar "  ortodoncia " no encontraria
    // lo guardado como "Ortodoncia". Si el valor es invalido se ignora el
    // filtro en lugar de lanzar — un criterio de busqueda mal escrito debe
    // devolver una pagina vacia, no un error 400 sobre un listado.
    let especialidad: string | undefined;
    if (comando.especialidad !== undefined && comando.especialidad.trim() !== '') {
      try {
        especialidad = Especialidad.crear(comando.especialidad).valor;
      } catch {
        especialidad = comando.especialidad.trim();
      }
    }

    return this.doctores.listar({
      // Una cadena vacia no es un filtro: se normaliza a ausente para que el
      // adaptador no acabe generando un ILIKE '%%' inutil.
      texto: texto === undefined || texto.length === 0 ? undefined : texto,
      especialidad,
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }
}
