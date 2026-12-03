import { OperacionNoPermitidaError } from '../../../../shared/domain/errors/domain.error';

/**
 * Solo recepcion y SUPERADMIN cambian el QR de cobro. El controlador ya lo
 * exige con @Roles; el caso de uso lo repite para no depender de su llamante.
 */
export class QrDeCobroNoModificableError extends OperacionNoPermitidaError {
  constructor() {
    super('Solo recepcion o la administracion pueden cambiar el QR de cobro');
  }
}
