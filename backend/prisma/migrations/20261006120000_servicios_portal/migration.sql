-- CreateTable
CREATE TABLE "servicios_portal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "titulo" VARCHAR(120) NOT NULL,
    "descripcion_corta" VARCHAR(280) NOT NULL,
    "descripcion_larga" TEXT NOT NULL,
    "imagen_url" VARCHAR(300),
    "orden" SMALLINT NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "servicios_portal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_servicios_portal_vitrina" ON "servicios_portal"("activo", "orden", "titulo");


-- ---------------------------------------------------------------------------
-- RESTRICCIONES QUE PRISMA NO PUEDE EXPRESAR
--
-- Van en SQL crudo por la misma razon que el EXCLUDE de `citas` y los CHECK de
-- `transacciones_financieras`: el esquema de Prisma no tiene sintaxis para
-- ellas, y dejarlas solo en la capa de aplicacion significa que una escritura
-- por cualquier otra via las esquiva.
-- ---------------------------------------------------------------------------

-- Un titulo en blanco produce una tarjeta sin encabezado en el portal, que es
-- un defecto visible al visitante y que ninguna validacion de DTO impide si la
-- fila se inserta desde psql o desde una migracion futura.
--
-- `btrim` y no solo `length`: '   ' tiene longitud 3 y es igual de inutil.
ALTER TABLE "servicios_portal"
  ADD CONSTRAINT "chk_servicio_titulo_no_vacio"
  CHECK (btrim("titulo") <> '');

ALTER TABLE "servicios_portal"
  ADD CONSTRAINT "chk_servicio_descripcion_corta_no_vacia"
  CHECK (btrim("descripcion_corta") <> '');

ALTER TABLE "servicios_portal"
  ADD CONSTRAINT "chk_servicio_descripcion_larga_no_vacia"
  CHECK (btrim("descripcion_larga") <> '');

-- El orden es una posicion en una rejilla, no una magnitud con signo. Un
-- negativo colocaria la tarjeta antes de la primera de forma invisible para
-- quien administra desde el panel, que solo ve numeros desde 0.
ALTER TABLE "servicios_portal"
  ADD CONSTRAINT "chk_servicio_orden_no_negativo"
  CHECK ("orden" >= 0);

-- La imagen es una RUTA del propio backend, nunca una URL externa.
--
-- Esto es una medida de seguridad, no de formato. Sin ella, quien pudiera
-- escribir en esta columna haria que el portal —que es PUBLICO— cargara una
-- imagen de un dominio de terceros: un pixel de seguimiento sobre cada
-- visitante, o contenido sustituido sin tocar el sistema. Al exigir que empiece
-- por '/uploads/', la columna solo puede apuntar a lo que este backend sirve.
ALTER TABLE "servicios_portal"
  ADD CONSTRAINT "chk_servicio_imagen_es_local"
  CHECK ("imagen_url" IS NULL OR "imagen_url" LIKE '/uploads/%');
