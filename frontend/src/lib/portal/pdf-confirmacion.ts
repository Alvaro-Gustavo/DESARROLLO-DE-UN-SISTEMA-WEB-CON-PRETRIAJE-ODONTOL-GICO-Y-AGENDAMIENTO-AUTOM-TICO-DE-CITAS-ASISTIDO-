import type { jsPDF as DocumentoPdf } from 'jspdf';
import { formatearImporte } from '../formato';
import type { CitaRespuesta } from '@/types/api';

const VERDE = '#047857';
const PETROLEO = '#065f46';
const TEXTO = '#0f172a';
const GRIS = '#475569';

/** PDF vectorial: conserva el texto seleccionable y no necesita imprimir HTML. */
export async function crearPdfConfirmacion(
  cita: CitaRespuesta,
): Promise<DocumentoPdf> {
  const datos = cita.confirmacion;
  if (!datos)
    throw new Error('La cita no tiene una confirmación de pago vigente.');
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({
    title: 'Duo Dent - Ficha de confirmación',
    subject: 'Confirmación de cita',
    creator: 'Duo Dent',
  });
  const margen = 16;
  const ancho = 178;
  const paso = 5.3;
  let y = 16;
  const texto = (valor: string) =>
    valor.normalize('NFC').replace(/[\u00a0\u202f]/g, ' ');
  const fuente = (tamano = 11, negrita = false, color = TEXTO) => {
    pdf.setFont('helvetica', negrita ? 'bold' : 'normal');
    pdf.setFontSize(tamano);
    pdf.setTextColor(color);
  };
  const lineas = (valor: string, espacio: number): string[] =>
    pdf.splitTextToSize(texto(valor), espacio);
  const espacio = (alto: number) => {
    if (y + alto <= 280) return;
    pdf.addPage();
    fuente(11, true, PETROLEO);
    pdf.text('Duo Dent · Ficha de confirmación', margen, 18);
    y = 28;
  };
  const caja = (alto: number, fondo: string, borde: string) => {
    pdf.setFillColor(fondo);
    pdf.setDrawColor(borde);
    pdf.roundedRect(margen, y, ancho, alto, 3, 3, 'FD');
  };
  const importe = (valor: string | null) =>
    valor === null ? 'No disponible' : formatearImporte(valor);
  const referencia = cita.id.replaceAll('-', '').slice(0, 12).toUpperCase();
  const fecha = new Date(cita.fechaHoraInicio);

  caja(31, VERDE, VERDE);
  fuente(19, true, '#ffffff');
  pdf.text('Duo Dent', margen + 6, y + 11);
  fuente(14, true, '#ffffff');
  pdf.text('Ficha de confirmación', margen + 6, y + 23);
  pdf.setFillColor('#d1fae5');
  pdf.roundedRect(146, y + 8, 42, 12, 6, 6, 'F');
  fuente(10, true, PETROLEO);
  pdf.text('Cita asegurada', 167, y + 15.5, { align: 'center' });
  y += 39;

  fuente(11, true, PETROLEO);
  const aviso = lineas(
    `${datos.porcentaje === 100 ? 'Su pago total del 100%' : 'Su adelanto del 30%'} fue confirmado por recepción y su horario quedó asegurado.`,
    ancho - 12,
  );
  const altoAviso = 16 + aviso.length * paso;
  caja(altoAviso, '#ecfdf5', '#a7f3d0');
  pdf.text('Pago verificado', margen + 6, y + 8);
  fuente(11, false, PETROLEO);
  pdf.text(aviso, margen + 6, y + 15, { lineHeightFactor: 1.36 });
  y += altoAviso + 9;

  const campos = [
    ['Paciente', datos.paciente],
    ['Tratamiento', `${datos.tratamiento} (${cita.duracionMinutos} min)`],
    [
      'Fecha',
      fecha.toLocaleDateString('es-BO', {
        timeZone: 'America/La_Paz',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    ],
    [
      'Hora',
      fecha.toLocaleTimeString('es-BO', {
        timeZone: 'America/La_Paz',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }),
    ],
    [
      'Profesional',
      datos.profesional ?? 'Nombre no publicado · consulte en recepción',
    ],
    [
      'Especialidad',
      datos.especialidad.charAt(0) +
        datos.especialidad.slice(1).toLowerCase().replaceAll('_', ' '),
    ],
  ];
  const columna = (ancho - 10) / 2;
  for (let indice = 0; indice < campos.length; indice += 2) {
    fuente();
    const valores = [
      lineas(campos[indice][1], columna),
      lineas(campos[indice + 1][1], columna),
    ];
    const alto = 11 + Math.max(...valores.map((valor) => valor.length)) * paso;
    espacio(alto);
    for (let posicion = 0; posicion < 2; posicion++) {
      const x = margen + posicion * (columna + 10);
      fuente(10, false, GRIS);
      pdf.text(campos[indice + posicion][0], x, y + 4);
      fuente();
      pdf.text(valores[posicion], x, y + 11, { lineHeightFactor: 1.36 });
    }
    y += alto;
  }
  y += 2;

  const sinImportes = datos.total === null || datos.adelanto === null;
  fuente(10, false, GRIS);
  const nota = lineas(
    'Esta confirmación es anterior al registro de importes de la ficha. Consulte en recepción los montos no disponibles.',
    ancho - 12,
  );
  const altoPago = 49 + (sinImportes ? nota.length * paso + 4 : 0);
  espacio(altoPago);
  caja(altoPago, '#f8fafc', '#e2e8f0');
  fuente(12, true);
  pdf.text('Resumen de pago', margen + 6, y + 9);
  const pagos = [
    [
      datos.porcentaje === 100
        ? 'Pago total recibido (100%)'
        : 'Adelanto pagado (30%)',
      `${importe(datos.adelanto)}${datos.adelanto !== null ? ' (Verificado)' : ''}`,
    ],
    ['Saldo pendiente en consulta', importe(datos.saldo)],
    ['Total del tratamiento', importe(datos.total)],
  ];
  pagos.forEach(([etiqueta, valor], indice) => {
    fuente(11, indice === 2);
    pdf.text(etiqueta, margen + 6, y + 20 + indice * 10);
    fuente(11, true, indice === 0 ? PETROLEO : TEXTO);
    pdf.text(valor, margen + ancho - 6, y + 20 + indice * 10, {
      align: 'right',
    });
  });
  if (sinImportes) {
    fuente(10, false, GRIS);
    pdf.text(nota, margen + 6, y + 50, { lineHeightFactor: 1.5 });
  }
  y += altoPago + 7;

  fuente(11, false, '#78350f');
  const puntualidad = lineas(
    'Por favor, pase por la clínica en el horario reservado (se recomienda llegar 10 minutos antes). Evitemos retrasos para garantizar su atención sin contratiempos.',
    ancho - 12,
  );
  const altoPuntualidad = 16 + puntualidad.length * paso;
  // Mantiene el aviso y la referencia juntos en la última página.
  espacio(altoPuntualidad + 8 + 24);
  caja(altoPuntualidad, '#fffbeb', '#fde68a');
  fuente(11, true, '#78350f');
  pdf.text('Puntualidad', margen + 6, y + 8);
  fuente(11, false, '#78350f');
  pdf.text(puntualidad, margen + 6, y + 15, { lineHeightFactor: 1.36 });
  y += altoPuntualidad + 8;

  espacio(24);
  fuente(10, true, PETROLEO);
  pdf.text(`Referencia de cita: ${referencia}`, margen, y + 4);
  fuente(9, false, GRIS);
  pdf.text(`ID de reserva: ${cita.id}`, margen, y + 11);
  const verificado = new Date(datos.verificadoEn).toLocaleString('es-BO', {
    timeZone: 'America/La_Paz',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  pdf.text(texto(`Pago verificado el ${verificado}.`), margen, y + 18);
  return pdf;
}

/** Inicia una descarga del navegador; no abre el diálogo de impresión. */
export async function descargarPdfConfirmacion(
  cita: CitaRespuesta,
): Promise<void> {
  const documento = await crearPdfConfirmacion(cita);
  const url = URL.createObjectURL(documento.output('blob'));
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = `DuoDent-confirmacion-${cita.id}.pdf`;
  document.body.appendChild(enlace);
  try {
    enlace.click();
  } finally {
    enlace.remove();
    // Se conserva hasta que el navegador haya comenzado a leer el archivo.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
