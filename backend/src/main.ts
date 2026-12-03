import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import {
  RUTA_DE_LA_DOCUMENTACION,
  configurarAplicacion,
} from './configuracion-de-la-aplicacion';
import { Entorno } from './config/env.validation';
import { montarDocumentacion } from './documentacion-de-la-api';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    // El filtro global ya formatea las respuestas de error.
    bufferLogs: true,
  });
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  /*
    CABECERAS DE SEGURIDAD, COOKIES Y VALIDACION, declaradas en un solo sitio.

    Vive en `configurarAplicacion` y no aqui porque las suites E2E construyen su
    propia aplicacion y nunca ejecutan este archivo. Con la configuracion
    repartida, anadir helmet en `main.ts` habria dejado las 1368 pruebas en verde
    sin haber ejercitado una sola cabecera.
  */
  configurarAplicacion(app);

  /*
    LA DOCUMENTACION NO SE PUBLICA EN PRODUCCION, y es una decision, no un olvido.

    `/api/docs` describe las 62 rutas, sus cuerpos y sus parametros: es un mapa
    completo de la superficie de ataque, servido sin autenticar. En desarrollo y
    en la defensa de la tesis eso es exactamente lo que se quiere; en un servidor
    expuesto es regalar el trabajo de reconocimiento (ASVS V14.3 — no revelar mas
    de lo necesario).

    Se decide con `NODE_ENV`, que ya esta validado al arrancar, en vez de con una
    variable nueva: una variable mas es una variable que alguien puede olvidar
    poner, y el olvido dejaria la documentacion abierta.
  */
  const entorno = config.get<Entorno>('NODE_ENV');

  if (entorno !== Entorno.Production) {
    montarDocumentacion(app);
  }

  const puerto = config.get<number>('PORT') ?? 3000;
  const servidor = await app.listen(puerto);

  /*
    KEEP-ALIVE MAS LARGO QUE LA PETICION MAS LENTA DEL SISTEMA.

    Node cierra las conexiones keep-alive a los 5 s por defecto. El frontend no
    llama al backend directamente: pasa por el proxy inverso de Next, que
    reutiliza conexiones, y una peticion que tarda mas que ese plazo muere con
    ECONNRESET —«socket hang up»— antes de que llegue la respuesta.

    NO ES TEORICO. Se descubrio en la verificacion en vivo del 2026-09-21:
    `POST /triaje` y `POST /faq-tratamientos` devolvian 500 a traves del proxy
    mientras respondian 201 y 200 llamando al backend directamente, en 5,0 s y
    7,3 s. El backend no registraba nada: la conexion se cortaba antes. Subir
    este valor fue el unico cambio, y las tres llamadas pasaron a completarse.

    El sintoma era especialmente enganoso porque el error aparecia como un 500
    generico del proxy, sin traceId y sin rastro en el log del servidor — se
    parecia a una caida del backend cuando el backend estaba sano.

    Los endpoints afectados son los del Modulo 6, que esperan a un proveedor
    externo y son por naturaleza los mas lentos del sistema. 65 s da margen de
    sobra sobre los ~30 s del peor caso observado (una llamada en frio).

    `headersTimeout` debe ser MAYOR que `keepAliveTimeout`: si fuera menor, Node
    cerraria la conexion por cabeceras antes de que el keep-alive tuviera
    efecto, y el arreglo no serviria de nada.
  */
  servidor.keepAliveTimeout = 65_000;
  servidor.headersTimeout = 70_000;

  logger.log(`Duodent backend escuchando en el puerto ${puerto}`);

  if (entorno !== Entorno.Production) {
    logger.log(
      `Documentacion OpenAPI en http://localhost:${puerto}/${RUTA_DE_LA_DOCUMENTACION}`,
    );
  }
}

void bootstrap();
