import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import { Cita } from '../domain/entities/cita.entity';
import {
  ResumenClinicoDeTriaje,
  TRIAJE_DE_CITA_PORT,
  TriajeDeCitaPort,
} from '../domain/ports/triaje-de-cita.port';

/**
 * Decide que citas llevan su triaje en la respuesta, y lo carga solo para esas.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL AISLAMIENTO ES DE CONSULTA, NO SOLO DE SERIALIZACION
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Para cualquier rol que no sea ODONTOLOGO, este servicio devuelve un mapa vacio
 * SIN TOCAR LA BASE: `triaje_sesiones` no se lee. Ocultar un campo en el DTO
 * despues de haberlo cargado tambien lo quitaria del JSON, pero dejaria el dato
 * clinico en la memoria del proceso de una peticion que no tenia derecho a el, a
 * un `console.log` o a un serializador mal configurado de salir por la red. Lo
 * que no se consulta no se puede filtrar.
 *
 * EL ODONTOLOGO VE EL TRIAJE DE SUS CITAS, NO EL DE TODA LA AGENDA. La agenda es
 * informacion operativa compartida —los odontologos ven las citas de todos—,
 * pero la orientacion clinica es del paciente de cada uno. Minimo privilegio
 * (ASVS V4.1.3): se resuelve su perfil de doctor y solo se cargan los triajes de
 * las citas cuyo `doctorId` es el suyo.
 *
 * Por que no el SUPERADMIN: la agenda es
 * donde se trabaja a diario, y el triaje en ella existe para quien va a atender.
 * Administrar el sistema no es atender pacientes.
 */
@Injectable()
export class VistaClinicaDeCitas {
  constructor(
    @Inject(TRIAJE_DE_CITA_PORT)
    private readonly triajes: TriajeDeCitaPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfilesDeDoctor: PerfilDoctorPort,
  ) {}

  /** Mapa `citaId -> resumen`. Vacio para cualquier rol sin acceso. */
  async resumenesPara(
    citas: readonly Cita[],
    solicitante: Solicitante,
  ): Promise<ReadonlyMap<string, ResumenClinicoDeTriaje>> {
    if (solicitante.rol !== RolUsuario.ODONTOLOGO) {
      return new Map();
    }

    const conTriaje = citas.filter((c) => c.triajeSesionId !== undefined);
    if (conTriaje.length === 0) {
      return new Map();
    }

    const propio = await this.perfilesDeDoctor.resolverDoctorIdPorUsuario(
      solicitante.usuarioId,
    );
    const suyas = conTriaje.filter((c) => c.doctorId === propio);
    if (propio === null || suyas.length === 0) {
      return new Map();
    }

    const porSesion = await this.triajes.resumenesClinicos(
      suyas.map((c) => c.triajeSesionId as string),
      propio,
    );

    const porCita = new Map<string, ResumenClinicoDeTriaje>();
    for (const cita of suyas) {
      const resumen = porSesion.get(cita.triajeSesionId as string);
      if (resumen !== undefined) {
        porCita.set(cita.id, resumen);
      }
    }
    return porCita;
  }
}
