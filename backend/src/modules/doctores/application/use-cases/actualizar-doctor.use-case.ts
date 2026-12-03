import { Inject, Injectable } from '@nestjs/common';

import { Solicitante, esPersonal } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { CambiosDoctor, Doctor } from '../../domain/entities/doctor.entity';
import {
  ColegiaturaNoModificableError,
  DoctorNoEncontradoError,
  PerfilAjenoNoModificableError,
} from '../../domain/errors/doctores.errors';
import {
  DOCTOR_REPOSITORY,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';
import { Especialidad } from '../../domain/value-objects/especialidad.vo';
import { NumeroColegiatura } from '../../domain/value-objects/numero-colegiatura.vo';

/**
 * Cambios solicitados, todavia en primitivos.
 *
 * Sin `| null`, a diferencia de ActualizarPacienteComando: en `doctores` ambas
 * columnas son NOT NULL, asi que no hay campo que se pueda limpiar. Admitirlo
 * dejaria expresar una intencion que la base rechazaria despues con un error
 * opaco de constraint.
 */
export interface ActualizarDoctorComando {
  readonly especialidad?: string;
  readonly numeroColegiatura?: string;
}

/**
 * Rectificacion de datos profesionales.
 *
 * Dos reglas de autorizacion, de distinta naturaleza:
 *
 *   1. Quien no es personal y no es el titular recibe 404 (IDOR).
 *   2. El numero de colegiatura solo lo cambia un SUPERADMIN, incluso si el
 *      perfil es propio. Ver ColegiaturaNoModificableError: es la credencial
 *      que acredita la habilitacion profesional, no un dato descriptivo.
 *
 * La segunda regla no puede vivir en un guard: depende de QUE campo trae el
 * cuerpo de la peticion, no solo de quien la hace.
 */
@Injectable()
export class ActualizarDoctorUseCase {
  constructor(
    @Inject(DOCTOR_REPOSITORY)
    private readonly doctores: DoctorRepositoryPort,
  ) {}

  async ejecutar(
    id: string,
    comando: ActualizarDoctorComando,
    solicitante: Solicitante,
  ): Promise<Doctor> {
    const doctor = await this.doctores.buscarPorId(id);

    if (doctor === null) {
      throw new DoctorNoEncontradoError();
    }

    const esTitular = doctor.perteneceA(solicitante.usuarioId);
    const esAdministrador = solicitante.rol === RolUsuario.SUPERADMIN;

    // Escalon 1 — quien NO puede siquiera ver este perfil recibe 404. Es el
    // caso de un paciente: para el, "no existe" y "no es tuyo" deben ser
    // indistinguibles (IDOR, ASVS V4.1.1).
    if (!esPersonal(solicitante) && !esTitular) {
      throw new DoctorNoEncontradoError();
    }

    // Escalon 2 — el personal SI puede ver cualquier perfil, y de hecho el
    // listado se lo muestra. Pero verlo no es editarlo: la especialidad con la
    // que figura un odontologo determina que tratamientos se le asignan, asi
    // que solo la cambia el titular o un administrador. Aqui procede 403 y no
    // 404: ocultar un registro que el solicitante acaba de leer en el listado
    // no ocultaria nada y ademas seria incoherente.
    //
    // NOTA: este escalon NO existe en ActualizarPacienteUseCase, donde todo el
    // personal puede rectificar cualquier ficha. Copiar aquel molde tal cual
    // dejaba que un odontologo reescribiera el perfil de un colega.
    if (!esAdministrador && !esTitular) {
      throw new PerfilAjenoNoModificableError();
    }

    const cambiaColegiatura =
      comando.numeroColegiatura !== undefined &&
      NumeroColegiatura.crear(comando.numeroColegiatura).valor !==
        doctor.numeroColegiatura.valor;

    // Escalon 3 — el titular puede editar su especialidad, pero NO su numero de
    // colegiatura: es la credencial que acredita su habilitacion profesional.
    //
    // Se compara el valor YA NORMALIZADO contra el actual: reenviar la misma
    // matricula escrita en minusculas no es un cambio, y bloquearlo obligaria
    // al doctor a omitir el campo para poder editar su especialidad.
    if (cambiaColegiatura && !esAdministrador) {
      throw new ColegiaturaNoModificableError();
    }

    const cambios: CambiosDoctor = {
      especialidad:
        comando.especialidad === undefined
          ? undefined
          : Especialidad.crear(comando.especialidad),
      numeroColegiatura:
        comando.numeroColegiatura === undefined
          ? undefined
          : NumeroColegiatura.crear(comando.numeroColegiatura),
    };

    // La entidad decide como se aplican los cambios y revalida sus invariantes
    // al reconstruirse; el caso de uso solo traduce primitivos a value objects
    // y persiste el resultado.
    return this.doctores.actualizar(doctor.actualizarDatosProfesionales(cambios));
  }
}
