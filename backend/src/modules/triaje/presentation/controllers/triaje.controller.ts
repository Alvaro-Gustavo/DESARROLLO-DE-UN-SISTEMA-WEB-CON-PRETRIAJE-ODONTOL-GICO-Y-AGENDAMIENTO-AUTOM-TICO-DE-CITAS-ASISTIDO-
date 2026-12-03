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
import { Throttle } from '@nestjs/throttler';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ClasificarTriajeUseCase } from '../../application/use-cases/clasificar-triaje.use-case';
import { ObtenerSesionTriajeUseCase } from '../../application/use-cases/obtener-sesion-triaje.use-case';
import {
  ROLES_QUE_CLASIFICAN,
  ROLES_QUE_LEEN_SESION,
} from '../../application/visibilidad';
import { ClasificarTriajeDto } from '../dtos/clasificar-triaje.dto';
import { TriajeRespuesta, aTriajeRespuesta } from '../triaje.respuesta';

/**
 * API del triaje-orquestador (Modulo 6, funcion 1).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * QUIEN LO USA, Y UNA CORRECCION DE LO QUE DECIA ESTA NOTA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Esta cabecera afirmaba: *«el PACIENTE no llama a este endpoint porque hoy no
 * accede a ninguno, y abrirle el primero seria una decision de producto aparte»*.
 *
 * **La premisa caduco en la fase 4.** El paciente llama hoy a nueve endpoints
 * —disponibilidad, reserva, sus citas, sus presupuestos, su ficha, el cuadro de
 * profesionales, el catalogo y, desde la fase 5, la solicitud de
 * reprogramacion—. No se le estaba abriendo «el primero»: se le estaba cerrando
 * uno que el resto del autoservicio presupone.
 *
 * Asi que desde el pretriaje virtual:
 *
 *   `POST /triaje`      PACIENTE: orientación propia desde el portal.
 *   `GET /triaje/:id`   Solo ODONTOLOGO asignado a una cita vinculada.
 *
 * NO EXISTE UN ENDPOINT QUE TRIAJE Y AGENDE A LA VEZ, y es deliberado: ver la
 * nota de ClasificarTriajeUseCase. La sugerencia se devuelve, una persona la
 * revisa, y el agendamiento se hace con `POST /citas` pasando `triajeSesionId`.
 */
@Controller('triaje')
export class TriajeController {
  constructor(
    private readonly clasificarTriaje: ClasificarTriajeUseCase,
    private readonly obtenerSesion: ObtenerSesionTriajeUseCase,
  ) {}

  /**
   * Clasifica una molestia descrita en lenguaje natural.
   *
   * LIMITE DE 10/MIN, MUY POR DEBAJO DEL GLOBAL DE 100. Es el unico endpoint del
   * sistema cuyo coste marginal es dinero real: cada llamada se factura por
   * token a un proveedor externo. Sin este freno, una sesion autenticada podria
   * agotar el presupuesto de la clinica en minutos — y el limite global, pensado
   * para proteger CPU, no sirve para proteger una factura.
   *
   * ESE LIMITE IMPORTA MAS DESDE QUE ENTRA EL PACIENTE, y conviene dejar escrito
   * lo que NO cubre. El freno de `@nestjs/throttler` cuenta por **origen de la
   * peticion**, no por cuenta: diez pretriajes por minuto es generoso para una
   * persona que describe una molestia, y sigue siendo el techo correcto. Lo que
   * no limita es el **gasto acumulado** de muchas cuentas distintas a lo largo de
   * un dia. Hoy no hay presupuesto por cuenta ni tope diario global, y es deuda
   * declarada: con el portal abierto al publico, el peor caso deja de ser una
   * sesion abusando del freno y pasa a ser mil sesiones respetandolo.
   *
   * Devuelve **201**: la clasificacion se PERSISTE como sesion de triaje, asi
   * que la peticion crea un recurso con identificador propio. Un 200 daria a
   * entender que solo se consulto algo.
   *
   * Devuelve **503** si no hay proveedor configurado o no responde, con un
   * mensaje que dice que se puede continuar sin el: el triaje orienta el
   * agendamiento, no lo bloquea.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(...ROLES_QUE_CLASIFICAN)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async clasificar(
    @Body() dto: ClasificarTriajeDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TriajeRespuesta> {
    const sesion = await this.clasificarTriaje.ejecutar(
      {
        descripcion: dto.descripcion,
        /*
          SE PASA TAL CUAL, INCLUIDO CUANDO ES UN PACIENTE QUIEN LLAMA, y no es
          un descuido: el caso de uso necesita DISTINGUIR «no lo envio» de «envio
          uno» para poder rechazar el segundo con 403. Filtrarlo aqui lo
          convertiria en un campo que se ignora en silencio, que es justo la
          variante que `AtribucionDeTriajeNoPermitidaError` existe para evitar.
        */
        pacienteId: dto.pacienteId,
      },
      this.aSolicitante(usuario),
    );

    return aTriajeRespuesta(sesion);
  }

  /** Recupera una sesion con la politica de acceso por cita. */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @Roles(...ROLES_QUE_LEEN_SESION)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<TriajeRespuesta> {
    return aTriajeRespuesta(
      await this.obtenerSesion.ejecutar(id, this.aSolicitante(usuario)),
    );
  }

  /** La identidad del token con la forma que espera la capa de aplicacion. */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
