import type { NextConfig } from 'next';

/**
 * Origen del backend NestJS. En desarrollo, localhost:3000.
 *
 * Se lee de entorno para que desplegar contra otro host no exija tocar codigo.
 * No lleva el prefijo NEXT_PUBLIC_ a proposito: esta URL la usa UNICAMENTE el
 * servidor de Next al reenviar la peticion. Exponerla al navegador invitaria a
 * llamar al backend directamente, que es justo lo que este proxy evita.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * SE CONGELA EN EL BUILD, NO SE LEE AL ARRANCAR. VERIFICADO EL 2026-10-06
 * ────────────────────────────────────────────────────────────────────────────
 *
 * «Desplegar contra otro host no exige tocar codigo» era cierto a medias y la
 * mitad que faltaba cuesta una tarde: `next build` resuelve los rewrites y
 * escribe los destinos ya sustituidos en `.next/routes-manifest.json`, y
 * `next start` sirve ESE manifiesto. Cambiar `BACKEND_URL` y reiniciar NO surte
 * efecto: hay que **reconstruir**.
 *
 * COMO SE DESCUBRIO, porque el sintoma no apunta a la causa: se construyo sin la
 * variable y se arranco con `BACKEND_URL` apuntando a otro puerto para probar el
 * prefijo nuevo. Las rutas respondian 404 en JSON. Parecia un prefijo mal puesto
 * —el error que este archivo avisa en todas sus notas— y no lo era: el proxy
 * funcionaba y reenviaba, obediente, al host del build, donde escuchaba un
 * backend viejo que no tenia esas rutas. El 404 era legitimo y del servidor
 * equivocado.
 *
 * LO QUE DISTINGUE UN CASO DEL OTRO ES EL `Content-Type`: `application/json`
 * significa que la peticion llego a UN backend —aunque no sea el que se
 * pretendia— y `text/html` significa que no salio de Next. Es la comprobacion
 * que conviene hacer primero.
 *
 * En desarrollo no se nota porque `next dev` reevalua este archivo al cambiarlo.
 */
const BACKEND = process.env.BACKEND_URL ?? 'http://localhost:3000';

/**
 * Prefijos que atiende el backend, uno por controlador.
 *
 * Verificados sobre las rutas que el backend registra AL ARRANCAR —no sobre los
 * decoradores—: quince controladores y 55 rutas desde el modulo de identidad
 * (2026-10-03: `/usuarios`, 6 rutas, sobre las 49 que habia).
 *
 * Se enumeran en vez de reenviar un comodin porque un comodin dejaria que
 * cualquier ruta desconocida saliera hacia el backend, incluidas las que Next
 * deberia servir como 404 propio.
 *
 * OJO AL ANADIR UNO: un prefijo que falte aqui NO da error de compilacion. La
 * llamada sale hacia Next, que no tiene esa ruta, y el navegador recibe el HTML
 * de la pagina 404 donde esperaba JSON. El sintoma es un error de parseo
 * incomprensible, muy lejos de la causa.
 */
const PREFIJOS_BACKEND = [
  'auth',
  'perfil',
  // Administracion de cuentas (modulo de identidad), solo SUPERADMIN.
  'usuarios',
  'pacientes',
  'doctores',
  'recepcionistas',
  'tipos-tratamiento',
  'citas',
  'fichas-clinicas',
  'odontogramas',
  'presupuestos',
  'transacciones',
  // Abonos del estado de cuenta (2026-10-11). El GET cuelga de `pacientes`.
  'pagos',
  // Modulo 6 (inteligencia operativa).
  'triaje',
  'documentacion-clinica',
  'faq-tratamientos',
  /*
    Fase 5 (2026-10-06). Son DOS rutas, las de la bandeja de recepcion:
    `GET /reprogramaciones` y `PATCH /reprogramaciones/:id/resolucion`.

    LA TERCERA RUTA DEL MODULO NO NECESITO NADA, y la asimetria merece explicarse
    para que nadie la tome por un olvido: la solicitud del paciente es
    `POST /citas/:id/reprogramaciones`, y vive bajo el prefijo `citas` —que ya
    estaba en esta lista— porque es un subrecurso de una cita concreta. El propio
    controlador del backend documenta que eligio ese prefijo en parte para no
    exigir un cambio aqui.

    Las de la bandeja no podian hacer lo mismo: una coleccion que atraviesa todas
    las citas de la clinica no tiene un `:id` de cita en la pregunta.

    NO COLISIONA CON NINGUNA PAGINA, y eso hay que mantenerlo. La pantalla de la
    bandeja vive en `/recepcion/reprogramaciones`, bajo el grupo del rol, igual
    que la de triaje y por la misma razon: una pagina en `/reprogramaciones`
    ganaria a este rewrite —se evaluan `afterFiles`— y el navegador recibiria su
    HTML donde espera JSON.
  */
  'reprogramaciones',
  /*
    Gestor de contenidos del portal. FALTABAN DESDE QUE SE CREO EL MODULO, y se
    detecto el 2026-10-08 al verificar en el navegador el rediseno del CMS: el muro
    de recepcion y la vitrina de la portada recibian el HTML del 404 de Next. La
    portada no lo delataba porque, sin datos, repliega a las especialidades fijas.

    `uploads` no es un controlador: es el middleware que sirve las imagenes que
    sube el CMS (`/uploads/servicios/<uuid>.webp`). Sin el, la tarjeta pedia la
    foto a Next y quedaba en blanco.
  */
  'servicios-portal',
  'uploads',
  // QR de cobro dinamico (2026-10-09): GET publico, POST de recepcion.
  'configuracion',
  /*
    La campanita (2026-10-12): `GET /notificaciones/stream`, un flujo SSE que
    queda abierto. Pasa por este proxy como cualquier otra ruta —asi lleva la
    cookie de sesion—; el `proxyTimeout` de abajo es de INACTIVIDAD del socket,
    y el backend envia un `latido` cada 25 s para no llegar nunca a el.
  */
  'notificaciones',
  /*
    Directorio publico «Nuestro equipo» (`GET /portal/equipo`, 2026-10-09). El
    prefijo `portal` no choca con la pagina `/portal-paciente`: el rewrite
    compara segmentos completos, y `portal-paciente` es otro segmento.
  */
  'portal',
  /*
    Jornada laboral, excepciones de calendario y disponibilidad (fases 2 a 4).
    FALTABAN DESDE QUE SE CREARON, y salio a la luz el mismo 2026-10-08 al cotejar
    los veinte `@Controller` del backend con esta lista: la gestion de horarios y
    la rejilla de reserva del paciente recibian el HTML del 404 de Next.
  */
  'horarios',
  'excepciones-horario',
  'disponibilidad',
] as const;

/**
 * PROXY INVERSO HACIA EL BACKEND, y por que existe.
 *
 * El backend NO habilita CORS —`main.ts` no llama a enableCors()— asi que una
 * llamada directa desde el navegador al puerto 3000 seria bloqueada antes de
 * salir. Reenviando desde el servidor de Next, el navegador solo ve UN origen y
 * no hay peticion cross-origin que autorizar.
 *
 * La alternativa habria sido abrir CORS en el backend. Se descarto por dos
 * motivos: es contrato de API y no frontend, y ademas obligaria a relajar la
 * postura de cookies que el backend ya dejo cerrada (`sameSite: 'strict'`) para
 * acomodar a un cliente de otro origen. Aqui `strict` sigue siendo efectivo de
 * verdad, no nominalmente.
 *
 * LOS PREFIJOS SE MAPEAN 1:1, SIN ANADIR `/api`, Y ESO NO ES ESTETICA.
 *
 * La cookie `duodent_refresh` se emite con `Path=/auth/refresh` —deliberado en
 * el backend: el token de larga vida no viaja en las llamadas ordinarias—. Si
 * el proxy se montara bajo `/api/*`, el navegador veria esa cookie llegar en
 * `/api/auth/refresh`, el path no coincidiria y NUNCA la reenviaria. El sintoma
 * seria una sesion que caduca a los pocos minutos sin ningun error visible, que
 * es la peor clase de fallo: silencioso y con apariencia de problema de red.
 *
 * Mapear 1:1 es posible porque el backend no declara prefijo global (verificado
 * en el comentario de `cookies.ts`) y ninguna ruta de este frontend colisiona:
 * el login se renderiza en `/login`, no en `/auth/login`.
 *
 * ESA AUSENCIA DE COLISION HAY QUE MANTENERLA, y el Modulo 6 estuvo a punto de
 * romperla. La pantalla de triaje NO vive en `/triaje` —que es el prefijo del
 * backend— sino en `/recepcion/triaje`. Estos rewrites se devuelven como ARRAY,
 * que Next trata como `afterFiles`: se evaluan DESPUES del sistema de archivos,
 * asi que una pagina en `/triaje` ganaria y el `POST /triaje` del navegador
 * recibiria el HTML de esa pagina en vez de llegar al backend. Colocar la
 * pantalla bajo el grupo del rol evita el problema y ademas encaja con el resto
 * de la navegacion.
 */
const nextConfig: NextConfig = {
  experimental: {
    /*
      PLAZO DEL PROXY: 60 s, Y EL VALOR POR DEFECTO ERA UN DEFECTO LATENTE.

      Next corta una peticion reenviada por `rewrites` a los **30 s** si no se
      configura otra cosa (`proxy-request.js`: `proxyTimeout || 30000`). Los
      endpoints de IA del backend tienen un presupuesto de 45 s, asi que una
      llamada lenta pero valida moria aqui con un error del proxy —sin traceId,
      sin rastro en el log del backend— mientras el backend seguia trabajando.
      Se detecto el 2026-10-07 al medir la transcripcion de voz contra el
      proveedor real: el mismo audio de 11 s tardo entre 5 y 61 s.

      La cadena tiene que ser creciente, de dentro afuera:
        45 s presupuesto del adaptador  <  60 s este plazo  <  65 s keep-alive
      del backend. Asi el backend siempre contesta —aunque sea con su 503
      controlado— antes de que el proxy se rinda, y el proxy antes de que el
      backend cierre la conexion.
    */
    proxyTimeout: 60_000,
  },
  async rewrites() {
    return PREFIJOS_BACKEND.map((prefijo) => ({
      source: `/${prefijo}/:ruta*`,
      destination: `${BACKEND}/${prefijo}/:ruta*`,
    })).concat(
      // Las rutas sin segmento adicional (`GET /citas`, `GET /perfil`) no las
      // cubre `:ruta*` con el prefijo de barra, asi que se declaran aparte.
      PREFIJOS_BACKEND.map((prefijo) => ({
        source: `/${prefijo}`,
        destination: `${BACKEND}/${prefijo}`,
      })),
    );
  },
};

export default nextConfig;
