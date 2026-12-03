-- ---------------------------------------------------------------------------
-- VENCIMIENTO DE PRESUPUESTOS
--
-- El enum `estado_presupuesto` declaraba VENCIDO desde el DDL inicial, pero la
-- tabla no tenia ninguna columna de la que vencer: solo `creado_en`. El estado
-- era inalcanzable.
--
-- POR QUE LA COLUMNA ES NULLABLE. Un presupuesto en BORRADOR todavia no se ha
-- ofrecido a nadie, asi que no hay nada que pueda caducar. La fecha se fija al
-- ENVIAR, que es el momento en que el precio pasa a ser un compromiso frente al
-- paciente. Ponerle un DEFAULT al crear habria hecho caducar borradores que
-- nadie llego a mandar.
--
-- POR QUE `estado` NO GUARDA NUNCA 'VENCIDO'. El vencimiento se DERIVA
-- comparando fecha_vencimiento con la hora actual, y no se escribe en la
-- columna. Almacenarlo exigiria que algo —un cron, un barrido perezoso— lo
-- actualizara, y el dia que ese disparador fallara la columna diria ENVIADO
-- sobre un presupuesto caducado. Un dato derivado que se calcula al leer no
-- puede quedarse obsoleto.
--
-- El valor VENCIDO permanece en el enum: es lo que la API devuelve como estado
-- vigente, aunque la fila guarde ENVIADO. Eliminarlo del tipo seria una
-- migracion destructiva sobre un enum ya auditado, a cambio de nada.
-- ---------------------------------------------------------------------------

ALTER TABLE "presupuestos"
    ADD COLUMN "fecha_vencimiento" TIMESTAMPTZ(6);

-- Una vigencia que termina antes de empezar no es un presupuesto caducado, es
-- un dato corrupto. La aplicacion ya lo impide; esto lo garantiza.
ALTER TABLE "presupuestos"
    ADD CONSTRAINT "chk_vencimiento_posterior_creacion"
    CHECK ("fecha_vencimiento" IS NULL OR "fecha_vencimiento" > "creado_en");

COMMENT ON COLUMN "presupuestos"."fecha_vencimiento" IS 'Se fija al ENVIAR, no al crear: un BORRADOR no se ha ofrecido a nadie y no puede caducar. El estado VENCIDO se deriva comparando esta columna con la hora actual y NUNCA se almacena en `estado`, para que no pueda quedarse obsoleto si falla el proceso que lo actualizaria.';

-- ---------------------------------------------------------------------------
-- Indices
--
-- PostgreSQL NO crea indice automatico para una clave foranea (solo para
-- PRIMARY KEY y UNIQUE). Sin el primero, cargar un presupuesto con sus items
-- —que es la unica forma de cargarlo, porque el total se calcula sumandolos—
-- recorre la tabla entera de items en cada lectura.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "idx_presupuesto_items_presupuesto"
    ON "presupuesto_items"("presupuesto_id");

-- El listado siempre acota por paciente y ordena por fecha descendente.
CREATE INDEX IF NOT EXISTS "idx_presupuestos_paciente"
    ON "presupuestos"("paciente_id", "creado_en" DESC);
