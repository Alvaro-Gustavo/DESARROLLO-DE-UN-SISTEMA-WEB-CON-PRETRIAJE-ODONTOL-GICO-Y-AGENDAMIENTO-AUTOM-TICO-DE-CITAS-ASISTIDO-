import { Injectable, Logger } from '@nestjs/common';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';

import { AlmacenDeImagenesNoDisponibleError } from '../../domain/errors/servicios-portal.errors';
import { AlmacenDeImagenesPort } from '../../domain/ports/almacen-de-imagenes.port';

/**
 * Carpeta raiz de subidas, relativa al directorio del proceso.
 *
 * `process.cwd()` y NO `__dirname`: compilado, `__dirname` apunta a `dist/`, y la
 * carpeta de subidas quedaria dentro del artefacto de compilacion — de modo que
 * `nest build` o un despliegue nuevo la borraria con todo lo subido. Anclarla al
 * directorio de trabajo la deja junto al proyecto, donde sobrevive a la
 * recompilacion.
 */
export const RAIZ_DE_SUBIDAS = resolve(process.cwd(), 'uploads');

/** Subcarpeta de este modulo. Separa las imagenes del portal de lo que venga. */
export const CARPETA_DE_SERVICIOS = join(RAIZ_DE_SUBIDAS, 'servicios');

/** Prefijo con el que se sirven. Debe coincidir con el de ServeStaticModule. */
export const PREFIJO_PUBLICO = '/uploads/servicios';

/** Subcarpeta y prefijo de las portadas del catalogo de tratamientos. */
export const CARPETA_DE_TRATAMIENTOS = join(RAIZ_DE_SUBIDAS, 'tratamientos');
export const PREFIJO_PUBLICO_DE_TRATAMIENTOS = '/uploads/tratamientos';

/** Subcarpeta y prefijo de las fotos del perfil publico de los doctores. */
export const CARPETA_DE_DOCTORES = join(RAIZ_DE_SUBIDAS, 'doctores');
export const PREFIJO_PUBLICO_DE_DOCTORES = '/uploads/doctores';

/** Subcarpeta y prefijo de las imagenes de configuracion (el QR de cobro). */
export const CARPETA_DEL_SISTEMA = join(RAIZ_DE_SUBIDAS, 'sistema');
export const PREFIJO_PUBLICO_DEL_SISTEMA = '/uploads/sistema';

/**
 * Almacen de imagenes en el disco local.
 *
 * LA DEFENSA CONTRA EL RECORRIDO DE RUTAS ESTA AQUI Y ES DOBLE, porque es el
 * unico punto del sistema donde una cadena recibida por HTTP puede acabar
 * decidiendo en que parte del sistema de archivos se escribe:
 *
 *   1. El nombre lo genera `ImagenDeServicio.nombreDeArchivo`, que exige un UUID
 *      y le pega una extension derivada de la FIRMA del archivo. Nada del nombre
 *      original del cliente llega hasta aqui.
 *   2. Aun asi, este adaptador vuelve a comprobarlo: aplica `basename` y verifica
 *      que la ruta resuelta queda DENTRO de la carpeta. No confia en su llamante.
 *
 * La segunda parece redundante y es la que vale. La primera depende de que quien
 * llame use el value object; esta no depende de nadie. Si manana otro caso de uso
 * invocara `guardar` con una cadena sin pasar por el VO, seguiria sin poder
 * escribir fuera.
 */
export class AlmacenEnDiscoDeCarpeta implements AlmacenDeImagenesPort {
  private readonly logger = new Logger(this.constructor.name);

  /**
   * UNA CARPETA POR INSTANCIA, fijada al construir.
   *
   * Desde el 2026-10-09 hay dos consumidores —el portal y el catalogo de
   * tratamientos— y cada uno escribe y borra SOLO en la suya: la comprobacion de
   * prefijo de `borrar` impide que el catalogo borre una imagen del portal
   * aunque alguien escribiera esa ruta en su columna. Las dos defensas contra el
   * recorrido de rutas se aplican igual, con la carpeta de cada instancia.
   */
  constructor(
    private readonly carpeta: string,
    private readonly prefijo: string,
  ) {}

  async guardar(nombreDeArchivo: string, bytes: Uint8Array): Promise<string> {
    /*
      `basename` DESCARTA CUALQUIER COMPONENTE DE RUTA. '../../.env' se queda en
      '.env', y 'C:\\Windows\\x.png' en 'x.png'. Es la primera barrera y es
      barata.
    */
    const seguro = basename(nombreDeArchivo);

    if (seguro !== nombreDeArchivo || seguro.length === 0) {
      /*
        SI `basename` CAMBIO ALGO, SE RECHAZA en vez de usar el resultado
        saneado. Un nombre que contenia una barra no es un nombre que haya que
        corregir: es una senal de que algo va mal arriba, y continuar en silencio
        la ocultaria. Esto no deberia poder ocurrir —el VO genera el nombre— y
        por eso es un error interno y no un 400.
      */
      throw new Error(
        'El nombre de archivo contenia componentes de ruta; se rechaza por seguridad',
      );
    }

    const destino = join(this.carpeta, seguro);

    /*
      SEGUNDA BARRERA: se comprueba que la ruta RESUELTA siga dentro de la
      carpeta. Es lo que atrapa los casos que `basename` no cubre en algun caso
      limite de plataforma, y lo que hace que esta clase no dependa de la
      correccion de su llamante.

      El `+ sep` evita el falso positivo clasico: sin el, '/uploads/servicios-x'
      pasaria por empezar igual que '/uploads/servicios'.
    */
    if (!resolve(destino).startsWith(this.carpeta + sep)) {
      throw new Error(
        'La ruta de destino queda fuera de la carpeta de subidas; se rechaza',
      );
    }

    try {
      // `recursive: true` lo hace idempotente: no falla si la carpeta ya existe,
      // y la crea en el primer arranque sin necesidad de prepararla a mano.
      await mkdir(this.carpeta, { recursive: true });
      await writeFile(destino, bytes);
    } catch (error) {
      /*
        SE REGISTRA EL MOTIVO REAL Y SE DEVUELVE UNO GENERICO. El cliente recibe
        un 503 que le dice que reintente; el detalle —ENOSPC, EACCES— va al log,
        porque una ruta del sistema de archivos del servidor no es informacion que
        deba salir por HTTP.
      */
      this.logger.error(
        `No se pudo escribir la imagen en ${destino}`,
        error instanceof Error ? error.stack : String(error),
      );

      throw new AlmacenDeImagenesNoDisponibleError();
    }

    return `${this.prefijo}/${seguro}`;
  }

  /**
   * Borra el archivo de una ruta publica. Idempotente.
   *
   * ACEPTA `null` para que el llamante no tenga que comprobarlo: se invoca con
   * `servicio.imagenUrl`, que es nullable por naturaleza, y obligar a un `if` en
   * cada uno de los tres sitios que lo llaman solo multiplicaria las ocasiones de
   * olvidarlo.
   */
  async borrar(rutaPublica: string | null): Promise<void> {
    if (rutaPublica === null || rutaPublica.length === 0) {
      return;
    }

    /*
      SOLO SE BORRAN RUTAS DE ESTE ALMACEN. La comprobacion del prefijo no es
      cosmetica: esta funcion recibe un valor que vino de la BASE DE DATOS, y si
      alguien lograra escribir ahi una ruta arbitraria, un borrado posterior
      eliminaria un archivo cualquiera del servidor. El CHECK
      `chk_servicio_imagen_es_local` ya lo impide en la columna; esto lo impide
      tambien si ese CHECK desapareciera.
    */
    if (!rutaPublica.startsWith(`${this.prefijo}/`)) {
      this.logger.warn(
        `Se ignoro el borrado de una ruta ajena al almacen: ${rutaPublica}`,
      );
      return;
    }

    const nombre = basename(rutaPublica);
    const destino = join(this.carpeta, nombre);

    try {
      await unlink(destino);
    } catch (error) {
      /*
        QUE EL ARCHIVO NO ESTE *NO* ES UN FALLO.

        Lo que importa es el estado final: que no exista. ENOENT significa que ya
        se cumple. Lanzar aqui haria fallar el borrado de un servicio por culpa de
        un archivo que alguien limpio a mano, y dejaria la fila sin poder
        eliminarse.
      */
      const codigo = (error as { code?: string }).code;

      if (codigo === 'ENOENT') {
        return;
      }

      this.logger.warn(
        `No se pudo borrar ${destino}: queda huerfano en disco`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

/** El almacen del portal (mini-CMS): `uploads/servicios`. */
@Injectable()
export class AlmacenEnDisco extends AlmacenEnDiscoDeCarpeta {
  constructor() {
    super(CARPETA_DE_SERVICIOS, PREFIJO_PUBLICO);
  }
}

/**
 * El almacen de las portadas del catalogo: `uploads/tratamientos`.
 *
 * Vive junto al del portal y no en el modulo de tratamientos porque comparte
 * con el las dos barreras contra el recorrido de rutas, que no deben existir en
 * dos copias. El middleware que sirve `/uploads` ya publica esta subcarpeta.
 */
@Injectable()
export class AlmacenDePortadasDeTratamientos extends AlmacenEnDiscoDeCarpeta {
  constructor() {
    super(CARPETA_DE_TRATAMIENTOS, PREFIJO_PUBLICO_DE_TRATAMIENTOS);
  }
}

/**
 * El almacen de las fotos del directorio «Nuestro equipo»: `uploads/doctores`.
 * Debe coincidir con el CHECK `chk_doctor_foto_es_local`.
 */
@Injectable()
export class AlmacenDeFotosDeDoctores extends AlmacenEnDiscoDeCarpeta {
  constructor() {
    super(CARPETA_DE_DOCTORES, PREFIJO_PUBLICO_DE_DOCTORES);
  }
}

/**
 * El almacen del QR de cobro de la clinica: `uploads/sistema`.
 * Debe coincidir con el CHECK `chk_configuracion_qr_es_local`.
 *
 * CADA SUBIDA ES UN ARCHIVO NUEVO CON NOMBRE UUID, nunca un `qr-cobro.png` fijo:
 * el middleware sirve `/uploads` con un ano de cache inmutable, y un nombre fijo
 * haria que los navegadores siguieran mostrando el QR anterior despues de
 * cambiarlo — un paciente pagaria a la cuenta vieja.
 */
@Injectable()
export class AlmacenDelQrDeCobro extends AlmacenEnDiscoDeCarpeta {
  constructor() {
    super(CARPETA_DEL_SISTEMA, PREFIJO_PUBLICO_DEL_SISTEMA);
  }
}
