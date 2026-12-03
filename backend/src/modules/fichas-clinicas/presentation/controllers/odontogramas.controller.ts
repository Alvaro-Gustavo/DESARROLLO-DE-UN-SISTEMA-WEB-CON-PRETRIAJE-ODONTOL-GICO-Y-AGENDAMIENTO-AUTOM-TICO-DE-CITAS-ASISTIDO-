import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ConsultarOdontogramaUseCase } from '../../application/use-cases/consultar-odontograma.use-case';
import {
  OdontogramaRespuesta,
  aOdontogramaRespuesta,
} from '../ficha-clinica.respuesta';

/**
 * Odontograma consolidado de un paciente.
 *
 * POR QUE UN CONTROLADOR APARTE Y NO UNA RUTA DE FichasClinicasController. El
 * odontograma no es un subrecurso de una ficha: se calcula CRUZANDO todas las
 * fichas del paciente. Colgarlo de `/fichas-clinicas/...` sugeriria que
 * pertenece a una ficha concreta, que es justo el malentendido que produce
 * odontogramas parciales. Su identificador natural es el paciente.
 *
 * Tampoco se colgo de `/pacientes/:id/odontograma`: ese prefijo es de
 * PacientesController, y repartir un recurso entre dos modulos por la URL
 * acabaria con dos equipos editando el mismo espacio de rutas.
 *
 * Solo lectura. Las anotaciones se crean por
 * `POST /fichas-clinicas/:id/piezas`, porque toda observacion clinica cuelga de
 * la ficha —y por tanto del doctor— que la registro. Un endpoint de escritura
 * aqui permitiria anotar el odontograma sin dejar constancia de en que acto
 * clinico se observo.
 */
@Controller('odontogramas')
export class OdontogramasController {
  constructor(
    private readonly consultarOdontograma: ConsultarOdontogramaUseCase,
  ) {}

  /**
   * Estado vigente de cada pieza: la ultima anotacion registrada, mirando todas
   * las fichas del paciente.
   *
   * Es la unica lectura del modulo que cruza fichas de distintos doctores. Sin
   * ese mapa consolidado no se puede planificar un tratamiento ni saber que
   * piezas quedan en boca; restringirlo por autor produciria odontogramas con
   * huecos falsos, que es un riesgo clinico y no una medida de privacidad.
   *
   * El limite se pone en la `observacion` —texto libre sin cifrar—, que solo
   * recibe quien firmo esa anotacion o el auditor. Lo decide el caso de uso.
   *
   * No se pagina: hay 32 piezas permanentes, asi que el resultado esta acotado
   * por la anatomia. Es la unica lectura del sistema que puede permitirselo.
   */
  @Get(':pacienteId')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.ODONTOLOGO)
  async consultar(
    @Param('pacienteId', new ParseUUIDPipe({ version: '4' }))
    pacienteId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<OdontogramaRespuesta> {
    const piezas = await this.consultarOdontograma.ejecutar(
      pacienteId,
      this.aSolicitante(usuario),
    );

    return aOdontogramaRespuesta(pacienteId, piezas);
  }

  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
