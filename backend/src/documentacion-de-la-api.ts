import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { RUTA_DE_LA_DOCUMENTACION } from './configuracion-de-la-aplicacion';

/**
 * Documentacion OpenAPI de la API, servida en `/api/docs`.
 *
 * QUE RESUELVE: el proyecto se declara alineado a OWASP ASVS 5.0 y no tenia
 * contrato publicado de sus rutas. Para la tesis hacia falta un anexo de API que
 * no fuera una lista escrita a mano —que se desincroniza al primer endpoint
 * nuevo—; esto lo deriva del codigo en cada arranque.
 *
 * LO QUE ESTE DOCUMENTO **SI** TIENE HOY: las rutas, sus verbos, los parametros
 * de ruta y los cuerpos de los DTO, porque Nest los descubre de los decoradores
 * que ya existen.
 *
 * LO QUE **NO** TIENE: descripciones por endpoint, ejemplos y formas de respuesta.
 * Eso exige decorar los controladores con `@ApiOperation` y `@ApiResponse`, y son
 * 62 rutas. Se deja fuera a proposito en vez de decorar unas pocas: una
 * documentacion a medias es peor que una esqueletica, porque el lector no sabe si
 * lo que falta es que el endpoint no lo tiene o que nadie lo escribio.
 *
 * LAS DOS FORMAS DE AUTENTICARSE SE DECLARAN, y no es adorno: `JwtAuthGuard` lee
 * el token de la cookie HttpOnly `duodent_session` —el canal del navegador— y,
 * si no esta, de `Authorization: Bearer`, que es el canal de los clientes que no
 * son navegadores. Documentar solo el Bearer daria a entender que el portal
 * funciona asi, y es precisamente el modo que evitamos para que un XSS no se
 * lleve la credencial.
 *
 * ADVERTENCIA QUE VA EN LA PROPIA DESCRIPCION: el boton «Try it out» de Swagger
 * UI no sirve para los metodos mutantes con cookie. El `CsrfGuard` exige la
 * cabecera de doble envio, y Swagger UI no la pone. Decirlo aqui ahorra el rato
 * de perseguir un 403 que es el sistema funcionando.
 */
export function montarDocumentacion(app: INestApplication): void {
  const configuracion = new DocumentBuilder()
    .setTitle('Duodent API')
    .setDescription(
      'API del sistema de gestion de la clinica dental Duodent. ' +
        'Toda ruta nace protegida: el guard de autenticacion es global y solo se ' +
        'exime con @Publico(). La autorizacion tiene dos capas (rol y recurso), ' +
        'asi que un 403 puede venir del rol o del caso de uso. ' +
        'NOTA: «Try it out» no funciona con cookie en metodos mutantes, porque el ' +
        'guard CSRF exige la cabecera de doble envio que esta interfaz no envia; ' +
        'use el esquema Bearer con el accessToken que devuelve POST /auth/login.',
    )
    .setVersion('1.0')
    .addCookieAuth('duodent_session', {
      type: 'apiKey',
      in: 'cookie',
      description:
        'Cookie HttpOnly de sesion. La pone POST /auth/login y el navegador la ' +
        'adjunta sola; JavaScript no puede leerla.',
    })
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description:
        'Via alternativa para clientes que no son navegadores. No necesita CSRF.',
    })
    .build();

  const documento = SwaggerModule.createDocument(app, configuracion);

  SwaggerModule.setup(RUTA_DE_LA_DOCUMENTACION, app, documento, {
    // Que el token sobreviva a un recargado de la pagina: sin esto hay que
    // volver a pegarlo en cada prueba.
    swaggerOptions: { persistAuthorization: true },
  });
}
