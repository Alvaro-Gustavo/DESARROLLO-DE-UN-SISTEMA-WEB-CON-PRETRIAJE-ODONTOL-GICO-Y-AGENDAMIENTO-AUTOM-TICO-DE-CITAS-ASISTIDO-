ALTER TABLE "usuarios" ADD COLUMN "google_subject" TEXT;
CREATE UNIQUE INDEX "usuarios_google_subject_key" ON "usuarios" ("google_subject");

CREATE TABLE "altas_pacientes_pendientes" (
    "id" UUID NOT NULL PRIMARY KEY,
    "email" CITEXT NOT NULL,
    "password_hash" TEXT,
    "google_subject" TEXT,
    "nombre_completo" VARCHAR(200),
    "fecha_nacimiento" DATE,
    "telefono_contacto" VARCHAR(20),
    "expira_en" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "chk_alta_paciente_tipo" CHECK (
      ("google_subject" IS NOT NULL AND "password_hash" IS NULL) OR
      ("google_subject" IS NULL AND "password_hash" IS NOT NULL
        AND "nombre_completo" IS NOT NULL AND "fecha_nacimiento" IS NOT NULL
        AND "telefono_contacto" IS NOT NULL)
    )
);
CREATE INDEX "altas_pacientes_pendientes_expira_en_idx" ON "altas_pacientes_pendientes" ("expira_en");
