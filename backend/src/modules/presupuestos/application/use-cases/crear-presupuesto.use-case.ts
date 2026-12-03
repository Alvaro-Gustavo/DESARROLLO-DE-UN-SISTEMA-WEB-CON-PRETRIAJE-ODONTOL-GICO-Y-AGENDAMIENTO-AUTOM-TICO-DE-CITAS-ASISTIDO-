import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { PresupuestoItem } from '../../domain/entities/presupuesto-item.entity';
import { Presupuesto } from '../../domain/entities/presupuesto.entity';
import { EmisionNoPermitidaError } from '../../domain/errors/presupuestos.errors';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import {
  PRESUPUESTO_REPOSITORY,
  PresupuestoRepositoryPort,
} from '../../domain/ports/presupuesto.repository.port';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeEmitir } from '../visibilidad';

export interface ItemComando {
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  /**
   * Importe como CADENA decimal ('150.00'), no como numero.
   *
   * Si llegara como numero JSON, el parser ya lo habria convertido a flotante
   * antes de que ninguna validacion pudiera opinar, y con el los errores de
   * redondeo que arruinan cualquier calculo monetario. Recibirlo como texto
   * conserva exactamente los digitos que escribio el cliente.
   */
  readonly precioUnitario: string;
}

export interface CrearPresupuestoComando {
  readonly pacienteId: string;
  readonly items: readonly ItemComando[];
}

/**
 * Emision de un presupuesto con sus lineas.
 *
 * `doctorId` NO ESTA EN EL COMANDO: se resuelve desde el token. Si el cliente
 * pudiera enviarlo, cualquiera con permiso de escritura podria atribuir una
 * oferta de precio a un colega que nunca la hizo. Es el mismo argumento que saco
 * `creadoPor` del cuerpo en Citas.
 *
 * TAMPOCO ESTA EL TOTAL, y esa ausencia es igual de importante. El total se
 * calcula sumando los subtotales de las lineas, siempre. Aceptarlo del cliente
 * permitiria enviar un total que no cuadra con lo que se cobra —el fraude mas
 * obvio que admite un modulo de facturacion— y ni siquiera se guarda en la
 * tabla, precisamente para que no pueda discrepar de sus propias lineas.
 *
 * NACE EN BORRADOR. Emitir no es ofrecer: el doctor compone el presupuesto y
 * despues lo envia, que es cuando arranca la vigencia. Lo pone el DEFAULT de la
 * columna, no este codigo.
 *
 * TODO SE ESCRIBE EN UNA SOLA TRANSACCION, garantia que declara el puerto: una
 * cabecera sin lineas seria una fila perfectamente valida para el motor que
 * representa una oferta de importe cero.
 */
@Injectable()
export class CrearPresupuestoUseCase {
  constructor(
    @Inject(PRESUPUESTO_REPOSITORY)
    private readonly presupuestos: PresupuestoRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    comando: CrearPresupuestoComando,
    solicitante: Solicitante,
  ): Promise<Presupuesto> {
    // Defensa en profundidad: RolesGuard ya restringe el endpoint a ODONTOLOGO.
    // Se repite aqui porque la autorizacion a nivel de recurso es logica de
    // negocio y debe sostenerse aunque manana se reetiquete el controlador
    // (ASVS V4.1.3).
    if (!puedeEmitir(solicitante)) {
      throw new EmisionNoPermitidaError();
    }

    // Las reglas se aplican ANTES del INSERT, sobre los datos sueltos: `id` y
    // `creadoEn` los genera el motor, asi que cuando existiria una entidad que
    // validar la fila ya estaria escrita. Ver Presupuesto.exigirItems.
    Presupuesto.exigirItems(comando.items);

    const items = comando.items.map((item) => {
      PresupuestoItem.exigirCantidadValida(item.cantidad);

      return {
        tipoTratamientoId: item.tipoTratamientoId,
        cantidad: item.cantidad,
        // Dinero valida el formato, el signo y el techo de DECIMAL(10,2), y
        // lanza MontoInvalidoError si algo no cuadra.
        precioUnitario: Dinero.desdeCadenaDecimal(item.precioUnitario),
      };
    });

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    return this.presupuestos.crear({
      pacienteId: comando.pacienteId,
      doctorId,
      items,
    });
  }
}
