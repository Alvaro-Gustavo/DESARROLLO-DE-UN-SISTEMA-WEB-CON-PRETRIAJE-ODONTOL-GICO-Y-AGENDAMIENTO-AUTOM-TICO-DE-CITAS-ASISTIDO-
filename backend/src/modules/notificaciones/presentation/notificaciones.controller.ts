import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  MessageEvent,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Sse,
  UseGuards,
} from '@nestjs/common';
import {
  Observable,
  concatMap,
  exhaustMap,
  filter,
  map,
  takeUntil,
  takeWhile,
  timer,
} from 'rxjs';

import { CsrfGuard } from '../../../shared/presentation/guards/csrf.guard';
import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../auth/domain/ports/token-service.port';
import { UsuarioActual } from '../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../auth/presentation/peticion-autenticada';
import { CanalDeAvisosEnVivo } from '../application/canal-de-avisos-en-vivo.service';
import type { AvisoEnVivo } from '../domain/aviso-en-vivo';
import {
  BANDEJA_DE_AVISOS,
  BandejaDeAvisosPort,
} from '../domain/ports/bandeja-de-avisos.port';

/** Cuantos avisos trae la campanita al abrirse. */
const LIMITE_DE_LA_BANDEJA = 30;

export interface BandejaRespuesta {
  readonly avisos: readonly (AvisoEnVivo & { readonly leido: boolean })[];
  readonly noLeidos: number;
}

/**
 * La campanita de cualquier usuario autenticado.
 *
 * SIN `@Roles`: cada persona ve SOLO su bandeja, porque todas las consultas
 * llevan su id del token en el WHERE. No hay rol que pueda ver la de otro.
 *
 *   GET  /notificaciones            los ultimos avisos y el contador sin leer.
 *   POST /notificaciones/:id/leida  marca uno.
 *   POST /notificaciones/leidas     marca todos (al abrir el panel).
 *   SSE  /notificaciones/stream     los nuevos, en vivo, mientras este conectado.
 */
@Controller('notificaciones')
export class NotificacionesController {
  constructor(
    private readonly canal: CanalDeAvisosEnVivo,
    @Inject(TOKEN_SERVICE) private readonly tokens: TokenServicePort,
    @Inject(BANDEJA_DE_AVISOS) private readonly bandeja: BandejaDeAvisosPort,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  async listar(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<BandejaRespuesta> {
    const [avisos, noLeidos] = await Promise.all([
      this.bandeja.listar(usuario.id, LIMITE_DE_LA_BANDEJA),
      this.bandeja.contarNoLeidos(usuario.id),
    ]);

    return {
      avisos: avisos.map((a) => ({
        id: a.id,
        tipo: a.tipo,
        titulo: a.titulo,
        mensaje: a.mensaje,
        citaId: a.citaId,
        creadoEn: a.creadoEn.toISOString(),
        leido: a.leidoEn !== null,
      })),
      noLeidos,
    };
  }

  @Post('leidas')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async marcarTodas(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<{ marcados: number }> {
    return { marcados: await this.bandeja.marcarTodosLeidos(usuario.id) };
  }

  @Post(':id/leida')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(CsrfGuard)
  async marcarUna(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    if (!(await this.bandeja.marcarLeido(usuario.id, id))) {
      throw new NotFoundException('Aviso no encontrado');
    }
  }

  @Sse('stream')
  stream(@UsuarioActual() usuario: UsuarioAutenticado): Observable<MessageEvent> {
    const credencial = {
      sub: usuario.id,
      rol: usuario.rol,
      sid: usuario.sesionId,
      exp: usuario.expiraEn,
    };
    const verificar = () =>
      this.tokens.sesionVigente(credencial).catch(() => false);
    const revocada = timer(5_000, 5_000).pipe(
      exhaustMap(verificar),
      filter((vigente) => !vigente),
    );

    return this.canal
      .flujoPara(usuario, Math.max(0, usuario.expiraEn * 1000 - Date.now()))
      .pipe(
        concatMap(async (evento) => ({ evento, vigente: await verificar() })),
        takeWhile(({ vigente }) => vigente),
        map(({ evento }) => evento),
        takeUntil(revocada),
      );
  }
}
