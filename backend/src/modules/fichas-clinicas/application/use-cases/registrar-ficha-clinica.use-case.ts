import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { FichaClinica } from '../../domain/entities/ficha-clinica.entity';
import { FirmaClinicaNoPermitidaError } from '../../domain/errors/fichas-clinicas.errors';
import {
  FICHA_CLINICA_REPOSITORY,
  FichaClinicaRepositoryPort,
} from '../../domain/ports/ficha-clinica.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeFirmarActoClinico } from '../visibilidad';

/**
 * Un campo que solo contiene espacios es un campo vacio.
 *
 * Se normaliza a null ANTES de validar y de cifrar, por tres motivos: para que
 * la regla de contenido no se pueda burlar mandando un espacio, para no gastar
 * una operacion criptografica en blanco, y para que la columna guarde null en
 * vez de un sobre cifrado que al descifrarse no dice nada.
 */
const normalizarTexto = (valor: string | null): string | null => {
  const limpio = valor?.trim() ?? '';
  return limpio.length === 0 ? null : limpio;
};

export interface RegistrarFichaClinicaComando {
  readonly pacienteId: string;
  /** Cita que origino la atencion. Null si no venia agendada. */
  readonly citaId: string | null;
  readonly diagnostico: string | null;
  readonly notas: string | null;
}

/**
 * Registro de un acto clinico.
 *
 * `doctorId` NO ESTA EN EL COMANDO, y esa ausencia es lo mas importante del
 * archivo. Se resuelve desde el token, exactamente igual que `creadoPor` en
 * Citas y por un motivo mas grave: si el cliente pudiera enviarlo, cualquiera
 * con permiso de escritura podria atribuir un diagnostico a un colega que nunca
 * vio al paciente. Y como la tabla es append-only, esa atribucion falsa no se
 * podria corregir despues — solo anadir otra ficha que la contradijera, dejando
 * las dos en el historial.
 *
 * TAMPOCO ADMITE ACTUALIZAR. El enunciado habitual de este caso de uso es
 * "registrar o actualizar la ficha de una cita"; aqui solo existe registrar,
 * porque `fichas_clinicas` es un ledger. Una correccion es una ficha nueva. El
 * motor lo respalda: `trg_bloquear_mutacion_fichas` rechaza cualquier UPDATE.
 * Que varias fichas apunten a la misma cita es por tanto correcto, no un
 * duplicado — de ahi que `cita_id` no sea UNIQUE.
 *
 * El cifrado AES-256-GCM del diagnostico y las notas ocurre en el adaptador, no
 * aqui: este caso de uso trabaja siempre en claro.
 */
@Injectable()
export class RegistrarFichaClinicaUseCase {
  constructor(
    @Inject(FICHA_CLINICA_REPOSITORY)
    private readonly fichas: FichaClinicaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    comando: RegistrarFichaClinicaComando,
    solicitante: Solicitante,
  ): Promise<FichaClinica> {
    // Defensa en profundidad: RolesGuard ya restringe el endpoint a ODONTOLOGO.
    // Se repite aqui porque la autorizacion a nivel de recurso es logica de
    // negocio y debe sostenerse aunque manana alguien reetiquete el controlador
    // (ASVS V4.1.3).
    //
    // SUPERADMIN queda fuera a proposito: audita, no firma. Una ficha firmada
    // por un administrador que no ejecuto el acto seria un registro sin
    // responsable clinico real, en una tabla que no admite correccion.
    if (!puedeFirmarActoClinico(solicitante)) {
      throw new FirmaClinicaNoPermitidaError();
    }

    const diagnostico = normalizarTexto(comando.diagnostico);
    const notas = normalizarTexto(comando.notas);

    // La regla se aplica AQUI y no al construir la entidad: `id` y `creadoEn`
    // los genera el motor, asi que cuando existiria una FichaClinica que
    // validar, la fila ya estaria escrita — y esta tabla no admite borrado.
    // Ver FichaClinica.exigirContenido.
    FichaClinica.exigirContenido(diagnostico, notas);

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    return this.fichas.crear({
      pacienteId: comando.pacienteId,
      doctorId,
      citaId: comando.citaId,
      diagnostico,
      notas,
    });
  }
}
