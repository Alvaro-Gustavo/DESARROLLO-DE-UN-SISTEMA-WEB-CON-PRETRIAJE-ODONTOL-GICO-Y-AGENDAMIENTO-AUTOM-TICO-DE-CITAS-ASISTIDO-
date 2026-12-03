import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import {
  EstadoDeCuenta,
  EstadoDeCuentaUseCases,
} from '../../application/use-cases/estado-de-cuenta.use-cases';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';
import { RegistrarPagoDto } from '../dtos/registrar-pago.dto';
import {
  TransaccionRespuesta,
  aTransaccionRespuesta,
} from '../transaccion.respuesta';

/** -15050n -> '-150.50'. Mismo formato decimal en texto que el resto del ledger. */
const aDecimal = (centavos: bigint): string => {
  const negativo = centavos < 0n;
  const magnitud = negativo ? -centavos : centavos;
  const entera = magnitud / 100n;
  const fraccion = (magnitud % 100n).toString().padStart(2, '0');
  return `${negativo ? '-' : ''}${entera}.${fraccion}`;
};

/**
 * Lo que recibe la pantalla de cobro. ESTA ES LA SUPERFICIE COMPLETA, y la
 * prueba E2E fija sus claves: no hay campo donde quepa un diagnostico.
 */
export interface EstadoDeCuentaRespuesta {
  readonly paciente: { readonly id: string; readonly nombreCompleto: string };
  readonly costoTotal: string;
  readonly abonado: string;
  readonly reembolsado: string;
  readonly ajustes: string;
  /** Con signo: positivo es deuda; negativo, saldo a favor del paciente. */
  readonly saldo: string;
  readonly movimientos: ReadonlyArray<{
    readonly id: string;
    readonly tipoMovimiento: TipoMovimientoFinanciero;
    readonly monto: string;
    readonly registradoEn: string;
    readonly cita: {
      readonly id: string;
      readonly fechaHoraInicio: string;
      readonly tratamiento: string;
    } | null;
  }>;
  readonly totalMovimientos: number;
}

const aRespuesta = (estado: EstadoDeCuenta): EstadoDeCuentaRespuesta => ({
  paciente: {
    id: estado.paciente.id,
    nombreCompleto: estado.paciente.nombreCompleto,
  },
  costoTotal: aDecimal(estado.costoTotalCentavos),
  abonado: aDecimal(estado.abonadoCentavos),
  reembolsado: aDecimal(estado.reembolsadoCentavos),
  ajustes: aDecimal(estado.ajustesCentavos),
  saldo: aDecimal(estado.saldoCentavos),
  movimientos: estado.movimientos.map((m) => ({
    id: m.id,
    tipoMovimiento: m.tipoMovimiento,
    monto: aDecimal(m.montoCentavos),
    registradoEn: m.registradoEn.toISOString(),
    cita:
      m.cita === null
        ? null
        : {
            id: m.cita.id,
            fechaHoraInicio: m.cita.fechaHoraInicio.toISOString(),
            tratamiento: m.cita.tratamiento,
          },
  })),
  totalMovimientos: estado.totalMovimientos,
});

/**
 * Estado de cuenta y abonos (plan de pagos).
 *
 *   GET  /pacientes/:id/estado-cuenta   RECEPCIONISTA
 *   POST /pagos                          RECEPCIONISTA + CSRF
 *
 * Vive en el modulo del LEDGER y no en el de Pacientes aunque la ruta empiece
 * por `pacientes`: lo que devuelve es financiero, y el modulo de Pacientes —que
 * el odontologo si alcanza— no debe poder servirlo. ODONTOLOGO, PACIENTE y
 * SUPERADMIN reciben 403 en el guard, y el caso de uso lo repite.
 */
@Controller()
export class EstadoDeCuentaController {
  constructor(private readonly casos: EstadoDeCuentaUseCases) {}

  @Get('pacientes/:id/estado-cuenta')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.RECEPCIONISTA)
  async estadoDeCuenta(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<EstadoDeCuentaRespuesta> {
    return aRespuesta(
      await this.casos.obtener(id, { usuarioId: usuario.id, rol: usuario.rol }),
    );
  }

  /** Un abono parcial: se asienta como PAGO (negativo) en el ledger. */
  @Post('pagos')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.RECEPCIONISTA)
  async registrarPago(
    @Body() dto: RegistrarPagoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TransaccionRespuesta> {
    const transaccion = await this.casos.registrarAbono(
      {
        pacienteId: dto.pacienteId,
        citaId: dto.citaId ?? null,
        monto: dto.monto,
      },
      { usuarioId: usuario.id, rol: usuario.rol },
    );

    return aTransaccionRespuesta(transaccion);
  }
}
