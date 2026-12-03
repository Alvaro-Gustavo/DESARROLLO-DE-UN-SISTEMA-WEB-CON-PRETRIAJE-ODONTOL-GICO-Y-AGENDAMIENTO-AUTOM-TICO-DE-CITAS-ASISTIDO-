import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { ResponderFaqTratamientosUseCase } from '../../application/use-cases/responder-faq-tratamientos.use-case';
import { ConsultarFaqDto } from '../dtos/consultar-faq.dto';
import { FaqRespuesta, aFaqRespuesta } from '../faq.respuesta';

/**
 * FAQ de tratamientos (Modulo 6, funcion 4).
 *
 * QUIEN LO USA. El mismo conjunto que puede leer el catalogo: SUPERADMIN,
 * RECEPCIONISTA y ODONTOLOGO. El caso de uso mas realista es recepcion
 * respondiendo por telefono a "¿cuanto me costaria arreglarme una muela?" sin
 * tener que recorrer tres catalogos a mano.
 *
 * El PACIENTE queda fuera, como en todo el sistema hoy. Abrirle este endpoint
 * seria la via mas natural de empezar el autoservicio —no expone dato clinico
 * alguno, solo precios publicos— pero es una decision de producto que merece
 * tomarse aparte y no colarse como efecto colateral de esta funcion.
 *
 * ES UN POST Y NO UN GET, aunque no cree nada y parezca una consulta. Tres
 * motivos: la pregunta es texto libre que no deberia quedar en logs de acceso ni
 * en el historial del navegador, el cuerpo admite hasta 500 caracteres que en una
 * URL serian incomodos, y el CsrfGuard —que ignora GET— protege asi un endpoint
 * que cuesta dinero por llamada.
 */
@Controller('faq-tratamientos')
export class FaqTratamientosController {
  constructor(private readonly faq: ResponderFaqTratamientosUseCase) {}

  /**
   * Responde una pregunta sobre el catalogo de UN odontologo.
   *
   * Devuelve **200 y no 201**: no se crea ningun recurso y nada se persiste. A
   * diferencia del triaje —que si guarda la sesion para poder evaluarla despues—
   * esta funcion no deja rastro, porque una consulta de precio no es un acto que
   * haya que auditar ni una prediccion que haya que contrastar.
   *
   * LIMITE DE 10/MIN, igual que triaje y la documentacion asistida. Es el tercero
   * de los endpoints cuyo coste marginal es dinero real; el limite global de 100
   * protege CPU, no una factura.
   *
   * Devuelve **503** si no hay proveedor o no responde. La informacion sigue
   * disponible por `GET /tipos-tratamiento`: la FAQ ahorra buscar, no es la unica
   * via de consultar un precio.
   */
  @Post()
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
  )
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async consultar(
    @Body() dto: ConsultarFaqDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<FaqRespuesta> {
    const resultado = await this.faq.ejecutar(
      { pregunta: dto.pregunta, doctorId: dto.doctorId },
      this.aSolicitante(usuario),
    );

    return aFaqRespuesta(resultado);
  }

  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
