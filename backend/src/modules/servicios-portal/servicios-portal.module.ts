import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';

import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import {
  GestionarServiciosDelPortalUseCase,
  ListarVitrinaUseCase,
} from './application/use-cases/gestionar-servicios.use-cases';
import { ALMACEN_DE_IMAGENES } from './domain/ports/almacen-de-imagenes.port';
import { SERVICIO_PORTAL_REPOSITORY } from './domain/ports/servicio-portal.repository.port';
import { AlmacenEnDisco } from './infrastructure/almacenamiento/almacen-en-disco';
import { ServidoDeImagenesMiddleware } from './infrastructure/almacenamiento/servido-de-imagenes.middleware';
import { PrismaServicioPortalRepository } from './infrastructure/persistence/prisma-servicio-portal.repository';
import { ServiciosPortalController } from './presentation/controllers/servicios-portal.controller';

/**
 * Modulo del gestor de contenidos del portal (mini-CMS).
 *
 * NO IMPORTA NINGUN OTRO MODULO, y es el unico del sistema del que eso se puede
 * decir sin matices: no consume un puerto de nadie, no resuelve perfiles, no
 * necesita el reloj. La razon es que su tabla no tiene ni una clave foranea — un
 * servicio del portal no pertenece a un doctor, no se agenda y no se cobra.
 *
 * Esa independencia es lo que hace seguro que su lectura sea @Publico: no hay
 * nada que unir, asi que no hay forma de que una respuesta de aqui revele un
 * dato de un paciente, una cita o un importe.
 *
 * NO REGISTRA `MulterModule`. La configuracion de la subida —almacenamiento en
 * memoria, tope de 2 MiB, filtro de tipo— va en el propio `FileInterceptor` del
 * controlador. `MulterModule.register` la haria global al modulo, y entonces una
 * subida futura con otros limites tendria que pelearse con los de este. Atada al
 * interceptor, cada endpoint declara los suyos donde se leen.
 *
 * SIRVE LAS IMAGENES CON SU PROPIO MIDDLEWARE, no con `ServeStaticModule`: con
 * ese paquete las imagenes devolvian el 404 de la aplicacion aunque estuvieran en
 * disco, y el middleware propio ademas evita una dependencia que salta a ESM en
 * su siguiente mayor. Ver `ServidoDeImagenesMiddleware`.
 */
@Module({
  controllers: [ServiciosPortalController],
  providers: [
    ListarVitrinaUseCase,
    GestionarServiciosDelPortalUseCase,
    PrismaService,
    CsrfGuard,
    { provide: SERVICIO_PORTAL_REPOSITORY, useClass: PrismaServicioPortalRepository },
    /*
      EL ALMACEN DE IMAGENES, detras de un puerto aunque hoy escriba en el disco
      local.

      No es anticipacion gratuita: es lo que permite probar los casos de uso sin
      tocar el sistema de archivos, y lo que hara que mover esto a S3 o a un
      volumen compartido sea un adaptador nuevo en vez de una reescritura. El
      razonamiento completo —y el precio de guardar en disco, que los archivos NO
      entran en el `pg_dump`— esta en el puerto.
    */
    { provide: ALMACEN_DE_IMAGENES, useClass: AlmacenEnDisco },
  ],
})
export class ServiciosPortalModule implements NestModule {
  /**
   * Engancha el servido de imagenes bajo `/uploads`.
   *
   * LA RUTA COINCIDE CON EL CHECK DE LA COLUMNA. `chk_servicio_imagen_es_local`
   * exige que `imagen_url` empiece por '/uploads/', asi que este prefijo y ese
   * CHECK son dos declaraciones del mismo acuerdo y tienen que moverse juntas. Una
   * prueba E2E sube una imagen y la descarga de la ruta devuelta, que es lo unico
   * que detectaria que se han separado.
   *
   * `{*ruta}` es la sintaxis de comodin de Express 5: el `*` suelto que valia en
   * Express 4 ya no se admite, y usarlo aqui reventaria al arrancar.
   */
  configure(consumidor: MiddlewareConsumer): void {
    consumidor.apply(ServidoDeImagenesMiddleware).forRoutes('/uploads/{*ruta}');
  }
}
