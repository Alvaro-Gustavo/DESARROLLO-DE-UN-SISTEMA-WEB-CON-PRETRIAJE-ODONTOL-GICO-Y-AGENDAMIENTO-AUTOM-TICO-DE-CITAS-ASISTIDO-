import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { FichaClinica } from '../../domain/entities/ficha-clinica.entity';
import { FirmaClinicaNoPermitidaError } from '../../domain/errors/fichas-clinicas.errors';
import {
  FICHA_CLINICA_REPOSITORY,
  FichaClinicaRepositoryPort,
  type FichaConPiezas,
} from '../../domain/ports/ficha-clinica.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { NumeroPieza } from '../../domain/value-objects/numero-pieza.vo';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeFirmarActoClinico } from '../visibilidad';

/**
 * Un campo que solo contiene espacios es un campo vacio.
 *
 * Identica a la de RegistrarFichaClinicaUseCase, y se repite en vez de
 * compartirse porque son cuatro lineas sin regla de negocio propia; extraerlas
 * crearia un modulo comun por un `trim`.
 */
const normalizarTexto = (valor: string | null): string | null => {
  const limpio = valor?.trim() ?? '';
  return limpio.length === 0 ? null : limpio;
};

export interface HallazgoConfirmado {
  readonly numeroPieza: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
}

export interface ConfirmarDocumentacionComando {
  readonly pacienteId: string;
  readonly citaId: string | null;
  /**
   * Lo escribe el DOCTOR, nunca el modelo.
   *
   * El contrato de extraccion no tiene ningun campo capaz de rellenarlo: ver la
   * nota de cabecera de prompt-documentacion.ts. Que este campo exista aqui y no
   * alli es la frontera entre transcribir y diagnosticar, expresada en tipos.
   */
  readonly diagnostico: string | null;
  readonly notas: string | null;
  readonly hallazgos: readonly HallazgoConfirmado[];
}

/**
 * Documentacion clinica asistida (Modulo 6, funcion 2) — mitad de CONFIRMACION.
 *
 * QUE SIGNIFICA "CONFIRMAR" AQUI, sin eufemismos: este caso de uso NO sabe que
 * hubo un modelo de por medio, y no debe saberlo. No recibe un identificador de
 * propuesta, no la recupera de ninguna parte y no comprueba que lo confirmado se
 * parezca a lo extraido. Recibe los datos que el doctor devolvio y los escribe
 * bajo su firma.
 *
 * Es deliberado, y la alternativa era peor. Guardar la propuesta para cotejarla
 * despues daria una falsa garantia —nada impide al doctor editarla entera, que es
 * justamente el objetivo— y crearia un registro de texto clinico generado por un
 * modelo, sin firma de nadie, en un sistema donde todo dato clinico tiene un
 * responsable. Lo que se persiste es la afirmacion del profesional; el modelo
 * ahorro tecleo y no aparece en la cadena de responsabilidad.
 *
 * LA FICHA ES SUCESORA, NO UNA CORRECCION. Escribe una ficha NUEVA con sus
 * anotaciones de odontograma. No actualiza ninguna existente, porque
 * `fichas_clinicas` es un ledger append-only: `trg_bloquear_mutacion_fichas`
 * rechazaria el UPDATE con SQLSTATE 23001. El estado vigente del odontograma es
 * la ultima anotacion de cada pieza, asi que una entrada nueva ES la forma de
 * corregir — el historial conserva las dos.
 *
 * ATOMICIDAD OBLIGATORIA. La ficha y sus piezas se escriben en UNA transaccion.
 * Sin ella, un fallo a mitad dejaria una ficha sin los hallazgos que la
 * justifican, y en una tabla append-only esa ficha huerfana no se podria ni
 * completar ni borrar. Por eso el puerto gana `crearConPiezas` en vez de
 * encadenar aqui `crear` + N `agregarPieza`.
 */
@Injectable()
export class ConfirmarDocumentacionClinicaUseCase {
  constructor(
    @Inject(FICHA_CLINICA_REPOSITORY)
    private readonly fichas: FichaClinicaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    comando: ConfirmarDocumentacionComando,
    solicitante: Solicitante,
  ): Promise<FichaConPiezas> {
    // Defensa en profundidad: RolesGuard ya restringe el endpoint a ODONTOLOGO.
    // Se repite porque la autorizacion a nivel de recurso es logica de negocio
    // (ASVS V4.1.3), y porque SUPERADMIN audita pero no firma.
    if (!puedeFirmarActoClinico(solicitante)) {
      throw new FirmaClinicaNoPermitidaError();
    }

    const diagnostico = normalizarTexto(comando.diagnostico);
    const notas = normalizarTexto(comando.notas);

    /*
      Se exige contenido ANTES de escribir, no despues: `id` y `creadoEn` los
      genera el motor, asi que cuando existiria una FichaClinica que validar la
      fila ya estaria escrita — y escrita para siempre. Ver
      FichaClinica.exigirContenido.
    */
    FichaClinica.exigirContenido(diagnostico, notas);

    /*
      LOS VALUE OBJECTS SE APLICAN OTRA VEZ, y no es redundante con la
      extraccion. Lo que llega aqui no es lo que salio de alli: el doctor pudo
      editarlo, anadir piezas a mano o llamar a este endpoint sin haber pasado
      nunca por el extractor —que es una via legitima—. Confiar en el filtrado de
      la mitad anterior seria confiar en que el cliente no cambio nada.

      Aqui `NumeroPieza.crear()` LANZA en vez de descartar, al reves que en la
      extraccion: alli el autor era un modelo y perder un hallazgo era mejor que
      abortar; aqui el autor es una persona que puede corregir la peticion, y
      descartarle una pieza en silencio guardaria una ficha distinta de la que
      creyo firmar.
    */
    const piezas = comando.hallazgos.map((hallazgo) => ({
      numeroPieza: NumeroPieza.crear(hallazgo.numeroPieza),
      estado: hallazgo.estado,
      observacion: normalizarTexto(hallazgo.observacion),
    }));

    // El doctor firmante sale del token, nunca del cuerpo: si el cliente pudiera
    // enviarlo, cualquiera con permiso de escritura podria atribuir un acto
    // clinico a un colega que nunca vio al paciente — en una tabla que no admite
    // correccion.
    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    return this.fichas.crearConPiezas(
      {
        pacienteId: comando.pacienteId,
        doctorId,
        citaId: comando.citaId,
        diagnostico,
        notas,
      },
      piezas,
    );
  }
}
