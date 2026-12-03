-- Bandeja de avisos de la aplicacion (campanita persistente).
--
-- Antes los avisos viajaban solo por SSE: si recepcion o el paciente no tenian
-- la pantalla abierta en ese instante, el aviso se perdia, y al recargar la
-- campanita quedaba vacia. Ahora cada aviso es una fila por destinatario.

CREATE TABLE "avisos_en_app" (
    "id"         UUID           NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID           NOT NULL,
    "tipo"       VARCHAR(40)    NOT NULL,
    "titulo"     VARCHAR(150)   NOT NULL,
    "mensaje"    VARCHAR(400)   NOT NULL,
    "cita_id"    UUID,
    "creado_en"  TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leido_en"   TIMESTAMPTZ(6),

    CONSTRAINT "avisos_en_app_pkey" PRIMARY KEY ("id"),
    -- CASCADE: la bandeja es solo de su titular; borrar la cuenta la vacia.
    CONSTRAINT "avisos_en_app_usuario_id_fkey"
        FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_avisos_usuario_fecha"
    ON "avisos_en_app" ("usuario_id", "creado_en" DESC);

-- El contador de la campanita: solo los no leidos.
CREATE INDEX "idx_avisos_no_leidos"
    ON "avisos_en_app" ("usuario_id") WHERE "leido_en" IS NULL;
