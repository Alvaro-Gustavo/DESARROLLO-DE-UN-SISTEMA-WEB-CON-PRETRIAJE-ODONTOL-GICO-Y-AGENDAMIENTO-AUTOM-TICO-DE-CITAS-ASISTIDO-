-- ---------------------------------------------------------------------------
-- AUDITORIA APPEND-ONLY
--
-- Eleva a regla fisica lo que hasta hoy solo afirmaba un COMMENT. `auditoria_logs`
-- se declaraba "registro append-only de eventos criticos (ASVS V7.1.4)" desde el
-- init, pero nada en la base impedia un UPDATE o un DELETE sobre ella. Un
-- comentario no es un control: quien pueda escribir en la tabla puede reescribir
-- su propio rastro, que es justo el ataque que un registro de auditoria existe
-- para hacer imposible.
--
-- Cuarta aplicacion del patron de ledger inmutable del proyecto, tras
-- transacciones_financieras, fichas_clinicas y odontograma_piezas. Se mantiene
-- ERRCODE = 'restrict_violation' (SQLSTATE 23001) por coherencia con las tres
-- anteriores: el adaptador distingue "violaste la inmutabilidad" de un fallo
-- cualquiera por ese codigo, y P0001 —el que emite PL/pgSQL por defecto— no
-- permite distinguirlo.
-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- 1. RETIRADA DE LA CLAVE FORANEA hacia `usuarios`
--
-- ESTE PASO ES OBLIGATORIO, NO UNA MEJORA OPCIONAL. Sin el, el trigger de abajo
-- produce un interbloqueo permanente:
--
--   a) `auditoria_logs_usuario_id_fkey` es ON DELETE RESTRICT.
--   b) Una fila de auditoria que referencia al usuario U impide borrar a U.
--   c) Con el trigger, esa fila tampoco se puede borrar.
--   => U queda INDELEBLE para siempre, y con el toda fila que lo referencie.
--
-- ON DELETE SET NULL no resuelve nada: es un UPDATE sobre `auditoria_logs`, y el
-- trigger lo rechaza igual. ON DELETE CASCADE es peor todavia — permitiria
-- destruir el rastro de auditoria borrando al usuario auditado, que es
-- exactamente el ataque del que hablabamos.
--
-- La regla que se aplica: un registro de auditoria debe SOBREVIVIR a lo que
-- audita. Que el usuario 3f2a... ya no exista no invalida el hecho de que ese
-- identificador ejecuto un borrado el 18 de septiembre; lo contextualiza.
--
-- Se conserva `idx_auditoria_usuario_fecha`: el indice no depende de la FK y
-- sigue siendo la via de consulta "que hizo este usuario".
-- ---------------------------------------------------------------------------
ALTER TABLE "auditoria_logs"
    DROP CONSTRAINT IF EXISTS "auditoria_logs_usuario_id_fkey";

COMMENT ON COLUMN "auditoria_logs"."usuario_id" IS
    'UUID del actor. Sin clave foranea a proposito: un registro de auditoria sobrevive al usuario que audita. NULL cuando el evento ocurre sin identidad resuelta (login fallido).';


-- ---------------------------------------------------------------------------
-- 2. TRIGGERS FOR EACH ROW: bloquean UPDATE y DELETE
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_bloquear_mutacion_auditoria()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        '% es un registro de auditoria append-only: % denegado sobre la fila %',
        TG_TABLE_NAME, TG_OP, OLD.id
        USING ERRCODE = 'restrict_violation',
              HINT    = 'Un evento auditado no se corrige ni se retira: se registra un evento nuevo que lo contextualiza.';
    RETURN NULL;  -- inalcanzable; explicito para claridad
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_mutacion_auditoria
    BEFORE UPDATE OR DELETE ON "auditoria_logs"
    FOR EACH ROW EXECUTE FUNCTION fn_bloquear_mutacion_auditoria();


-- ---------------------------------------------------------------------------
-- 3. TRIGGER FOR EACH STATEMENT: bloquea TRUNCATE
--
-- TRUNCATE no opera fila por fila: no hay OLD que pasar, y el trigger de arriba
-- NO lo intercepta. PostgreSQL exige FOR EACH STATEMENT para este evento;
-- declararlo FOR EACH ROW falla al crearlo con "TRUNCATE FOR EACH ROW triggers
-- are not supported".
--
-- Sin esta parte, toda la inmutabilidad de arriba se evade con una sentencia.
-- Es el mismo hallazgo que ya se documento en el ledger financiero y en el
-- clinico, y se repite aqui porque el error es facil de cometer una cuarta vez.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_bloquear_truncate_auditoria()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        '% es un registro de auditoria append-only: TRUNCATE denegado',
        TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation',
              HINT    = 'El rastro de auditoria no se vacia.';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_truncate_auditoria
    BEFORE TRUNCATE ON "auditoria_logs"
    FOR EACH STATEMENT                       -- obligatorio para TRUNCATE
    EXECUTE FUNCTION fn_bloquear_truncate_auditoria();


-- ---------------------------------------------------------------------------
-- 4. COMMENT actualizado
--
-- El texto anterior describia una intencion. Este describe un control existente.
-- ---------------------------------------------------------------------------
COMMENT ON TABLE "auditoria_logs" IS
    'Registro append-only de eventos criticos (ASVS V7.1.4). UPDATE, DELETE y TRUNCATE bloqueados por trigger con SQLSTATE 23001. Sin clave foranea a usuarios: el rastro sobrevive al usuario auditado. No debe contener password_hash, tokens en claro, ni contenido clinico textual.';
