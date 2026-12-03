-- ---------------------------------------------------------------------------
-- LEDGER CLINICO INMUTABLE
--
-- Aplica a `fichas_clinicas` y `odontograma_piezas` el MISMO patron que ya
-- protege `transacciones_financieras`. Es la tercera aplicacion del patron,
-- anunciada en el contexto del proyecto ("ledger inmutable usado 3 veces").
--
-- POR QUE ESTAS DOS TABLAS SON UN LEDGER Y NO UN REGISTRO MUTABLE
--
-- Una ficha clinica es el testimonio de un acto medico fechado y firmado por un
-- doctor concreto. Un UPDATE sobre el diagnostico no "corrige un dato": reescribe
-- lo que consta que ese profesional afirmo ese dia, y destruye exactamente la
-- cadena de responsabilidad que el sistema existe para sostener (ASVS V1.2.2).
--
-- En el odontograma el argumento es aun mas directo: que la pieza 11 estuviera
-- CARIES en marzo y OBTURADA en junio ES el historial clinico. Sobrescribir la
-- fila no actualiza un estado, borra la evidencia de que hubo caries y de que se
-- trato. El estado vigente de una pieza es la ULTIMA fila por `registrado_en`,
-- no la unica fila.
--
-- CONSECUENCIA DE DISENO: al no existir UPDATE, tampoco hace falta
-- UNIQUE (ficha_clinica_id, numero_pieza). Repetir una pieza dentro de una misma
-- ficha deja de ser una anomalia a impedir y pasa a ser la forma normal de
-- registrar una evolucion. Lo mismo para `cita_id`, que no es UNIQUE: varias
-- fichas por cita son correctas, no un defecto.
-- ---------------------------------------------------------------------------

-- Indice del lado N de la FK. PostgreSQL NO crea indice automatico para una
-- clave foranea (solo lo hace para PRIMARY KEY y UNIQUE), asi que sin esto la
-- consulta del odontograma vigente —que une odontograma_piezas con
-- fichas_clinicas para filtrar por paciente— recorre la tabla entera de piezas
-- en cada lectura.
CREATE INDEX IF NOT EXISTS "idx_odontograma_ficha"
    ON "odontograma_piezas"("ficha_clinica_id");

-- ---------------------------------------------------------------------------
-- Triggers FOR EACH ROW: bloquean UPDATE y DELETE
--
-- El ERRCODE explicito es esencial y se toma del precedente del ledger
-- financiero: sin el, PL/pgSQL emite P0001 (raise_exception), el mismo codigo
-- generico que cualquier otra excepcion, y el adaptador no puede distinguir
-- "violaste la inmutabilidad" de un fallo cualquiera.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_bloquear_mutacion_clinica()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        '% es un ledger clinico inmutable: % denegado sobre la fila %',
        TG_TABLE_NAME, TG_OP, OLD.id
        USING ERRCODE = 'restrict_violation',
              HINT    = 'Una correccion se registra como una fila NUEVA que sucede a la anterior; el estado vigente es la ultima por fecha.';
    RETURN NULL;  -- inalcanzable; explicito para claridad
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_mutacion_fichas
    BEFORE UPDATE OR DELETE ON "fichas_clinicas"
    FOR EACH ROW EXECUTE FUNCTION fn_bloquear_mutacion_clinica();

CREATE TRIGGER trg_bloquear_mutacion_odontograma
    BEFORE UPDATE OR DELETE ON "odontograma_piezas"
    FOR EACH ROW EXECUTE FUNCTION fn_bloquear_mutacion_clinica();

-- ---------------------------------------------------------------------------
-- Triggers FOR EACH STATEMENT: bloquean TRUNCATE
--
-- TRUNCATE no opera fila por fila, asi que no existe OLD que pasar a un trigger
-- FOR EACH ROW: los de arriba NO lo interceptan. PostgreSQL exige
-- FOR EACH STATEMENT para este evento; declararlo FOR EACH ROW falla al crearlo
-- con "TRUNCATE FOR EACH ROW triggers are not supported".
--
-- Es el mismo hallazgo auditado en el ledger financiero y se repite aqui
-- deliberadamente: sin este trigger, la inmutabilidad de arriba se evade con una
-- sola sentencia.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_bloquear_truncate_clinico()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        '% es un ledger clinico inmutable: TRUNCATE denegado',
        TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation',
              HINT    = 'El historial clinico no se vacia.';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_truncate_fichas
    BEFORE TRUNCATE ON "fichas_clinicas"
    FOR EACH STATEMENT                       -- obligatorio para TRUNCATE
    EXECUTE FUNCTION fn_bloquear_truncate_clinico();

CREATE TRIGGER trg_bloquear_truncate_odontograma
    BEFORE TRUNCATE ON "odontograma_piezas"
    FOR EACH STATEMENT
    EXECUTE FUNCTION fn_bloquear_truncate_clinico();

COMMENT ON TABLE "odontograma_piezas" IS 'Ledger clinico append-only. El estado vigente de una pieza es la ultima fila por registrado_en, no la unica fila: sobrescribirla borraria la evolucion clinica (que hubo caries y que se trato). UPDATE, DELETE y TRUNCATE bloqueados por trigger.';
