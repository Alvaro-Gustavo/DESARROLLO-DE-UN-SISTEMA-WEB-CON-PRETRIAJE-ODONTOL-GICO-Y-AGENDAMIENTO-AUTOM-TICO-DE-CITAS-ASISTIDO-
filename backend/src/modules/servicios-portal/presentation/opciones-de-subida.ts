import { BadRequestException } from '@nestjs/common';
import { memoryStorage } from 'multer';

import {
  TAMANO_MAXIMO_BYTES,
  mimeDeclaradoEsAdmisible,
} from '../domain/value-objects/imagen-de-servicio.vo';

/**
 * Configuracion de multer para la subida de imagenes.
 *
 * `memoryStorage` Y NO `diskStorage`, que es la decision importante de este
 * bloque. Con `diskStorage`, multer escribe el archivo ANTES de que ninguna
 * logica nuestra lo haya visto: un PDF disfrazado de PNG quedaria en el disco y
 * habria que acordarse de borrarlo despues. En memoria, los bytes no tocan el
 * sistema de archivos hasta que la firma esta verificada, y si no lo esta,
 * desaparecen cuando el recolector pasa.
 *
 * COMPARTIDA desde el 2026-10-09 con la portada del catalogo de tratamientos
 * (`POST /tipos-tratamiento/:id/imagen`): mismo tope, mismo filtro, misma
 * verificacion por firma. Dos copias de estos limites acabarian divergiendo.
 *
 * El riesgo de `memoryStorage` —agotar la memoria con subidas grandes— lo acota
 * `limits.fileSize`, que multer aplica MIENTRAS lee el flujo: aborta en cuanto se
 * excede, sin bufferizar el resto. Con un tope de 2 MiB y endpoints que solo
 * alcanzan recepcion y los odontologos, no hay margen para que eso sea un
 * problema.
 *
 * `fileFilter` SOLO VE LO QUE EL CLIENTE DECLARA, y por eso no es la validacion
 * de verdad: rechaza en la puerta lo evidente y ahorra leer el cuerpo entero. La
 * garantia es la lectura de la firma, en `ImagenDeServicio.crear`. Ver la
 * cabecera de ese value object.
 */
export const OPCIONES_DE_SUBIDA = {
  storage: memoryStorage(),
  limits: {
    fileSize: TAMANO_MAXIMO_BYTES,
    /*
      UN SOLO ARCHIVO Y NINGUN CAMPO DE TEXTO en este endpoint. Acotar `files` a 1
      evita que una peticion con cien partes haga cien pasadas de validacion, y
      `fields: 0` deja claro que aqui no viaja nada mas que la imagen: el texto
      del servicio se edita por `PATCH`.
    */
    files: 1,
    fields: 0,
  },
  fileFilter: (
    _peticion: unknown,
    archivo: { mimetype: string },
    cb: (error: Error | null, acepta: boolean) => void,
  ): void => {
    if (!mimeDeclaradoEsAdmisible(archivo.mimetype)) {
      /*
        SE RECHAZA CON UN ERROR, no con `cb(null, false)`.

        `cb(null, false)` descarta el archivo en silencio y el manejador recibe
        `undefined`, que acabaria en un mensaje confuso del tipo «falta el
        archivo» cuando el archivo si llego. Con un error explicito, el cliente
        recibe un 400 que dice que formato se espera.
      */
      cb(
        new BadRequestException(
          'Se admiten unicamente imagenes PNG, JPEG o WebP',
        ),
        false,
      );
      return;
    }

    cb(null, true);
  },
};
