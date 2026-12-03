import type { RolUsuario } from '@/types/api';

/**
 * Contenido del portal de inicio.
 *
 * TODO ES ESTATICO, Y NO POR PEREZA. El portal lo ve cualquier rol, PACIENTE
 * incluido, y el backend no abre al paciente ni `GET /tipos-tratamiento` ni
 * `GET /doctores` (ambos con `@Roles` de personal). Pedirlos aqui daria un 403
 * garantizado a una de cada cuatro audiencias. Lo que se muestra es informacion
 * institucional, la misma para todos.
 *
 * DE DONDE SALE CADA DATO, para que nadie lo tome por inventado:
 *   - Telefonos y direccion: los anuncios oficiales de la clinica
 *     (`public/Img_publicitario_1.jpg` y `img_publicitario_2.jpg`).
 *   - Especialidades: el panel de servicios de la sala de espera
 *     (`public/ambiente_principal.jpg`).
 *
 * El HORARIO DE ATENCION no aparece en ninguna de esas fuentes, asi que no se
 * publica: un horario equivocado manda a un paciente a una puerta cerrada. Se
 * remite a los telefonos. Cuando la clinica lo confirme, basta con rellenar
 * `horarioDeAtencion`.
 */

export interface Telefono {
  /** Como lo escribe la clinica en sus anuncios. */
  readonly visible: string;
  /** Destino `tel:` en formato internacional (Bolivia, +591). */
  readonly enlace: string;
}

export const CLINICA = {
  nombre: 'Duo Dent',
  lema: 'Una sonrisa perfecta es tu mejor carta de presentacion.',
  telefonos: [
    { visible: '69850264', enlace: 'tel:+59169850264' },
    { visible: '772 94 096', enlace: 'tel:+59177294096' },
  ] satisfies readonly Telefono[],
  direccion: {
    zona: 'Zona San Pedro',
    calle: 'Calle Colombia #454, planta baja',
  },
  /** `null` mientras la clinica no lo confirme. Ver la cabecera. */
  horarioDeAtencion: null as string | null,
} as const;

export type IconoDeServicio =
  | 'ortodoncia'
  | 'endodoncia'
  | 'protesis'
  | 'implantologia';

export interface Servicio {
  readonly icono: IconoDeServicio;
  readonly nombre: string;
  readonly descripcion: string;
}

export const SERVICIOS: readonly Servicio[] = [
  {
    icono: 'ortodoncia',
    nombre: 'Ortodoncia',
    descripcion:
      'Alineamos tus dientes y corregimos la mordida con brackets y seguimiento profesional en cada control.',
  },
  {
    icono: 'endodoncia',
    nombre: 'Endodoncia',
    descripcion:
      'Tratamos el interior del diente para eliminar el dolor y conservar tu pieza natural.',
  },
  {
    icono: 'protesis',
    nombre: 'Protesis dentales',
    descripcion:
      'Recuperamos la funcion y la estetica de tu sonrisa con protesis fijas y removibles.',
  },
  {
    icono: 'implantologia',
    nombre: 'Implantologia',
    descripcion:
      'Reemplazamos piezas perdidas con implantes que se ven, se sienten y funcionan como dientes propios.',
  },
];

export interface ModuloDePlataforma {
  readonly rol: RolUsuario;
  readonly titulo: string;
  readonly resumen: string;
  readonly funciones: readonly string[];
}

/**
 * Que ofrece la plataforma a cada rol. Es orientacion, no permisos: quien
 * autoriza es el backend. El portal resalta el modulo del rol que mira.
 */
export const MODULOS_POR_ROL: readonly ModuloDePlataforma[] = [
  {
    rol: 'PACIENTE',
    titulo: 'Pacientes',
    resumen: 'Tu informacion en la clinica, siempre a mano.',
    funciones: [
      'Consulta tus datos registrados',
      'Revisa tus citas programadas',
      'Sigue tus presupuestos de tratamiento',
    ],
  },
  {
    rol: 'RECEPCIONISTA',
    titulo: 'Recepcion',
    resumen: 'La operacion diaria de la clinica en un solo lugar.',
    funciones: [
      'Agenda y reprograma citas',
      'Registra y busca pacientes',
      'Gestiona la caja y los cobros',
      'Orienta con triaje y preguntas frecuentes',
    ],
  },
  {
    rol: 'ODONTOLOGO',
    titulo: 'Odontologos',
    resumen: 'Todo lo clinico, ordenado por paciente.',
    funciones: [
      'Administra tu jornada y excepciones',
      'Lleva fichas clinicas y odontogramas',
      'Registra tratamientos',
      'Redacta documentacion clinica asistida',
    ],
  },
  {
    rol: 'SUPERADMIN',
    titulo: 'Administracion',
    resumen: 'Control de cuentas y del equipo.',
    funciones: [
      'Gestiona las cuentas de acceso',
      'Da de alta al personal de recepcion',
      'Supervisa la configuracion general',
    ],
  },
];

export interface Promocion {
  readonly etiqueta: string;
  readonly titulo: string;
  readonly descripcion: string;
  readonly vigencia: string;
  readonly imagen: string;
  readonly altImagen: string;
}

/**
 * Promocion vigente, copiada de los anuncios de la clinica. Al caducar, se
 * pone a `null` y la seccion desaparece sola: no hace falta tocar el diseno.
 */
export const PROMOCION: Promocion | null = {
  etiqueta: 'Promocion del mes',
  titulo: 'Inicia tu ortodoncia',
  descripcion:
    'Nuestra oferta de ortodoncia incluye un kit de cuidado profesional para acompanar tu tratamiento desde el primer dia.',
  vigencia: 'Promocion valida durante todo el mes.',
  imagen: '/Img_publicitario_1.jpg',
  altImagen: 'Odontologa mostrando un modelo dental con brackets a una paciente',
};

/** Nombre legible del rol, para saludar sin mostrar la constante del backend. */
export const NOMBRE_DE_ROL: Readonly<Record<RolUsuario, string>> = {
  SUPERADMIN: 'Administracion',
  RECEPCIONISTA: 'Recepcion',
  ODONTOLOGO: 'Odontologia',
  PACIENTE: 'Paciente',
};
