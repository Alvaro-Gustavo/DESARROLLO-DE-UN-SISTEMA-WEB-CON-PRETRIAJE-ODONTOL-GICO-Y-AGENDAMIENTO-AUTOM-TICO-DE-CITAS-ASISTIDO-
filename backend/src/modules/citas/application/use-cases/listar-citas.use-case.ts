import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Cita } from '../../domain/entities/cita.entity';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';
import { doctorImpuestoA } from '../agenda-propia';

export interface ListarCitasComando {
  readonly doctorId?: string;
  readonly pacienteId?: string;
  readonly estado?: string;
  /** ISO 8601 con zona explicita. */
  readonly desde?: string;
  readonly hasta?: string;
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Consulta paginada de la agenda.
 *
 * Restringido al personal por RolesGuard. Recepcion y administracion ven la
 * agenda consolidada; el odontologo, solo la suya (ver mas abajo).
 *
 * UN PACIENTE SI PUEDE CONSULTAR LAS SUYAS, desde el 2026-09-25. La nota que
 * ocupaba este hueco decia que no era posible sin acoplar el repositorio de
 * Pacientes; se resolvio con `PerfilPacientePort`, un puerto compartido que
 * expone UNA pregunta —que ficha corresponde a esta cuenta— en vez de arrastrar
 * el modulo entero.
 *
 * EL FILTRO NO SE ANADE: SE IMPONE. Para un PACIENTE, `pacienteId` se
 * SOBRESCRIBE con el suyo y se descarta lo que venga en el query string. La
 * diferencia entre anadir y imponer es toda la seguridad de este caso de uso:
 * si el valor del cliente se respetara —o si se combinara con el propio—,
 * bastaria `?pacienteId=<otro>` para leer la agenda de cualquier paciente.
 *
 * UN ODONTOLOGO VE SOLO SU AGENDA, desde el 2026-10-09, y por el mismo
 * mecanismo: su `doctorId` se IMPONE y el del query string se descarta. Ver
 * `agenda-propia.ts` para el cambio de politica y por que el filtro va al WHERE
 * y no a un `.filter()` sobre el resultado.
 */
@Injectable()
export class ListarCitasUseCase {
  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfilesDeDoctor: PerfilDoctorPort,
  ) {}

  async ejecutar(
    comando: ListarCitasComando,
    solicitante: Solicitante,
  ): Promise<PaginaDe<Cita>> {
    // El DTO ya acota el tamano en el borde HTTP. Se vuelve a acotar aqui
    // porque este caso de uso tambien se invoca desde codigo que no pasa por un
    // DTO —un job, un export— y sin techo un tamano enorme obliga a
    // materializar la agenda entera en memoria (ASVS V13.2.2).
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    const desde = this.parsearInstante(comando.desde, 'desde');
    const hasta = this.parsearInstante(comando.hasta, 'hasta');

    // Una ventana invertida no devuelve nada nunca: es un error del cliente que
    // conviene señalar en vez de servirle una pagina vacia que parece un dia
    // sin citas.
    if (desde !== undefined && hasta !== undefined && hasta <= desde) {
      throw new ValorInvalidoError(
        'El parametro "hasta" debe ser posterior a "desde"',
      );
    }

    const alcance = await this.resolverAlcance(comando, solicitante);

    // Sin ficha —o sin perfil profesional— no hay ninguna cita propia que
    // mostrar. Ver resolverAlcance.
    if (alcance === null) {
      return {
        items: [],
        total: 0,
        pagina: Math.max(1, Math.trunc(comando.pagina)),
        tamanoPagina,
      };
    }

    return this.citas.listar({
      doctorId: alcance.doctorId,
      pacienteId: alcance.pacienteId,
      estado: this.parsearEstado(comando.estado),
      desde,
      hasta,
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }

  /**
   * Decide SOBRE QUE CITAS puede operar el filtro, segun quien pregunta.
   *
   * Devuelve `null` cuando el solicitante es un paciente sin ficha: la cuenta
   * existe pero recepcion todavia no la dio de alta, asi que no tiene ninguna
   * cita. Se responde con una pagina vacia y no con un error, porque es la
   * verdad —no tiene citas— y porque distinguirlo con un codigo propio le diria
   * a quien sondea si una cuenta tiene ficha o no.
   *
   * Lo mismo para un ODONTOLOGO sin perfil de doctor: la cuenta existe pero no
   * tiene agenda. Devolver la de todos seria el error silencioso.
   *
   * RECEPCION Y ADMINISTRACION NO SE TOCAN: necesitan la agenda consolidada y
   * los filtros del query string son suyos.
   */
  private async resolverAlcance(
    comando: ListarCitasComando,
    solicitante: Solicitante,
  ): Promise<{ doctorId?: string; pacienteId?: string } | null> {
    if (solicitante.rol === RolUsuario.ODONTOLOGO) {
      const propio = await doctorImpuestoA(this.perfilesDeDoctor, solicitante);

      /*
        `doctorId` se IMPONE: `?doctorId=<colega>` no amplia nada, se ignora.
        `pacienteId` SI se respeta, porque solo acota dentro de lo propio — es lo
        que usa el historial clinico para vincular un acto a una cita.
      */
      return propio === null || propio === undefined
        ? null
        : { doctorId: propio, pacienteId: comando.pacienteId };
    }

    if (solicitante.rol !== RolUsuario.PACIENTE) {
      return { doctorId: comando.doctorId, pacienteId: comando.pacienteId };
    }

    const pacienteId = await this.perfilesDePaciente.resolverPacienteIdPorUsuario(
      solicitante.usuarioId,
    );

    if (pacienteId === null) {
      return null;
    }

    /*
      `pacienteId` se IMPONE, no se compara con el del query string. Y
      `doctorId` SI se respeta: acotar las propias citas a un odontologo concreto
      es legitimo y no abre nada, porque el filtro de paciente ya esta fijado a
      esta persona.
    */
    return { doctorId: comando.doctorId, pacienteId };
  }

  /**
   * El estado llega como texto libre del query string. Se valida contra el enum
   * del DOMINIO y no se pasa a la base sin comprobar: un valor desconocido
   * provocaria un error del motor al castear al tipo `estado_cita`, y ese error
   * saldria como 500 cuando en realidad es culpa del cliente.
   */
  private parsearEstado(valor: string | undefined): EstadoCita | undefined {
    if (valor === undefined || valor.trim().length === 0) {
      return undefined;
    }

    const normalizado = valor.trim().toUpperCase();
    if (!Object.values(EstadoCita).includes(normalizado as EstadoCita)) {
      throw new ValorInvalidoError(
        `Estado de cita desconocido. Valores validos: ${Object.values(EstadoCita).join(', ')}`,
      );
    }

    return normalizado as EstadoCita;
  }

  private parsearInstante(
    valor: string | undefined,
    campo: string,
  ): Date | undefined {
    if (valor === undefined || valor.trim().length === 0) {
      return undefined;
    }

    const fecha = new Date(valor);
    if (Number.isNaN(fecha.getTime())) {
      throw new ValorInvalidoError(
        `El parametro "${campo}" no es una fecha valida`,
      );
    }

    return fecha;
  }
}
