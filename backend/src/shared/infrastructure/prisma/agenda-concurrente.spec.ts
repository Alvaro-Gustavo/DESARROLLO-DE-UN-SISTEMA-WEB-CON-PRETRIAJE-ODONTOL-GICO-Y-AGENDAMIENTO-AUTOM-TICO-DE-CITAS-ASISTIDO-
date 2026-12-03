import { esAbortoPorConcurrencia } from './agenda-concurrente';

/**
 * La parte deterministica de la correccion del deadlock en la agenda.
 *
 * La carrera en si solo la puede provocar una prueba E2E, y de forma
 * intermitente. Lo que si se puede fijar aqui es que el reconocimiento no falle
 * en silencio: si dejara de reconocer el 40P01, el perdedor volveria a salir
 * como 500.
 */
describe('esAbortoPorConcurrencia', () => {
  /*
    Copia literal del texto que el conector produjo en la prueba de estres del
    2026-10-08: el SQLSTATE viaja dentro del mensaje, no en `error.code`.
  */
  const DEADLOCK_REAL =
    'ConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "40P01", message: "deadlock detected", severity: "ERROR", detail: Some("Process 115 waits for ShareLock on transaction 30603; blocked by process 117."), column: None, hint: None }), transient: false })';

  it('reconoce el deadlock con el texto real del conector', () => {
    expect(esAbortoPorConcurrencia(new Error(DEADLOCK_REAL))).toBe(true);
  });

  it('reconoce el fallo de serializacion (40001)', () => {
    expect(
      esAbortoPorConcurrencia(
        new Error('code: "40001", could not serialize access'),
      ),
    ).toBe(true);
  });

  it('busca tambien en `meta`, donde algunas versiones dejan el texto del motor', () => {
    const error = Object.assign(new Error('Transaction failed'), {
      meta: { code: '40P01', message: 'deadlock detected' },
    });

    expect(esAbortoPorConcurrencia(error)).toBe(true);
  });

  it('NO confunde el rechazo del EXCLUDE con un abort por concurrencia', () => {
    const exclusion = new Error(
      'code: "23P01", conflicting key value violates exclusion constraint "excl_citas_doctor_sin_solapamiento"',
    );

    expect(esAbortoPorConcurrencia(exclusion)).toBe(false);
  });

  it('ignora lo que no es un Error', () => {
    expect(esAbortoPorConcurrencia('40P01')).toBe(false);
    expect(esAbortoPorConcurrencia(undefined)).toBe(false);
  });
});
