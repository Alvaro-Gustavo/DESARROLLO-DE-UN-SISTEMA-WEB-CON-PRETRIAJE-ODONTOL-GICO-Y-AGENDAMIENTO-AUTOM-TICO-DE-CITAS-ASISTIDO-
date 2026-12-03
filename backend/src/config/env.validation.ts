import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
} from 'class-validator';

export enum Entorno {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

/**
 * Contrato de las variables de entorno.
 *
 * Se valida al arrancar, no en el primer uso. Un secreto ausente debe tumbar
 * el proceso en el segundo 0, no provocar un 500 a las tres semanas cuando un
 * usuario intente algo que nadie probo (fail fast, ASVS V14.1.1).
 */
export class VariablesEntorno {
  @IsEnum(Entorno, {
    message: 'NODE_ENV debe ser development, production o test',
  })
  NODE_ENV!: Entorno;

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT!: number;

  @IsString()
  @IsNotEmpty({ message: 'DATABASE_URL es obligatoria' })
  DATABASE_URL!: string;

  /**
   * 32 caracteres minimo. Un secreto corto hace viable el ataque offline
   * contra la firma del JWT: se prueban candidatos hasta que la firma cuadre.
   */
  @IsString()
  @MinLength(32, {
    message: 'JWT_SECRET debe tener al menos 32 caracteres',
  })
  JWT_SECRET!: string;

  /** Vida del access token. Corta a proposito: no hay revocacion inmediata de JWT. */
  @IsInt()
  @Min(60, { message: 'JWT_ACCESS_TTL_SEGUNDOS debe ser al menos 60' })
  @Max(86400)
  JWT_ACCESS_TTL_SEGUNDOS!: number;

  /**
   * Vida del refresh token. Puede ser larga —dias— porque, a diferencia del
   * access token, este SI es revocable: vive en la tabla refresh_tokens y se
   * invalida al instante. El techo de 30 dias acota la ventana de un token
   * robado que nunca llegue a usarse.
   */
  @IsInt()
  @Min(3600, { message: 'JWT_REFRESH_TTL_SEGUNDOS debe ser al menos 3600' })
  @Max(2592000, { message: 'JWT_REFRESH_TTL_SEGUNDOS no debe superar 30 dias' })
  JWT_REFRESH_TTL_SEGUNDOS!: number;

  /**
   * Clave maestra del cifrado de datos clinicos: 64 caracteres hexadecimales,
   * que son los 32 bytes exactos que exige AES-256.
   *
   * La longitud se valida aqui y no al primer uso por el mismo motivo que el
   * resto: una clave mal formada debe tumbar el proceso en el segundo 0. Si se
   * descubriera al cifrar la primera ficha, el fallo aparecería en mitad de una
   * consulta medica, con el diagnostico ya escrito y sin sitio donde guardarlo.
   *
   * Es una variable SEPARADA de JWT_SECRET a proposito. Reutilizar el secreto de
   * firma para cifrar datos de salud significa que filtrar uno compromete los
   * dos, y que rotar el de sesiones —operacion rutinaria— volveria ilegible el
   * historial clinico entero.
   *
   * El regex exige minusculas: `Buffer.from(clave, 'hex')` acepta mayusculas y
   * tambien acepta en silencio una cadena con caracteres no hexadecimales,
   * truncando en el primero invalido. Una clave de 64 caracteres con una errata
   * produciria asi una clave corta, valida para Node y mucho mas debil de lo
   * que aparenta.
   */
  @IsString()
  @Matches(/^[0-9a-f]{64}$/, {
    message:
      'CIFRADO_CLAVE_MAESTRA debe ser exactamente 64 caracteres hexadecimales en minuscula (32 bytes). Genere una con: openssl rand -hex 32',
  })
  CIFRADO_CLAVE_MAESTRA!: string;

  /**
   * Clave de Google AI Studio (Gemini), proveedor del Modulo 6.
   *
   * OPCIONAL a proposito, a diferencia de todas las anteriores. Exigirla
   * impediria arrancar el backend a quien solo trabaje en agenda, fichas o
   * caja, y convertiria una funcion opcional en un requisito de arranque. Sin
   * ella el sistema levanta completo y solo los endpoints de asistencia
   * responden 503.
   *
   * No se valida el formato: el prefijo de las claves lo decide el proveedor y
   * puede cambiar sin avisar. Una comprobacion de forma daria falsos negativos
   * el dia que cambie, y no protege de nada — una clave con el prefijo correcto
   * pero invalida falla igual en la primera llamada.
   */
  @IsOptional()
  @IsString()
  GEMINI_API_KEY?: string;

  /**
   * Version exacta del modelo, configurable sin tocar codigo.
   *
   * Existe porque `triaje_sesiones.modelo` guarda este valor y la evaluacion del
   * clasificador se agrupa por el: poder subir de version es una necesidad real,
   * y hacerlo editando una constante obligaria a recompilar y desplegar para un
   * cambio que es de configuracion.
   */
  @IsOptional()
  @IsString()
  GEMINI_MODELO?: string;

  /**
   * Cliente OAuth 2.0 de Google para el inicio de sesion por redireccion
   * (`GET /auth/google` -> Google -> `GET /auth/google/callback`).
   *
   * LAS TRES VARIABLES VAN JUNTAS Y SON OPCIONALES: sin cualquiera de ellas el
   * backend arranca completo y `GET /auth/google` devuelve al usuario a
   * `/login?error=google-no-configurado`. El login con contrasena no depende de
   * esto.
   *
   * `GOOGLE_CLIENT_SECRET` SI ES UN SECRETO —a diferencia del identificador—:
   * con el se canjea el codigo de autorizacion por los tokens. Nunca se registra
   * ni sale del backend.
   *
   * `GOOGLE_CALLBACK_URL` es la URL que se registra en Google Cloud como
   * «URI de redireccionamiento autorizado». Debe apuntar al ORIGEN DEL FRONTEND
   * (p. ej. http://localhost:3001/auth/google/callback), que la reenvia al
   * backend por el proxy: asi las cookies de sesion quedan en el dominio que las
   * va a usar.
   */
  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_SECRET?: string;

  @ValidateIf(conValor)
  @IsUrl(
    { require_tld: false, require_protocol: true },
    { message: 'GOOGLE_CALLBACK_URL debe ser una URL absoluta (http://... o https://...)' },
  )
  GOOGLE_CALLBACK_URL?: string;

  @IsOptional()
  @IsString()
  FACEBOOK_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  FACEBOOK_CLIENT_SECRET?: string;

  @ValidateIf(conValor)
  @IsUrl({ require_tld: false, require_protocol: true })
  FACEBOOK_CALLBACK_URL?: string;

  @ValidateIf(conValor)
  @Matches(/^v\d+\.\d+$/u)
  FACEBOOK_GRAPH_VERSION?: string;

  /**
   * Servidor SMTP de los correos transaccionales (Nodemailer).
   *
   * OPCIONAL, con el mismo criterio que Gemini y Google: sin `SMTP_HOST` el
   * backend arranca y los avisos se ENCOLAN igual en `notificaciones`; el
   * despachador no los envia hasta que haya servidor, y entonces salen los
   * pendientes. Ningun flujo de citas falla por no tener correo.
   *
   * Sirve cualquier proveedor con SMTP: Gmail (contrasena de aplicacion),
   * SendGrid (`smtp.sendgrid.net`, usuario `apikey`), Resend
   * (`smtp.resend.com`, usuario `resend`), Mailtrap para pruebas...
   */
  @IsOptional()
  @IsString()
  SMTP_HOST?: string;

  /**
   * Que proxies se consideran de confianza para leer `X-Forwarded-For` (valor
   * de `trust proxy` de Express). Por defecto `loopback`: el proxy de Next en
   * la misma maquina. En un despliegue con Caddy y Next en contenedores, las
   * IP de esa red (p. ej. `loopback, uniquelocal`). NUNCA `true`: confiaria en
   * la cabecera que mande cualquiera y la IP auditada seria la que el cliente
   * quisiera.
   */
  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  /** Texto y no numero: un `SMTP_PORT=` vacio se convertiria en 0 antes de validar. */
  @ValidateIf(conValor)
  @Matches(/^(6553[0-5]|655[0-2]\d|65[0-4]\d{2}|6[0-4]\d{3}|[1-5]\d{4}|[1-9]\d{0,3})$/u, {
    message: 'SMTP_PORT debe ser un puerto entre 1 y 65535',
  })
  SMTP_PORT?: string;

  /** `true` para TLS implicito (puerto 465); en 587 se negocia STARTTLS. */
  @ValidateIf(conValor)
  @IsIn(['true', 'false'], { message: 'SMTP_SEGURO debe ser true o false' })
  SMTP_SEGURO?: string;

  @IsOptional()
  @IsString()
  SMTP_USUARIO?: string;

  @IsOptional()
  @IsString()
  SMTP_CONTRASENA?: string;

  /** Remitente visible, p. ej. `Duodent <citas@clinica.bo>`. */
  @IsOptional()
  @IsString()
  CORREO_REMITENTE?: string;

  /**
   * URL publica del portal, para los enlaces de los correos («ver mi cita»).
   * Sin ella los correos salen sin enlace: un enlace a localhost en el correo de
   * un paciente seria peor que ninguno.
   */
  @ValidateIf(conValor)
  @IsUrl(
    { require_tld: false, require_protocol: true },
    { message: 'URL_PUBLICA_FRONTEND debe ser una URL absoluta' },
  )
  URL_PUBLICA_FRONTEND?: string;
}

/**
 * Para las variables OPCIONALES con formato (URL, puerto...): solo se validan si
 * traen valor. `KEY=` en un .env llega como cadena vacia, y `@IsOptional` solo
 * se salta `undefined`/`null`: sin esto, copiar el .env.example con los huecos
 * vacios impediria arrancar.
 */
function conValor(_objeto: object, valor: unknown): boolean {
  return valor !== undefined && valor !== null && String(valor).trim() !== '';
}

/**
 * Se pasa a ConfigModule.forRoot({ validate }). Nest la ejecuta antes de
 * instanciar ningun provider.
 */
export function validarEntorno(
  configuracionCruda: Record<string, unknown>,
): VariablesEntorno {
  const validada = plainToInstance(VariablesEntorno, configuracionCruda, {
    enableImplicitConversion: true, // las env vars llegan siempre como string
  });

  const errores = validateSync(validada, {
    skipMissingProperties: false,
    whitelist: false,
  });

  if (errores.length > 0) {
    const detalle = errores
      .map((error) => {
        const restricciones = Object.values(error.constraints ?? {});
        return `  - ${error.property}: ${restricciones.join(', ')}`;
      })
      .join('\n');

    // El mensaje nombra la variable que falta, nunca su valor: este texto
    // acaba en logs de arranque que no siempre son privados.
    throw new Error(
      `\nConfiguracion de entorno invalida. La aplicacion no arranca:\n${detalle}\n\n` +
        `Revise su archivo .env (vea .env.example).\n`,
    );
  }

  return validada;
}
