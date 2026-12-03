-- MFA por TOTP, codigos de recuperacion y control de sesiones.
--
-- AUDITORIA DE LIMPIEZA PREVIA: se compararon las 22 tablas de la base con los
-- 22 modelos del esquema (sin deriva) y el uso de cada modelo en `src/`. La
-- unica tabla sin lectores ni escritores es `autorizaciones_reembolso`, y NO se
-- elimina: modela RN-08/RN-10 (reembolsos con segregacion de funciones), una
-- regla de negocio vigente cuyo flujo aun no se programo. Borrarla perderia sus
-- CHECK de segregacion, que son la parte dificil. La unica columna muerta,
-- `usuarios.mfa_habilitado`, se reutiliza abajo con su nombre nuevo.

-- 1. MFA en usuarios ---------------------------------------------------------

-- RENAME y no DROP + ADD (lo que propone `prisma migrate diff`): conserva el
-- valor de cada fila. Hoy es `false` en todas, pero una migracion no debe
-- depender de eso.
ALTER TABLE "usuarios" RENAME COLUMN "mfa_habilitado" TO "mfa_activo";

ALTER TABLE "usuarios"
    ADD COLUMN "mfa_secret"        TEXT,
    ADD COLUMN "mfa_ultimo_codigo" VARCHAR(6);

-- Un MFA activo sin secreto dejaria la cuenta sin forma de entrar: el login
-- pediria un codigo que nadie puede generar.
ALTER TABLE "usuarios" ADD CONSTRAINT "chk_mfa_activo_con_secreto"
    CHECK (NOT "mfa_activo" OR "mfa_secret" IS NOT NULL);

-- 2. Codigos de recuperacion -------------------------------------------------

CREATE TABLE "codigos_recuperacion" (
    "id"          UUID           NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id"  UUID           NOT NULL,
    "codigo_hash" VARCHAR(64)    NOT NULL,
    "usado_en"    TIMESTAMPTZ(6),
    "creado_en"   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "codigos_recuperacion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "codigos_recuperacion_usuario_id_fkey"
        FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "codigos_recuperacion_codigo_hash_key"
    ON "codigos_recuperacion" ("codigo_hash");
CREATE INDEX "idx_codigos_recuperacion_usuario"
    ON "codigos_recuperacion" ("usuario_id");

-- 3. Sesiones ----------------------------------------------------------------

CREATE TYPE "metodo_autenticacion" AS ENUM ('PASSWORD', 'GOOGLE');
CREATE TYPE "motivo_cierre_sesion" AS ENUM
    ('LOGOUT', 'REVOCADA_POR_ADMIN', 'REUTILIZACION_DE_TOKEN');

CREATE TABLE "sesiones" (
    "id"           UUID                   NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id"   UUID                   NOT NULL,
    "fecha_inicio" TIMESTAMPTZ(6)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip"           VARCHAR(45),
    "navegador"    VARCHAR(300),
    "metodo"       "metodo_autenticacion" NOT NULL,
    "con_mfa"      BOOLEAN                NOT NULL DEFAULT false,
    "ultimo_uso"   TIMESTAMPTZ(6)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha_cierre" TIMESTAMPTZ(6),
    "motivo"       "motivo_cierre_sesion",

    CONSTRAINT "sesiones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sesiones_usuario_id_fkey"
        FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    -- Cerrada sin motivo no dice nada al administrador; motivo sin cierre es
    -- una contradiccion.
    CONSTRAINT "chk_cierre_con_motivo"
        CHECK (("fecha_cierre" IS NULL) = ("motivo" IS NULL))
);

CREATE INDEX "idx_sesiones_usuario_inicio"
    ON "sesiones" ("usuario_id", "fecha_inicio" DESC);

-- Parcial: la pregunta frecuente es «¿que sesiones tiene abiertas?».
CREATE INDEX "idx_sesiones_abiertas"
    ON "sesiones" ("usuario_id") WHERE "fecha_cierre" IS NULL;

-- 4. Cada refresh token pertenece a una sesion -------------------------------

ALTER TABLE "refresh_tokens" ADD COLUMN "sesion_id" UUID;

ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_sesion_id_fkey"
    FOREIGN KEY ("sesion_id") REFERENCES "sesiones"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Cerrar una sesion revoca sus tokens vivos: busqueda por sesion.
CREATE INDEX "idx_refresh_tokens_sesion"
    ON "refresh_tokens" ("sesion_id") WHERE "revocado" = false;
