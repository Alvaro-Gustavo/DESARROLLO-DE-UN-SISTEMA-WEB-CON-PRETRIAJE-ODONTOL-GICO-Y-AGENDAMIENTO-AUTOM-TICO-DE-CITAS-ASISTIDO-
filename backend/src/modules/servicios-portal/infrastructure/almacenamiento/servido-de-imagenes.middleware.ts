import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';

import { RAIZ_DE_SUBIDAS } from './almacen-en-disco';

/**
 * Prefijo bajo el que se publican las imagenes.
 *
 * Tiene que coincidir con el `forRoutes` del modulo y con el CHECK
 * `chk_servicio_imagen_es_local` de la columna. Son tres declaraciones del mismo
 * acuerdo; la prueba E2E que sube una imagen y la descarga es lo unico que
 * detectaria que se han separado.
 */
export const PREFIJO_DE_RUTA = '/uploads';

/**
 * Sirve las imagenes subidas como archivos estaticos.
 *
 * ES UN MIDDLEWARE DEL MODULO Y NO `ServeStaticModule`.
 *
 * Se intento primero con `@nestjs/serve-static@5.0.5` y, construida la aplicacion
 * con `Test.createTestingModule` —como hacen las pruebas E2E—, toda peticion a
 * `/uploads/...` devolvia el 404 de Nest en JSON aunque el archivo estuviera en
 * disco. No se llego a aislar POR QUE; lo que si quedo medido es que el middleware
 * de modulo si funciona y que las pruebas lo certifican, asi que se tomo el camino
 * verificable en vez de seguir depurando una dependencia.
 *
 * Y ADEMAS QUITA ESA DEPENDENCIA, que no era inocua: `express.static` viene dentro
 * de Express, ya presente via `@nestjs/platform-express`. `@nestjs/serve-static`
 * salta de la 5.0.5 a la 12.0.0, que es ESM puro y exige Nest 12 — el mismo patron
 * que obligo a fijar `@nestjs/schedule` en la 6.1.3. Un paquete menos atado a una
 * version CJS es un problema menos el dia de la actualizacion.
 */
@Injectable()
export class ServidoDeImagenesMiddleware implements NestMiddleware {
  /**
   * Se construye UNA vez y se reutiliza en cada peticion.
   *
   * `express.static` devuelve una funcion con estado propio; crearla por peticion
   * repetiria el trabajo de resolver opciones en cada imagen que pida el portal.
   */
  private readonly servir = express.static(RAIZ_DE_SUBIDAS, {
    /*
      SIN INDICE. Esta carpeta no tiene pagina de inicio, y servir un `index.html`
      que alguien dejara ahi seria contenido no previsto bajo el dominio del
      backend.
    */
    index: false,

    /*
      SIN LISTADO DE DIRECTORIO. Es el valor por omision de `express.static`, pero
      se declara porque importa: con listado, pedir `/uploads/servicios/` enumeraria
      todas las imagenes de la clinica, incluidas las de servicios despublicados
      que no deberian ser alcanzables.
    */
    redirect: false,

    /*
      UN ANO DE CACHE INMUTABLE, y es seguro por una propiedad del nombre: cada
      subida genera un UUID NUEVO, asi que reemplazar la foto de un servicio cambia
      la ruta. No hay forma de que un navegador sirva una version vieja de una ruta
      dada. Con nombres fijos esta cabecera seria un error grave.
    */
    maxAge: '365d',
    immutable: true,

    /*
      `fallthrough: true` —el valor por omision, declarado a proposito—: si el
      archivo no esta, se pasa al siguiente manejador y acaba en el 404 normal de
      la aplicacion. Con `false`, express.static generaria su propio error y la
      respuesta no pasaria por `AllExceptionsFilter`, de modo que un 404 de imagen
      no quedaria registrado con su traceId como el resto.
    */
    fallthrough: true,

    /*
      NO SE SIRVEN ARCHIVOS OCULTOS. Es el valor por omision y aqui no hay ninguno,
      pero declararlo deja escrito que un `.algo` que acabara en esta carpeta por
      cualquier via no se publicaria.
    */
    dotfiles: 'ignore',
  });

  use(peticion: Request, respuesta: Response, siguiente: NextFunction): void {
    /*
      SE RECONSTRUYE LA RUTA RELATIVA DESDE `originalUrl`, Y ESTO ES LO QUE LAS
      PRUEBAS OBLIGARON A DESCUBRIR.

      Un middleware de modulo registrado con `forRoutes('/uploads/{*ruta}')` NO
      llega con la forma que `express.static` espera. Nest lo monta usando la ruta
      COMPLETA como punto de montaje, de modo que dentro del middleware:

        originalUrl = '/uploads/servicios/abc.png'
        baseUrl     = '/uploads/servicios/abc.png'   <- todo, no el prefijo
        url         = '/'                            <- vacio

      `express.static` resuelve el archivo a partir de `req.url`, asi que recibia
      '/' e intentaba servir el indice del directorio —desactivado— y caia al 404
      de la aplicacion con el archivo perfectamente guardado en disco. Es un 404
      que no tiene nada que ver con que el archivo exista, y por eso costo
      diagnosticarlo.

      La reconstruccion se hace desde `originalUrl`, que es el unico campo que
      conserva lo que el cliente pidio. Y NO se apunta la raiz estatica un nivel
      mas arriba, que seria el atajo tentador: habria publicado el directorio del
      proyecto entero, `.env` incluido.
    */
    const pedida = peticion.originalUrl.split('?')[0];
    const relativa = pedida.startsWith(PREFIJO_DE_RUTA)
      ? pedida.slice(PREFIJO_DE_RUTA.length) || '/'
      : pedida;

    const urlPrevia = peticion.url;
    peticion.url = relativa;

    this.servir(peticion, respuesta, (error?: unknown) => {
      /*
        SE RESTAURA LA URL SI EL ARCHIVO NO ESTABA.

        Con `fallthrough: true`, una imagen inexistente continua hacia el resto de
        la aplicacion. Dejar la URL reescrita haria que el 404 registrado por
        `AllExceptionsFilter` nombrara una ruta que el cliente nunca pidio.
      */
      peticion.url = urlPrevia;
      siguiente(error);
    });
  }
}
