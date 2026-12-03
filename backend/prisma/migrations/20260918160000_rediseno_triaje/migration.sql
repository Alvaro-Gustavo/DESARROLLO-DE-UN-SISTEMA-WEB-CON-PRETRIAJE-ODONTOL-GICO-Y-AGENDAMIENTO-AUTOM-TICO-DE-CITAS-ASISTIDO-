-- ---------------------------------------------------------------------------
-- REDISENO DE `pretriaje_sesiones` -> `triaje_sesiones`
--
-- Decision registrada en el vault:
--   05_Registro/2026-09-18 - ADR Rediseno de pretriaje_sesiones.md
--
-- La tabla original era residuo del diseno descartado del Modulo 6: un
-- clasificador aislado que guardaba un JSON que nadie consumia. El enfoque
-- nuevo la convierte en soporte de UNA funcion concreta —el triaje-orquestador,
-- que clasifica sintoma -> especialidad y alimenta el agendamiento— y esa
-- funcion necesita una forma distinta.
--
-- SEGURIDAD DEL CAMBIO: ambas bases tienen la tabla VACIA, verificado el
-- 2026-09-18 en duodent_dev y duodent_test. El DROP no pierde ningun dato.
-- Si esta migracion se aplicara sobre una base con filas, habria que convertir
-- en vez de recrear; no es el caso y no se escribe conversion especulativa.
-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- 1. RETIRADA DE LA TABLA ANTIGUA
--
-- Cero referencias en `src/`, cero filas. El nombre nombraba una fase —"pre"
-- triaje— que el diseno ya no tiene.
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS "pretriaje_sesiones";


-- ---------------------------------------------------------------------------
-- 2. TABLA NUEVA
--
-- Cuatro cambios de fondo respecto a la anterior, cada uno con su motivo:
--
--   a) `paciente_id` pasa a ser ANULABLE. El triaje orienta el agendamiento y
--      eso ocurre a menudo antes de que exista ficha de paciente. Exigirlo
--      obligaba a crear el paciente para poder triarlo, que es el orden
--      inverso al real.
--
--   b) `paciente_id` NO lleva clave foranea, y es lección aprendida en la
--      migracion 20260918120000_auditoria_append_only: una tabla append-only
--      referenciada con ON DELETE RESTRICT vuelve INDELEBLE a la fila
--      referenciada —el borrado lo bloquea el FK y la fila que bloquea no se
--      puede retirar por el trigger—. `pacientes` SI se borra en las suites
--      E2E, asi que repetir el FK aqui reintroduciria ese interbloqueo, esta
--      vez de forma latente hasta que el Modulo 6 empezara a escribir.
--
--   c) `especialidad_sugerida`, `modelo` y `version_prompt` salen del JSON y
--      pasan a ser columnas. Lo que se filtra y se agrega tiene que ser
--      columna: dentro del JSONB no se puede preguntar "cuantos triajes
--      sugirieron endodoncia" sin recorrer la tabla entera. Y sin modelo ni
--      version de prompt, resultados de dos versiones distintas se mezclan y
--      cualquier metrica agregada deja de significar algo.
--
--   d) `resumen_clasificacion` es SALIDA del clasificador, NUNCA entrada del
--      paciente. No existe columna para el sintoma en texto libre: ASVS
--      V13.2.1 pedia minimizacion y en la tabla anterior eso era solo un aviso
--      en el COMMENT, no una propiedad de la estructura.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 2.a ENUMS CERRADOS DE LA SALIDA DEL CLASIFICADOR
--
-- Son la mitigacion de ASVS V13.2.1, no una comodidad de tipado. El limite del
-- sistema es que oriente SIN diagnosticar, y un VARCHAR libre no puede
-- sostenerlo: si el LLM devolviera "probable pulpitis irreversible", la base lo
-- aceptaria encantada. Con un enum, cualquier salida fuera del vocabulario se
-- rechaza en la frontera y el diagnostico es literalmente inexpresable.
--
-- AVISO DE ACOPLAMIENTO, declarado en vez de disimulado: `doctores.especialidad`
-- sigue siendo VARCHAR(100) libre —hoy solo existe el valor "Odontologia
-- general"—, asi que emparejar la especialidad SUGERIDA con un doctor real es
-- una correspondencia aproximada, no un JOIN. Unificar ambos vocabularios es una
-- decision de negocio pendiente y NO se resuelve aqui.
-- ---------------------------------------------------------------------------
CREATE TYPE "urgencia_triaje" AS ENUM ('BAJA', 'MEDIA', 'ALTA');

CREATE TYPE "especialidad_sugerida" AS ENUM (
    'ODONTOLOGIA_GENERAL',
    'ENDODONCIA',
    'PERIODONCIA',
    'ORTODONCIA',
    'CIRUGIA_ORAL',
    'ODONTOPEDIATRIA',
    'PROTESIS',
    'ESTETICA_DENTAL'
);

CREATE TABLE "triaje_sesiones" (
    "id"                    UUID NOT NULL DEFAULT gen_random_uuid(),
    "paciente_id"           UUID,
    "urgencia"              "urgencia_triaje" NOT NULL,
    "especialidad_sugerida" "especialidad_sugerida" NOT NULL,
    "modelo"                VARCHAR(100) NOT NULL,
    "version_prompt"        VARCHAR(50)  NOT NULL,
    "resumen_clasificacion" JSONB NOT NULL,
    "creado_en"             TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "triaje_sesiones_pkey" PRIMARY KEY ("id")
);

-- La urgencia es criterio de priorizacion en recepcion: se consulta por si sola.
-- Dejarla dentro del JSONB obligaria a recorrer la tabla para ordenar por ella,
-- que es el mismo defecto que este rediseño corrige en la especialidad.
CREATE INDEX "idx_triaje_urgencia_fecha"
    ON "triaje_sesiones"("urgencia", "creado_en" DESC);

-- Indice PARCIAL: las sesiones sin paciente —triaje previo al registro— no
-- aportan nada a la consulta "historial de triajes de este paciente" y solo
-- engordarian el indice.
CREATE INDEX "idx_triaje_paciente_fecha"
    ON "triaje_sesiones"("paciente_id", "creado_en" DESC)
    WHERE "paciente_id" IS NOT NULL;

-- Sostiene la pregunta que la tabla existe para responder: que sugiere el
-- clasificador y como evoluciona en el tiempo.
CREATE INDEX "idx_triaje_especialidad_fecha"
    ON "triaje_sesiones"("especialidad_sugerida", "creado_en" DESC);

COMMENT ON TABLE "triaje_sesiones" IS
    'Clasificacion orientativa, NO diagnostica (Modulo 6, funcion 1). Append-only: UPDATE, DELETE y TRUNCATE bloqueados por trigger con SQLSTATE 23001. resumen_clasificacion es SALIDA del clasificador, nunca el texto libre del paciente (ASVS V13.2.1). paciente_id sin FK a proposito: el registro sobrevive al paciente que referencia.';

COMMENT ON COLUMN "triaje_sesiones"."modelo" IS
    'Modelo que produjo la clasificacion. Sin el, resultados de versiones distintas se agregan juntos y la metrica pierde sentido.';


-- ---------------------------------------------------------------------------
-- 3. VINCULO CON EL DESENLACE, EN `citas` Y NO EN `triaje_sesiones`
--
-- La intuicion primera es poner `cita_id` en la sesion de triaje. No sirve: la
-- cita se agenda DESPUES de clasificar, asi que rellenarlo seria un UPDATE
-- sobre la fila de triaje. Y una prediccion editable despues de conocer el
-- resultado no permite evaluar nada — equivale a corregir el pronostico una vez
-- visto el partido.
--
-- Con la columna en `citas`, el vinculo se establece con un INSERT normal del
-- lado de la cita y la fila de triaje queda intacta desde que se escribe. La
-- tasa de aceptacion sale de un LEFT JOIN, que es justo lo que antes no se
-- podia hacer: la tabla anterior no registraba si la sugerencia se siguio, y
-- por tanto el clasificador no se podia evaluar nunca.
--
-- ANULABLE y sin DEFAULT: una cita agendada sin pasar por triaje queda en NULL,
-- que es la respuesta correcta —no hubo triaje— y no un dato que falte.
-- ---------------------------------------------------------------------------
ALTER TABLE "citas" ADD COLUMN "triaje_sesion_id" UUID;

ALTER TABLE "citas"
    ADD CONSTRAINT "citas_triaje_sesion_id_fkey"
    FOREIGN KEY ("triaje_sesion_id") REFERENCES "triaje_sesiones"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- PostgreSQL no crea indice automatico para una clave foranea (solo para
-- PRIMARY KEY y UNIQUE). Sin esto, el JOIN de evaluacion recorre `citas` entera.
CREATE INDEX "idx_citas_triaje" ON "citas"("triaje_sesion_id")
    WHERE "triaje_sesion_id" IS NOT NULL;

COMMENT ON COLUMN "citas"."triaje_sesion_id" IS
    'Sesion de triaje que origino esta cita, si la hubo. El vinculo vive aqui y no en triaje_sesiones para que la prediccion siga siendo inmutable: se establece al INSERTAR la cita, no actualizando el triaje.';


-- ---------------------------------------------------------------------------
-- 4. INMUTABILIDAD (quinta aplicacion del patron)
--
-- Tras transacciones_financieras, fichas_clinicas, odontograma_piezas y
-- auditoria_logs. Mismo ERRCODE = 'restrict_violation' (SQLSTATE 23001) por
-- coherencia: el adaptador distingue "se violo la inmutabilidad" de un fallo
-- cualquiera por ese codigo, y el P0001 que PL/pgSQL emite por defecto no
-- permite distinguirlo.
--
-- Aqui la inmutabilidad no es una garantia legal como en el ledger clinico: es
-- una condicion de validez experimental. Una prediccion que se puede reescribir
-- despues no mide nada.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_bloquear_mutacion_triaje()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        '% es un registro append-only: % denegado sobre la fila %',
        TG_TABLE_NAME, TG_OP, OLD.id
        USING ERRCODE = 'restrict_violation',
              HINT    = 'Una clasificacion no se corrige: se registra una sesion nueva. El desenlace se enlaza desde citas.triaje_sesion_id.';
    RETURN NULL;  -- inalcanzable; explicito para claridad
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_mutacion_triaje
    BEFORE UPDATE OR DELETE ON "triaje_sesiones"
    FOR EACH ROW EXECUTE FUNCTION fn_bloquear_mutacion_triaje();

-- TRUNCATE no opera fila por fila: no hay OLD que pasar y el trigger de arriba
-- NO lo intercepta. PostgreSQL exige FOR EACH STATEMENT para este evento.
-- Sin esta segunda mitad, la inmutabilidad se evade con una sola sentencia.
CREATE OR REPLACE FUNCTION fn_bloquear_truncate_triaje()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        '% es un registro append-only: TRUNCATE denegado',
        TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation',
              HINT    = 'El registro de clasificaciones no se vacia.';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_truncate_triaje
    BEFORE TRUNCATE ON "triaje_sesiones"
    FOR EACH STATEMENT                       -- obligatorio para TRUNCATE
    EXECUTE FUNCTION fn_bloquear_truncate_triaje();
