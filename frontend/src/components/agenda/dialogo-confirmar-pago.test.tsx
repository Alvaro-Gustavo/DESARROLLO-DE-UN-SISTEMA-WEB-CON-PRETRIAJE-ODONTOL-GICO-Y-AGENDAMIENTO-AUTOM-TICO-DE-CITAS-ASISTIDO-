import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';

import { DialogoConfirmarPago } from './dialogo-confirmar-pago';
import type { CitaRespuesta } from '@/types/api';

/*
  PRIMERA PRUEBA DE RENDER DEL PROYECTO.

  Hasta hoy las 141 verdes eran todas de funciones puras y los 56 componentes no
  tenian ninguna — `@testing-library/react` estaba instalado y sin usar desde el
  2026-09-25. Se empieza por este componente y no por otro a proposito: es el
  unico de la aplicacion cuyo boton **mueve dinero a un libro que no admite
  correcciones**, asi que es donde un cambio descuidado cuesta mas.

  SE USA `fireEvent` Y NO `userEvent`, que seria mas fiel a como pulsa una
  persona —con sus eventos de puntero y su foco—, porque `@testing-library/user-event`
  no esta instalado y aqui no justifica un paquete mas: lo que se comprueba es que
  un clic llame al manejador, no la mecanica del navegador. El dia que haya que
  probar foco o teclado, ese paquete se instala con un motivo.

  QUE SE PRUEBA Y QUE NO. No se prueba que el dialogo «se vea bien»: eso no es
  comprobable aqui y cambiara con cada ajuste de estilo. Se prueba lo que una
  recepcionista necesita leer antes de dar un cobro por verificado, y lo que el
  componente hace cuando ese dato falta. Son las decisiones que se tomaron
  pensando en el mostrador y que nada mas vigilaba.
*/

const CITA: CitaRespuesta = {
  id: '6f1a0f3e-0000-4000-8000-000000000001',
  pacienteId: '6f1a0f3e-0000-4000-8000-000000000002',
  doctorId: '6f1a0f3e-0000-4000-8000-000000000003',
  tipoTratamientoId: '6f1a0f3e-0000-4000-8000-000000000004',
  fechaHoraInicio: '2026-10-07T14:00:00.000Z',
  fechaHoraFin: '2026-10-07T15:30:00.000Z',
  duracionMinutos: 90,
  estado: 'RESERVADA',
  transicionesPermitidas: ['AGENDADA', 'EXPIRADA', 'CANCELADA'],
  ocupaAgenda: true,
  reservaExpiraEn: '2026-10-06T18:00:00.000Z',
  creadoPor: '6f1a0f3e-0000-4000-8000-000000000002',
  creadoEn: '2026-10-06T16:00:00.000Z',
};

/*
  LAS PROPIEDADES SE TOMAN DEL PROPIO COMPONENTE con `ComponentProps`, no se
  reescriben aqui. Con un objeto literal, `Partial<typeof propiedadesBase>`
  deducia `cita: CitaRespuesta | undefined` —porque el literal nunca era `null`—
  y la prueba del caso sin cita no compilaba. Derivarlas del componente ademas
  hace que anadir una propiedad obligatoria rompa esta prueba, que es lo que se
  quiere: una prueba que sigue compilando cuando el contrato cambia deja de
  cubrirlo.
*/
type Propiedades = ComponentProps<typeof DialogoConfirmarPago>;

const propiedadesBase: Propiedades = {
  cita: CITA,
  abierto: true,
  onCambioApertura: jest.fn(),
  nombrePaciente: 'Lucia Mendoza',
  nombreTratamiento: 'Ortodoncia correctiva',
  precioBase: '150.00',
  onConfirmar: jest.fn(),
  enviando: false,
};

const pintar = (cambios: Partial<Propiedades> = {}) =>
  render(<DialogoConfirmarPago {...propiedadesBase} {...cambios} />);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Lo que recepcion tiene que poder leer antes de confirmar', () => {
  it('nombra al paciente y el tratamiento', () => {
    pintar();

    expect(screen.getByText('Lucia Mendoza')).toBeInTheDocument();
    expect(screen.getByText('Ortodoncia correctiva')).toBeInTheDocument();
  });

  /*
    LA DURACION ES EL DATO QUE DELATA UNA CITA MAL AGENDADA: media hora para algo
    que son noventa minutos. Este es el ultimo momento en que detectarlo sale
    gratis, porque despues ya hay un asiento detras.
  */
  it('muestra la duracion de la cita', () => {
    pintar();

    expect(screen.getByText('1 h 30 min')).toBeInTheDocument();
  });

  it('muestra el adelanto a verificar y el precio del que sale', () => {
    pintar();

    expect(screen.getByText('Bs 45,00')).toBeInTheDocument();
    expect(screen.getByText(/30% de Bs 150,00/u)).toBeInTheDocument();
  });

  /*
    EL REDONDEO ES AL ALZA Y EN CENTAVOS ENTEROS, igual que el `Dinero` del
    backend. 30% de 1,05 son 0,315: la mitad de un centavo que, redondeada a la
    baja, haria que la pantalla anunciara un importe que el servidor NO va a
    asentar. El paciente pagaria por QR la cifra de la pantalla y faltaria un
    centavo en el libro.
  */
  it('el 30% se redondea al alza, como en el servidor', () => {
    pintar({ precioBase: '1.05' });

    expect(screen.getByText('Bs 0,32')).toBeInTheDocument();
  });

  /*
    QUE EL ACTO SEA «YA LO VI PAGADO» Y NO «COBRAR» ES LA DIFERENCIA QUE IMPORTA.
    La aplicacion no mueve dinero: el paciente paga por QR en su banco y
    recepcion da fe. Si el texto del boton derivara hacia «Cobrar», alguien
    acabaria pulsandolo antes de mirar el comprobante.
  */
  it('el boton dice que se verifica, no que se cobra', () => {
    pintar();

    expect(
      screen.getByRole('button', { name: /ya verifique el pago/iu }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /cobrar/iu }),
    ).not.toBeInTheDocument();
  });

  it('avisa de que el asiento no se deshace', () => {
    pintar();

    expect(
      screen.getByText(/no admite correcciones/iu),
    ).toBeInTheDocument();
  });
});

describe('Cuando el precio no se pudo resolver', () => {
  /*
    ES LA PRUEBA MAS VALIOSA DEL ARCHIVO. El catalogo del doctor se pide aparte y
    puede no haber llegado, o el tratamiento puede estar retirado. La via facil
    —un `?? '0.00'`— pintaria «Bs 0,00» y recepcion confirmaria un cobro contra un
    importe que nunca comprobo. Que el hueco se DIGA en vez de rellenarse con un
    cero es una decision que ninguna otra cosa vigilaba.
  */
  it('NO pinta un importe de cero', () => {
    pintar({ precioBase: undefined });

    expect(screen.queryByText('Bs 0,00')).not.toBeInTheDocument();
    expect(
      screen.getByText(/no se pudo resolver el precio/iu),
    ).toBeInTheDocument();
  });

  /*
    Y SIN EMBARGO SE PUEDE CONFIRMAR. El importe que se asienta lo calcula el
    servidor desde el precio del tratamiento; lo que falta aqui es la ayuda, no la
    operacion. Deshabilitar el boton impediria cobrar una reserva legitima por un
    catalogo que tardo en cargar.
  */
  it('pero el boton sigue habilitado, porque el importe lo calcula el servidor', () => {
    pintar({ precioBase: undefined });

    expect(
      screen.getByRole('button', { name: /ya verifique el pago/iu }),
    ).toBeEnabled();
  });
});

describe('El envio', () => {
  it('confirmar llama a onConfirmar una sola vez', () => {
    const onConfirmar = jest.fn();
    pintar({ onConfirmar });

    fireEvent.click(
      screen.getByRole('button', { name: /ya verifique el pago/iu }),
    );

    expect(onConfirmar).toHaveBeenCalledTimes(1);
  });

  /*
    LOS DOS BOTONES SE DESHABILITAN MIENTRAS SE ENVIA, y el de cancelar tambien
    importa: cerrar el aviso a mitad de envio descartaria la clave de
    idempotencia de este intento, y el reintento siguiente —con clave nueva—
    seria un cobro nuevo para el backend. La clave vive mientras el dialogo este
    abierto; esto evita cerrarlo justo cuando no se debe.
  */
  it('mientras envia, no se puede volver a pulsar ni cancelar', () => {
    pintar({ enviando: true });

    expect(
      screen.getByRole('button', { name: /confirmando/iu }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: /cancelar/iu })).toBeDisabled();
  });

  it('cancelar pide cerrar el aviso', () => {
    const onCambioApertura = jest.fn();
    pintar({ onCambioApertura });

    fireEvent.click(screen.getByRole('button', { name: /cancelar/iu }));

    expect(onCambioApertura).toHaveBeenCalledWith(false);
  });
});

describe('Sin cita en revision', () => {
  /*
    `cita === null` es el estado normal del componente: esta montado en la agenda
    todo el tiempo y solo se abre al pulsar. Se comprueba que no reviente ni
    filtre datos de la cita anterior.
  */
  it('no pinta el detalle de ninguna cita', () => {
    pintar({ cita: null, abierto: false });

    expect(screen.queryByText('Lucia Mendoza')).not.toBeInTheDocument();
  });
});
