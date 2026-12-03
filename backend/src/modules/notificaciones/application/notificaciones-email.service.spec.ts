import { DatosDeAviso } from '../domain/ports/cola-de-correos.port';
import {
  MensajeDeCorreo,
  TransporteDeCorreoPort,
} from '../domain/ports/transporte-de-correo.port';
import { NotificacionesEmailService } from './notificaciones-email.service';

/*
  QUE SE PRUEBA: las plantillas de los correos y que `enviar` entrega el
  mensaje al TRANSPORTE, que aqui es un mock: ninguna prueba sale a la red.
*/

const DATOS: DatosDeAviso = {
  destino: { email: 'lucia@correo.test', nombre: 'Lucia Perez' },
  pacienteNombre: 'Lucia Perez',
  profesional: 'Dra. Ana Quiroga',
  tratamiento: 'Endodoncia molar',
  // 10:00 en La Paz (UTC-4).
  inicio: new Date('2030-03-04T14:00:00.000Z'),
  fin: new Date('2030-03-04T15:00:00.000Z'),
  reservaExpiraEn: new Date('2030-03-03T14:00:00.000Z'),
  adelanto: '180.00',
  qrArchivo: 'C:/uploads/sistema/qr.png',
};

function montar(url: string | null = 'https://portal.duodent.test') {
  const transporte: jest.Mocked<TransporteDeCorreoPort> = {
    configurado: true,
    enviar: jest.fn().mockResolvedValue(undefined),
  };
  return { servicio: new NotificacionesEmailService(transporte, url), transporte };
}

describe('NotificacionesEmailService — plantillas', () => {
  it('reserva: asunto literal, fecha y hora en La Paz, adelanto y QR en linea', () => {
    const { servicio } = montar();

    const mensaje = servicio.componer('RESERVA_REGISTRADA', DATOS);

    expect(mensaje.asunto).toBe('Cita Reservada - Pago Pendiente');
    expect(mensaje.para).toBe('lucia@correo.test');
    expect(mensaje.texto).toContain('Hora: 10:00 a 11:00');
    expect(mensaje.texto).toMatch(/Fecha: lunes, 4 de marzo de 2030/u);
    expect(mensaje.texto).toContain('Tratamiento: Endodoncia molar');
    expect(mensaje.texto).toContain('Adelanto a pagar: Bs 180,00');
    expect(mensaje.texto).toMatch(/Escanee el QR/u);
    expect(mensaje.html).toContain('src="cid:qr-cobro"');
    expect(mensaje.adjuntos).toEqual([
      { ruta: DATOS.qrArchivo, cid: 'qr-cobro', nombre: 'qr-de-cobro.png' },
    ]);
    expect(mensaje.texto).toContain(
      'Ver mi reserva: https://portal.duodent.test/portal-paciente',
    );
  });

  it('reserva sin QR configurado: remite al portal y no adjunta nada', () => {
    const { servicio } = montar();

    const mensaje = servicio.componer('RESERVA_REGISTRADA', {
      ...DATOS,
      qrArchivo: null,
    });

    expect(mensaje.adjuntos).toEqual([]);
    expect(mensaje.html).not.toContain('cid:');
    expect(mensaje.texto).toMatch(/QR de cobro en el portal/u);
  });

  it('pago confirmado: «Cita Confirmada», sin QR aunque exista', () => {
    const { servicio } = montar();

    const mensaje = servicio.componer('PAGO_CONFIRMADO', DATOS);

    expect(mensaje.asunto).toBe('Cita Confirmada');
    expect(mensaje.texto).toContain('Adelanto recibido: Bs 180,00');
    expect(mensaje.adjuntos).toEqual([]);
  });

  it('reprogramacion solicitada: va al doctor, nombra al paciente y no lleva motivo', () => {
    const { servicio } = montar();

    const mensaje = servicio.componer('REPROGRAMACION_SOLICITADA', {
      ...DATOS,
      destino: { email: 'ana@clinica.test', nombre: 'Dra. Ana Quiroga' },
    });

    expect(mensaje.para).toBe('ana@clinica.test');
    expect(mensaje.texto).toContain('Hola, Dra. Ana Quiroga:');
    expect(mensaje.texto).toContain('Paciente: Lucia Perez');
    expect(mensaje.texto).not.toMatch(/motivo/iu);
  });

  it.each([
    ['REPROGRAMACION_APLICADA', 'Su cita fue reprogramada'],
    ['REPROGRAMACION_RECHAZADA', 'Su solicitud de reprogramacion no fue aprobada'],
  ] as const)('%s lleva su asunto', (tipo, asunto) => {
    const { servicio } = montar();

    expect(servicio.componer(tipo, DATOS).asunto).toBe(asunto);
  });

  it('recordatorio: asunto literal, fecha y hora en La Paz, sin QR ni importes', () => {
    const { servicio } = montar();

    const mensaje = servicio.componer('RECORDATORIO_CITA', DATOS);

    expect(mensaje.asunto).toBe('Recordatorio de Cita Odontológica para mañana');
    expect(mensaje.para).toBe('lucia@correo.test');
    expect(mensaje.texto).toContain('Hora: 10:00 a 11:00');
    expect(mensaje.texto).toContain('Tratamiento: Endodoncia molar');
    expect(mensaje.texto).not.toContain('Bs ');
    expect(mensaje.adjuntos).toEqual([]);
  });

  it('escapa lo que viene de la base: un nombre con marcado no se inyecta', () => {
    const { servicio } = montar();

    const mensaje = servicio.componer('PAGO_CONFIRMADO', {
      ...DATOS,
      destino: { ...DATOS.destino, nombre: '<script>alert(1)</script>' },
    });

    expect(mensaje.html).not.toContain('<script>');
    expect(mensaje.html).toContain('&lt;script&gt;');
  });

  it('sin URL publica del portal no hay enlace (ni a localhost)', () => {
    const { servicio } = montar(null);

    const mensaje = servicio.componer('PAGO_CONFIRMADO', DATOS);

    expect(mensaje.html).not.toContain('href=');
    expect(mensaje.texto).not.toMatch(/https?:/u);
  });
});

describe('NotificacionesEmailService — envio', () => {
  it('enviar entrega el mensaje compuesto al transporte (mock)', async () => {
    const { servicio, transporte } = montar();

    await servicio.enviar('PAGO_CONFIRMADO', DATOS);

    expect(transporte.enviar).toHaveBeenCalledTimes(1);
    const enviado = transporte.enviar.mock.calls[0][0] as MensajeDeCorreo;
    expect(enviado.asunto).toBe('Cita Confirmada');
    expect(enviado.para).toBe(DATOS.destino.email);
  });

  it('si el transporte falla, el error sube (el despachador reintenta)', async () => {
    const { servicio, transporte } = montar();
    transporte.enviar.mockRejectedValue(new Error('SMTP 421'));

    await expect(servicio.enviar('PAGO_CONFIRMADO', DATOS)).rejects.toThrow(
      'SMTP 421',
    );
  });
});
