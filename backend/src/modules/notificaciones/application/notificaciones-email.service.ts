import { Inject, Injectable } from '@nestjs/common';

import { TipoConCorreo } from '../../../shared/domain/ports/notificador.port';
import { DatosDeAviso } from '../domain/ports/cola-de-correos.port';
import {
  AdjuntoEnLinea,
  MensajeDeCorreo,
  TRANSPORTE_DE_CORREO,
  TransporteDeCorreoPort,
} from '../domain/ports/transporte-de-correo.port';

/** Inyectable aparte para que las pruebas fijen la URL sin leer el entorno. */
export const URL_DEL_PORTAL = Symbol('URL_DEL_PORTAL');

/** La clinica atiende en un solo huso (RN-02, RNF-08): las horas se dicen en el. */
const ZONA = 'America/La_Paz';
const CID_QR = 'qr-cobro';

const fechaLarga = (fecha: Date): string =>
  new Intl.DateTimeFormat('es-BO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: ZONA,
  }).format(fecha);

const hora = (fecha: Date): string =>
  new Intl.DateTimeFormat('es-BO', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: ZONA,
  }).format(fecha);

/** '1234.50' -> 'Bs 1.234,50', igual que el portal. */
const importe = (decimal: string): string => {
  const [entera = '0', fraccion = '00'] = decimal.split('.');
  return `Bs ${entera.replace(/\B(?=(\d{3})+(?!\d))/gu, '.')},${fraccion.padEnd(2, '0')}`;
};

/**
 * TODO LO QUE VIENE DE LA BASE SE ESCAPA. El nombre de un paciente o de un
 * tratamiento lo escribio una persona, y un `<` en un nombre no debe convertirse
 * en marcado dentro de un correo.
 */
const escapar = (texto: string): string =>
  texto
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');

interface Contenido {
  readonly asunto: string;
  readonly saludo: string;
  readonly parrafos: readonly string[];
  readonly detalles: ReadonlyArray<readonly [string, string]>;
  readonly cierre?: string;
  readonly conQr?: boolean;
  readonly enlace?: { readonly texto: string; readonly ruta: string };
}

/**
 * El motor de plantillas de los correos transaccionales.
 *
 * `componer` ES PURO: de un tipo y unos datos sale un mensaje, sin red ni
 * reloj. Eso es lo que permite probar cada plantilla sin enviar nada. `enviar`
 * solo le anade el transporte.
 *
 * HTML DE CORREO, NO DE WEB: tablas y estilos en linea, porque los clientes de
 * correo ignoran las hojas de estilo y buena parte del CSS moderno. Y siempre
 * con su version en texto plano.
 *
 * NADA CLINICO EN UN CORREO. El correo sale de la clinica y se queda en un
 * buzon que la clinica no controla: lleva fecha, hora, el nombre del
 * tratamiento y el importe —lo que ya figura en el portal—, nunca diagnosticos,
 * notas ni el motivo que el paciente escribio al pedir un cambio.
 */
@Injectable()
export class NotificacionesEmailService {
  constructor(
    @Inject(TRANSPORTE_DE_CORREO)
    private readonly transporte: TransporteDeCorreoPort,
    @Inject(URL_DEL_PORTAL)
    private readonly urlDelPortal: string | null,
  ) {}

  async enviar(tipo: TipoConCorreo, datos: DatosDeAviso): Promise<void> {
    await this.transporte.enviar(this.componer(tipo, datos));
  }

  componer(tipo: TipoConCorreo, datos: DatosDeAviso): MensajeDeCorreo {
    const contenido = this.contenidoDe(tipo, datos);
    const adjuntos: AdjuntoEnLinea[] =
      contenido.conQr === true && datos.qrArchivo !== null
        ? [{ ruta: datos.qrArchivo, cid: CID_QR, nombre: 'qr-de-cobro.png' }]
        : [];

    return {
      para: datos.destino.email,
      asunto: contenido.asunto,
      html: this.html(contenido, adjuntos.length > 0),
      texto: this.texto(contenido),
      adjuntos,
    };
  }

  private contenidoDe(tipo: TipoConCorreo, d: DatosDeAviso): Contenido {
    const cita: ReadonlyArray<readonly [string, string]> = [
      ['Fecha', fechaLarga(d.inicio)],
      ['Hora', `${hora(d.inicio)} a ${hora(d.fin)}`],
      ['Tratamiento', d.tratamiento],
      ['Profesional', d.profesional],
    ];
    const saludo = `Hola, ${d.destino.nombre}:`;

    switch (tipo) {
      case 'RESERVA_REGISTRADA':
        return {
          asunto: 'Cita Reservada - Pago Pendiente',
          saludo,
          parrafos: [
            'Su franja quedo reservada a su nombre. Para asegurarla, pague el adelanto del 30% antes de que venza el plazo.',
            d.qrArchivo !== null
              ? 'Escanee el QR de cobro de la clinica (abajo) desde la app de su banco, pague el importe exacto y conserve el comprobante. Recepcion confirmara la transferencia y le avisaremos por correo.'
              : 'Encontrara el QR de cobro en el portal, en el paso de pago de su reserva. Si no aparece, pida los datos de pago en recepcion.',
          ],
          detalles: [
            ...cita,
            ['Adelanto a pagar', importe(d.adelanto)],
            ...(d.reservaExpiraEn === null
              ? []
              : ([
                  [
                    'Pagar antes de',
                    `${fechaLarga(d.reservaExpiraEn)}, ${hora(d.reservaExpiraEn)}`,
                  ],
                ] as const)),
          ],
          cierre:
            'Si no se confirma el pago a tiempo, la franja se libera automaticamente.',
          conQr: true,
          enlace: { texto: 'Ver mi reserva', ruta: '/portal-paciente' },
        };

      case 'PAGO_CONFIRMADO':
        return {
          asunto: 'Cita Confirmada',
          saludo,
          parrafos: [
            'Recepcion verifico el pago de su adelanto. Su cita esta confirmada.',
          ],
          detalles: [...cita, ['Adelanto recibido', importe(d.adelanto)]],
          cierre:
            'Le recomendamos llegar diez minutos antes. El resto del importe se paga en la consulta.',
          enlace: { texto: 'Ver mis citas', ruta: '/portal-paciente' },
        };

      case 'REPROGRAMACION_SOLICITADA':
        return {
          asunto: 'Solicitud de reprogramacion de una cita',
          saludo,
          parrafos: [
            `${d.pacienteNombre} solicito cambiar la fecha de su cita con usted. Recepcion gestionara la solicitud y propondra la nueva franja.`,
          ],
          detalles: [
            ['Paciente', d.pacienteNombre],
            ['Cita actual', `${fechaLarga(d.inicio)}, ${hora(d.inicio)}`],
            ['Tratamiento', d.tratamiento],
          ],
          enlace: { texto: 'Ver mi agenda', ruta: '/odontologo/agenda' },
        };

      case 'REPROGRAMACION_APLICADA':
        return {
          asunto: 'Su cita fue reprogramada',
          saludo,
          parrafos: [
            'Su solicitud de cambio fue aprobada. Estos son los datos de su nueva cita:',
          ],
          detalles: cita,
          cierre: 'La fecha anterior quedo liberada.',
          enlace: { texto: 'Ver mis citas', ruta: '/portal-paciente' },
        };

      case 'REPROGRAMACION_RECHAZADA':
        return {
          asunto: 'Su solicitud de reprogramacion no fue aprobada',
          saludo,
          parrafos: [
            'No fue posible aprobar el cambio que solicito. Su cita se mantiene en la fecha original:',
          ],
          detalles: cita,
          cierre:
            'Puede ver el motivo en el portal o comunicarse con recepcion.',
          enlace: { texto: 'Ver mis citas', ruta: '/portal-paciente' },
        };

      case 'RECORDATORIO_CITA':
        return {
          asunto: 'Recordatorio de Cita Odontológica para mañana',
          saludo,
          parrafos: [
            'Le recordamos que manana tiene una cita en la clinica:',
          ],
          detalles: cita,
          cierre:
            'Le recomendamos llegar diez minutos antes. Si no puede asistir, solicite el cambio desde el portal o avise a recepcion lo antes posible.',
          enlace: { texto: 'Ver mis citas', ruta: '/portal-paciente' },
        };
    }
  }

  private urlDe(ruta: string): string | null {
    return this.urlDelPortal === null
      ? null
      : `${this.urlDelPortal.replace(/\/+$/u, '')}${ruta}`;
  }

  private html(c: Contenido, conQr: boolean): string {
    const filas = c.detalles
      .map(
        ([etiqueta, valor]) =>
          `<tr><td style="padding:6px 12px 6px 0;color:#4b5563;font-size:14px;white-space:nowrap">${escapar(etiqueta)}</td>` +
          `<td style="padding:6px 0;color:#111827;font-size:14px;font-weight:600">${escapar(valor)}</td></tr>`,
      )
      .join('');
    const parrafos = c.parrafos
      .map(
        (p) =>
          `<p style="margin:0 0 12px;color:#374151;font-size:15px;line-height:1.5">${escapar(p)}</p>`,
      )
      .join('');
    const qr = conQr
      ? `<p style="margin:16px 0;text-align:center"><img src="cid:${CID_QR}" alt="QR de cobro de la clinica" width="200" style="border:1px solid #e5e7eb;border-radius:12px;padding:8px"></p>`
      : '';
    const url = c.enlace === undefined ? null : this.urlDe(c.enlace.ruta);
    const boton =
      url === null || c.enlace === undefined
        ? ''
        : `<p style="margin:20px 0 0"><a href="${escapar(url)}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">${escapar(c.enlace.texto)}</a></p>`;
    const cierre =
      c.cierre === undefined
        ? ''
        : `<p style="margin:16px 0 0;color:#4b5563;font-size:14px;line-height:1.5">${escapar(c.cierre)}</p>`;

    return (
      '<!doctype html><html lang="es"><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 0"><tr><td align="center">' +
      '<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden">' +
      `<tr><td style="background:#059669;padding:20px 24px;color:#ffffff;font-size:18px;font-weight:700">Duodent · ${escapar(c.asunto)}</td></tr>` +
      `<tr><td style="padding:24px"><p style="margin:0 0 12px;color:#111827;font-size:15px">${escapar(c.saludo)}</p>${parrafos}` +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0">${filas}</table>${qr}${cierre}${boton}</td></tr>` +
      '<tr><td style="padding:16px 24px;background:#f9fafb;color:#6b7280;font-size:12px">Este es un mensaje automatico de la clinica. No responda a este correo.</td></tr>' +
      '</table></td></tr></table></body></html>'
    );
  }

  private texto(c: Contenido): string {
    const url = c.enlace === undefined ? null : this.urlDe(c.enlace.ruta);
    return [
      c.saludo,
      '',
      ...c.parrafos,
      '',
      ...c.detalles.map(([etiqueta, valor]) => `${etiqueta}: ${valor}`),
      ...(c.cierre === undefined ? [] : ['', c.cierre]),
      ...(url === null || c.enlace === undefined ? [] : ['', `${c.enlace.texto}: ${url}`]),
      '',
      '— Duodent. Mensaje automatico; no responda a este correo.',
    ].join('\n');
  }
}
