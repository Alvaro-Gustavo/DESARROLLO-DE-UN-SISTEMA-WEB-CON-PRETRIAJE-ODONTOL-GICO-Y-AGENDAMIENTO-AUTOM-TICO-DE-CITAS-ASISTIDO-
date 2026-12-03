import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { OPCIONES_DE_SUBIDA } from '../../../servicios-portal/presentation/opciones-de-subida';
import { ActualizarDoctorUseCase } from '../../application/use-cases/actualizar-doctor.use-case';
import { GestionarMiPerfilPublicoUseCase } from '../../application/use-cases/gestionar-mi-perfil-publico.use-case';
import { ListarDoctoresUseCase } from '../../application/use-cases/listar-doctores.use-case';
import { ObtenerDoctorUseCase } from '../../application/use-cases/obtener-doctor.use-case';
import { ObtenerMiPerfilUseCase } from '../../application/use-cases/obtener-mi-perfil.use-case';
import { RegistrarDoctorUseCase } from '../../application/use-cases/registrar-doctor.use-case';
import {
  DoctorRespuesta,
  PaginaRespuesta,
  aDoctorRespuesta,
  aPaginaRespuesta,
} from '../doctor.respuesta';
import { ActualizarDoctorDto } from '../dtos/actualizar-doctor.dto';
import { ActualizarMiPerfilPublicoDto } from '../dtos/actualizar-mi-perfil-publico.dto';
import { CrearDoctorDto } from '../dtos/crear-doctor.dto';
import { ListarDoctoresQueryDto } from '../dtos/listar-doctores.query.dto';

/**
 * API del cuadro profesional.
 *
 * No lleva @Publico en ningun metodo, asi que JwtAuthGuard —global— exige token
 * valido en todos. La autorizacion se reparte en dos niveles, igual que en
 * Pacientes:
 *
 *   - @Roles decide quien puede LLAMAR al endpoint. Decision de rol puro, se
 *     resuelve sin tocar la base.
 *   - El caso de uso decide si ESE recurso corresponde al solicitante, y si la
 *     accion concreta le esta permitida. Ambas exigen cargar el recurso o mirar
 *     el cuerpo, asi que no caben en un guard (ASVS V4.1.3).
 */
@Controller('doctores')
export class DoctoresController {
  constructor(
    private readonly registrarDoctor: RegistrarDoctorUseCase,
    private readonly obtenerDoctor: ObtenerDoctorUseCase,
    private readonly obtenerMiPerfil: ObtenerMiPerfilUseCase,
    private readonly listarDoctores: ListarDoctoresUseCase,
    private readonly actualizarDoctor: ActualizarDoctorUseCase,
    private readonly perfilPublico: GestionarMiPerfilPublicoUseCase,
  ) {}

  /**
   * Alta de perfil profesional. SOLO SUPERADMIN.
   *
   * Mas restrictivo que el alta de pacientes, donde recepcion tambien puede, y
   * es deliberado: crear un perfil de doctor concede autoridad clinica —quien
   * lo tiene puede figurar como responsable de un tratamiento—. Registrar a un
   * paciente no concede nada.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN)
  async crear(@Body() dto: CrearDoctorDto): Promise<DoctorRespuesta> {
    const doctor = await this.registrarDoctor.ejecutar({
      usuarioId: dto.usuarioId,
      especialidad: dto.especialidad,
      numeroColegiatura: dto.numeroColegiatura,
    });

    return aDoctorRespuesta(doctor);
  }

  /**
   * Cuadro profesional paginado. Restringido al personal.
   *
   * Un paciente NO entra: aunque para agendar necesitara elegir odontologo, ese
   * caso lo resolvera el modulo de Citas con una proyeccion propia que no
   * exponga el numero de colegiatura ni el usuarioId.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
    /*
      PACIENTE entra aqui en el cierre de la fase 4, y es una dependencia del
      autoservicio, no una comodidad: para reservar hay que elegir profesional, y
      sin este listado la pantalla del paciente no tendria nada que ofrecer.

      ES SEGURO POR LO QUE LA RESPUESTA *NO* LLEVA. `DoctorRespuesta` expone
      id, usuarioId, especialidad, numero de colegiatura y fecha de alta — y
      ningun dato personal: no hay nombre, ni correo, ni telefono. La
      especialidad y la colegiatura son informacion profesional publica; un
      paciente que va a elegir odontologo tiene mas derecho a verlas que nadie.

      No hace falta estrechar la superficie para este rol, y conviene no hacerlo:
      una respuesta distinta por rol son dos formas que mantener sincronizadas, y
      la que se queda atras es siempre la que menos se mira.
    */
    RolUsuario.PACIENTE,
  )
  async listar(
    @Query() query: ListarDoctoresQueryDto,
  ): Promise<PaginaRespuesta<DoctorRespuesta>> {
    const pagina = await this.listarDoctores.ejecutar({
      texto: query.texto,
      especialidad: query.especialidad,
      pagina: query.pagina,
      tamanoPagina: query.tamanoPagina,
    });

    return aPaginaRespuesta(pagina);
  }

  /**
   * "Mi perfil" del odontologo titular.
   *
   * DEBE declararse ANTES de @Get(':id'). Nest resuelve las rutas en el orden
   * en que se registran los metodos: si :id fuera primero, capturaria la cadena
   * 'mi-perfil' como identificador y ParseUUIDPipe responderia 400 a un
   * endpoint perfectamente valido.
   *
   * Sin @Roles: cualquiera autenticado puede pedir SU perfil. Quien no tenga
   * —recepcion, un paciente— recibe 404, que es la respuesta correcta.
   */
  @Get('mi-perfil')
  @HttpCode(HttpStatus.OK)
  async miPerfil(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DoctorRespuesta> {
    const doctor = await this.obtenerMiPerfil.ejecutar(
      this.aSolicitante(usuario),
    );

    return aDoctorRespuesta(doctor);
  }

  /**
   * Texto del perfil publico propio (directorio «Nuestro equipo»).
   *
   * DECLARADO ANTES DE @Patch(':id') por la misma razon que el GET: 'mi-perfil'
   * encajaria en `:id` y ParseUUIDPipe responderia 400. El perfil sale del
   * token; no hay identificador que manipular.
   */
  @Patch('mi-perfil')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async actualizarMiPerfilPublico(
    @Body() dto: ActualizarMiPerfilPublicoDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DoctorRespuesta> {
    const doctor = await this.perfilPublico.actualizarTexto(
      { nombrePublico: dto.nombrePublico, descripcionCorta: dto.descripcionCorta },
      this.aSolicitante(usuario),
    );

    return aDoctorRespuesta(doctor);
  }

  /**
   * Foto del perfil publico. Multipart con un unico campo `imagen` y los mismos
   * limites que el CMS de recepcion (`OPCIONES_DE_SUBIDA`); la firma real se
   * verifica en el caso de uso.
   */
  @Post('mi-perfil/foto')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  @UseInterceptors(FileInterceptor('imagen', OPCIONES_DE_SUBIDA))
  async subirMiFoto(
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DoctorRespuesta> {
    if (archivo === undefined || archivo.buffer === undefined) {
      throw new BadRequestException(
        'Adjunte la imagen en el campo «imagen» del formulario',
      );
    }

    const doctor = await this.perfilPublico.reemplazarFoto(
      archivo.buffer,
      this.aSolicitante(usuario),
    );

    return aDoctorRespuesta(doctor);
  }

  /** Retira la foto conservando el resto del perfil. */
  @Delete('mi-perfil/foto')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.ODONTOLOGO)
  async quitarMiFoto(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DoctorRespuesta> {
    const doctor = await this.perfilPublico.quitarFoto(
      this.aSolicitante(usuario),
    );

    return aDoctorRespuesta(doctor);
  }

  /**
   * Perfil concreto. Sin @Roles a proposito: el personal ve cualquiera y un
   * odontologo el suyo; esa segunda regla necesita cargar el recurso. La decide
   * ObtenerDoctorUseCase, que responde 404 —no 403— cuando el perfil existe
   * pero es de otro.
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DoctorRespuesta> {
    const doctor = await this.obtenerDoctor.ejecutar(
      id,
      this.aSolicitante(usuario),
    );

    return aDoctorRespuesta(doctor);
  }

  /**
   * Rectificacion de datos profesionales.
   *
   * El titular puede corregir su especialidad, pero NO su numero de
   * colegiatura: es la credencial que acredita su habilitacion, y reescribirla
   * permitiria atribuirse la matricula de otro colega. Solo SUPERADMIN.
   * Cualquier otro recibe 403 al intentarlo — y 403, no 404, porque el doctor
   * sabe que su perfil existe.
   */
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async actualizar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ActualizarDoctorDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DoctorRespuesta> {
    const doctor = await this.actualizarDoctor.ejecutar(
      id,
      {
        especialidad: dto.especialidad,
        numeroColegiatura: dto.numeroColegiatura,
      },
      this.aSolicitante(usuario),
    );

    return aDoctorRespuesta(doctor);
  }

  /**
   * La identidad del token, con la forma que espera la capa de aplicacion.
   *
   * `usuario` nunca es undefined aqui: ningun metodo de este controlador lleva
   * @Publico, asi que JwtAuthGuard ya lanzo 401 si no pudo resolverla.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
