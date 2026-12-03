import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { CifradorPort } from '../../domain/ports/cifrador.port';

/** AES-256 en modo GCM: cifrado y autenticacion en una sola pasada. */
const ALGORITMO = 'aes-256-gcm';

/**
 * 96 bits, el tamano recomendado por NIST SP 800-38D para GCM.
 *
 * No es arbitrario ni "lo que cabia": con 96 bits el IV se usa tal cual, y con
 * cualquier otra longitud GCM lo pasa antes por GHASH. Ademas de ahorrar ese
 * paso, 96 bits es el tamano para el que esta calculado el limite de seguridad
 * de la construccion.
 */
const LONGITUD_IV = 12;

/** 128 bits, el tamano completo de la etiqueta GCM. Truncarla debilita la autenticacion. */
const LONGITUD_TAG = 16;

/** 32 bytes = 256 bits. Lo exige el algoritmo, no una preferencia. */
const LONGITUD_CLAVE = 32;

/**
 * El contenido descifrado no supero la verificacion de integridad.
 *
 * NO extiende DomainError a proposito, y la consecuencia es intencionada: el
 * filtro global lo clasifica como desconocido y responde 500. Es lo correcto.
 * Un fallo de autenticacion GCM no es culpa del cliente ni un dato mal
 * introducido: significa que los bytes de la base no son los que se escribieron.
 * Devolver un 400 lo presentaria como un error de peticion y lo enterraria entre
 * las validaciones rutinarias, cuando es un incidente de integridad que alguien
 * tiene que mirar.
 */
export class ContenidoClinicoCorruptoError extends Error {
  constructor(causa: unknown) {
    super(
      'El contenido clinico no supero la verificacion de integridad AES-GCM. ' +
        'Los bytes almacenados no son los que se cifraron, o la clave maestra ' +
        'no es la que se uso para cifrarlos.',
    );
    this.name = 'ContenidoClinicoCorruptoError';
    this.cause = causa;
  }
}

/**
 * Adaptador de cifrado AES-256-GCM para los campos clinicos.
 *
 * POR QUE GCM Y NO CBC. GCM es cifrado autenticado: produce, ademas del texto
 * cifrado, una etiqueta que se verifica al descifrar. Con CBC —o cualquier modo
 * sin autenticar— un atacante con acceso de escritura a la base puede voltear
 * bits del texto cifrado y el descifrado devuelve basura en silencio, o texto
 * plausible si el ataque esta bien construido. En un historial medico eso
 * significa que un diagnostico puede alterarse sin dejar rastro. Con GCM la
 * etiqueta no cuadra y el descifrado falla ruidosamente.
 *
 * FORMATO DEL SOBRE, todo en un unico BYTEA:
 *
 *     [ IV: 12 bytes ][ TAG: 16 bytes ][ TEXTO CIFRADO: n bytes ]
 *
 * El IV y la etiqueta viajan junto al dato y NO son secretos —el IV solo debe
 * ser unico, no confidencial, y la etiqueta es publica por diseno—. Guardarlos
 * en columnas aparte habria obligado a mantener tres columnas sincronizadas y a
 * que cada consulta las recompusiera; un sobre autocontenido hace imposible el
 * estado a medias.
 *
 * EL IV ES ALEATORIO Y DISTINTO EN CADA CIFRADO. Es la regla que no se puede
 * romper en GCM: repetir un par (clave, IV) no filtra un mensaje, filtra la
 * clave de autenticacion y permite falsificar etiquetas para CUALQUIER mensaje.
 * Por eso no se deriva de nada relacionado con la fila —ni del id, ni de la
 * fecha—, sino de randomBytes.
 *
 * Como efecto visible: cifrar dos veces el mismo diagnostico produce dos sobres
 * distintos. Es deseable. Sobres iguales revelarian que dos pacientes tienen el
 * mismo diagnostico sin necesidad de descifrar nada.
 *
 * DONDE VIVE. En este modulo y no en `shared/`, siguiendo el criterio ya fijado
 * con el RELOJ: se mueve a compartido cuando un segundo modulo lo necesite, no
 * antes. Presupuestos y el ledger financiero no manejan datos de salud.
 */
@Injectable()
export class AesGcmCifrador implements CifradorPort {
  private readonly clave: Buffer;

  constructor(configService: ConfigService) {
    const claveHex = configService.get<string>('CIFRADO_CLAVE_MAESTRA');

    // env.validation.ts ya rechaza el arranque si falta o esta mal formada, asi
    // que esto no deberia dispararse nunca. Se comprueba igual porque el coste
    // es una linea y la alternativa —una clave corta aceptada en silencio por
    // Buffer.from— produciria un cifrado mucho mas debil de lo que aparenta.
    if (claveHex === undefined) {
      throw new Error(
        'CIFRADO_CLAVE_MAESTRA no esta definida. El modulo de fichas clinicas ' +
          'no puede arrancar sin clave de cifrado.',
      );
    }

    this.clave = Buffer.from(claveHex, 'hex');

    if (this.clave.length !== LONGITUD_CLAVE) {
      throw new Error(
        `CIFRADO_CLAVE_MAESTRA debe decodificar a ${LONGITUD_CLAVE} bytes; ` +
          `se obtuvieron ${this.clave.length}.`,
      );
    }
  }

  cifrar(textoEnClaro: string): Buffer {
    const iv = randomBytes(LONGITUD_IV);
    const cifrador = createCipheriv(ALGORITMO, this.clave, iv);

    const cifrado = Buffer.concat([
      cifrador.update(textoEnClaro, 'utf8'),
      cifrador.final(),
    ]);

    // getAuthTag() SOLO devuelve la etiqueta despues de final(). Llamarlo antes
    // lanza, y es la forma tipica de romper esta clase al refactorizarla.
    return Buffer.concat([iv, cifrador.getAuthTag(), cifrado]);
  }

  descifrar(sobre: Buffer): string {
    // Un sobre mas corto que la cabecera no es descifrable. Se comprueba antes
    // de trocear porque subarray() no falla con indices fuera de rango: devuelve
    // buffers vacios, y el error aparecería despues como un fallo de
    // autenticacion enganoso.
    if (sobre.length < LONGITUD_IV + LONGITUD_TAG) {
      throw new ContenidoClinicoCorruptoError(
        new Error(`Sobre de ${sobre.length} bytes: demasiado corto`),
      );
    }

    const iv = sobre.subarray(0, LONGITUD_IV);
    const tag = sobre.subarray(LONGITUD_IV, LONGITUD_IV + LONGITUD_TAG);
    const cifrado = sobre.subarray(LONGITUD_IV + LONGITUD_TAG);

    try {
      const descifrador = createDecipheriv(ALGORITMO, this.clave, iv);
      descifrador.setAuthTag(tag);

      return Buffer.concat([
        descifrador.update(cifrado),
        descifrador.final(),
      ]).toString('utf8');
    } catch (error) {
      // final() es quien verifica la etiqueta y lanza si no cuadra. Se envuelve
      // para que el log diga que fue un fallo de integridad y no un error
      // generico de crypto.
      throw new ContenidoClinicoCorruptoError(error);
    }
  }
}
