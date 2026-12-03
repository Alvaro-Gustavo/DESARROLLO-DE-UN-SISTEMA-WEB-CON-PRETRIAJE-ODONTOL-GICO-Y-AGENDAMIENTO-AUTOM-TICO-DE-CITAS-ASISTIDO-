-- ============================================================================
-- DUODENT · Migracion inicial
-- ----------------------------------------------------------------------------
-- Escrita A MANO, no generada por `prisma migrate dev`.
--
-- Motivo: Prisma no modela EXCLUDE constraints, triggers ni indices parciales.
-- Una migracion autogenerada los omitiria, y una `migrate dev` posterior podria
-- borrarlos en silencio. Este archivo es la FUENTE DE VERDAD del esquema.
--
-- Equivale al DDL duodent_v1.sql validado el 2026-09-15 contra PostgreSQL 17.7
-- con 9/9 casos de prueba en BEGIN...ROLLBACK. Incluye los 4 bloques de
-- correccion de la auditoria (hallazgos H-01 a H-07).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. EXTENSIONES
--    Van ANTES de cualquier tabla que use sus tipos (hallazgo H-01: citext
--    estaba declarado despues de CREATE TABLE usuarios, que ya usaba CITEXT,
--    y el script abortaba con: type "citext" does not exist).
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "citext";
CREATE EXTENSION IF NOT EXISTS "btree_gist";

-- ---------------------------------------------------------------------------
-- 1. ENUMS
-- ---------------------------------------------------------------------------
CREATE TYPE "rol_usuario" AS ENUM ('SUPERADMIN', 'RECEPCIONISTA', 'ODONTOLOGO', 'PACIENTE');
CREATE TYPE "estado_cita" AS ENUM ('AGENDADA', 'CONFIRMADA', 'CHECKIN', 'EN_ATENCION', 'COMPLETADA', 'CANCELADA', 'NO_ASISTIO');
CREATE TYPE "estado_pieza_dental" AS ENUM ('SANA', 'CARIES', 'OBTURADA', 'AUSENTE', 'CORONA', 'ENDODONCIA', 'EXTRACCION_INDICADA');
CREATE TYPE "tipo_movimiento_financiero" AS ENUM ('CARGO', 'PAGO', 'AJUSTE', 'REEMBOLSO');
CREATE TYPE "estado_presupuesto" AS ENUM ('BORRADOR', 'ENVIADO', 'ACEPTADO', 'RECHAZADO', 'VENCIDO');

-- ---------------------------------------------------------------------------
-- 2. IDENTIDAD
-- ---------------------------------------------------------------------------
CREATE TABLE "usuarios" (
    "id"                 UUID         NOT NULL DEFAULT gen_random_uuid(),
    "email"              CITEXT       NOT NULL,
    "password_hash"      TEXT         NOT NULL,
    "rol"                "rol_usuario" NOT NULL,
    "activo"             BOOLEAN      NOT NULL DEFAULT true,
    "mfa_habilitado"     BOOLEAN      NOT NULL DEFAULT false,
    "intentos_fallidos"  SMALLINT     NOT NULL DEFAULT 0,
    "bloqueado_hasta"    TIMESTAMPTZ(6),
    "creado_en"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "actualizado_en"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_password_hash_formato" CHECK ("password_hash" LIKE '$argon2id$%')
);
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

COMMENT ON TABLE "usuarios" IS 'Tabla de identidad y autenticacion unica. Fuente de verdad de credenciales. Acceso restringido: solo capa Auth y SuperAdmin (auditoria).';
COMMENT ON COLUMN "usuarios"."password_hash" IS 'Hash Argon2id (memory=64MB, iterations=3). Nunca loguear ni exponer via API.';

-- ---------------------------------------------------------------------------
-- 3. PERFILES (1:0..1 con usuarios)
-- ---------------------------------------------------------------------------
CREATE TABLE "doctores" (
    "id"                 UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id"         UUID NOT NULL,
    "especialidad"       VARCHAR(100) NOT NULL,
    "numero_colegiatura" VARCHAR(50)  NOT NULL,
    "creado_en"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "doctores_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "doctores_usuario_id_key" ON "doctores"("usuario_id");
CREATE UNIQUE INDEX "doctores_numero_colegiatura_key" ON "doctores"("numero_colegiatura");

CREATE TABLE "recepcionistas" (
    "id"         UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID NOT NULL,
    "creado_en"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "recepcionistas_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recepcionistas_usuario_id_key" ON "recepcionistas"("usuario_id");

CREATE TABLE "pacientes" (
    "id"                UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id"        UUID NOT NULL,
    "nombre_completo"   VARCHAR(200) NOT NULL,
    "fecha_nacimiento"  DATE NOT NULL,
    "telefono_contacto" VARCHAR(20),
    "creado_en"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "pacientes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_fecha_nacimiento_pasada" CHECK ("fecha_nacimiento" < CURRENT_DATE)
);
CREATE UNIQUE INDEX "pacientes_usuario_id_key" ON "pacientes"("usuario_id");

COMMENT ON TABLE "pacientes" IS 'Perfil de paciente. Datos personales sujetos a Habeas Data (Art. 130 CPE Bolivia). El paciente tiene derecho ARCO sobre estos campos.';

-- ---------------------------------------------------------------------------
-- 4. CATALOGO DE TRATAMIENTOS
-- ---------------------------------------------------------------------------
CREATE TABLE "tipos_tratamiento" (
    "id"               UUID NOT NULL DEFAULT gen_random_uuid(),
    "doctor_id"        UUID NOT NULL,
    "nombre"           VARCHAR(150) NOT NULL,
    "precio_base"      DECIMAL(10,2) NOT NULL,
    "duracion_minutos" SMALLINT NOT NULL,
    "activo"           BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "tipos_tratamiento_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tipos_tratamiento_precio_base_check" CHECK ("precio_base" >= 0),
    CONSTRAINT "tipos_tratamiento_duracion_minutos_check" CHECK ("duracion_minutos" > 0)
);
CREATE UNIQUE INDEX "tipos_tratamiento_doctor_id_nombre_key" ON "tipos_tratamiento"("doctor_id", "nombre");

-- ---------------------------------------------------------------------------
-- 5. CITAS
-- ---------------------------------------------------------------------------
CREATE TABLE "citas" (
    "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
    "paciente_id"         UUID NOT NULL,
    "doctor_id"           UUID NOT NULL,
    "tipo_tratamiento_id" UUID NOT NULL,
    "fecha_hora_inicio"   TIMESTAMPTZ(6) NOT NULL,
    "fecha_hora_fin"      TIMESTAMPTZ(6) NOT NULL,
    "estado"              "estado_cita" NOT NULL DEFAULT 'AGENDADA',
    "creado_por"          UUID NOT NULL,
    "creado_en"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "citas_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_rango_horario_valido" CHECK ("fecha_hora_fin" > "fecha_hora_inicio")
);

CREATE INDEX "idx_citas_doctor_fecha"   ON "citas"("doctor_id", "fecha_hora_inicio");
CREATE INDEX "idx_citas_paciente_fecha" ON "citas"("paciente_id", "fecha_hora_inicio");

-- >>> OBJETO NO EXPRESABLE EN schema.prisma <<<
-- Prevencion de doble-booking a nivel de motor. Los indices B-tree de arriba
-- ordenan, no restringen; se conservan porque el GIST resuelve solapamiento,
-- no busquedas ordenadas por fecha.
--
-- Tres decisiones de diseno validadas en la auditoria:
--   1. tstzrange, no tsrange: las columnas ya son TIMESTAMPTZ. Un tsrange
--      forzaria un cast dependiente de la zona horaria de sesion, que ademas
--      no es IMMUTABLE y el indice rechazaria.
--   2. Limites '[)': inicio inclusivo, fin exclusivo. Sin esto, una cita que
--      termina a las 10:00 y otra que empieza a las 10:00 se considerarian
--      solapadas, y el sistema rechazaria agendas consecutivas validas.
--   3. Solo se excluye 'CANCELADA' (MAYUSCULAS, es el literal real del enum).
--      NO_ASISTIO sigue bloqueando: el doctor reservo y consumio ese horario.
--
-- Violarlo devuelve SQLSTATE 23P01 (exclusion_violation).
ALTER TABLE "citas"
    ADD CONSTRAINT "excl_citas_doctor_sin_solapamiento"
    EXCLUDE USING gist (
        "doctor_id" WITH =,
        tstzrange("fecha_hora_inicio", "fecha_hora_fin", '[)') WITH &&
    )
    WHERE ("estado" <> 'CANCELADA');

COMMENT ON TABLE "citas" IS 'Agenda de citas. La prevencion de solapamiento por doctor se implementa con el EXCLUDE constraint excl_citas_doctor_sin_solapamiento (btree_gist). Complementa la validacion de dominio, no la sustituye.';

-- ---------------------------------------------------------------------------
-- 6. FICHAS CLINICAS
-- ---------------------------------------------------------------------------
CREATE TABLE "fichas_clinicas" (
    "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
    "paciente_id"         UUID NOT NULL,
    "doctor_id"           UUID NOT NULL,
    "cita_id"             UUID,
    "diagnostico_cifrado" BYTEA,
    "notas_cifradas"      BYTEA,
    "creado_en"           TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "fichas_clinicas_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_fichas_doctor"   ON "fichas_clinicas"("doctor_id");
CREATE INDEX "idx_fichas_paciente" ON "fichas_clinicas"("paciente_id");

COMMENT ON TABLE "fichas_clinicas" IS 'Dato de categoria especial (salud). Acceso EXCLUSIVO al doctor_id asignado + SuperAdmin en modo auditoria. Cifrado a nivel de aplicacion, no pgcrypto nativo, para mantener la clave fuera de la base de datos comprometida.';

CREATE TABLE "odontograma_piezas" (
    "id"               UUID NOT NULL DEFAULT gen_random_uuid(),
    "ficha_clinica_id" UUID NOT NULL,
    "numero_pieza"     SMALLINT NOT NULL,
    "estado_pieza"     "estado_pieza_dental" NOT NULL,
    "observacion"      TEXT,
    "registrado_en"    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "odontograma_piezas_pkey" PRIMARY KEY ("id"),
    -- Hallazgo H-07: el rango continuo 11..48 aceptaba 19, 20, 29, 30, 39 y 40,
    -- que no corresponden a ninguna pieza dental. FDI agrupa por cuadrantes.
    CONSTRAINT "chk_numero_pieza_fdi" CHECK (
        "numero_pieza" BETWEEN 11 AND 18 OR
        "numero_pieza" BETWEEN 21 AND 28 OR
        "numero_pieza" BETWEEN 31 AND 38 OR
        "numero_pieza" BETWEEN 41 AND 48
    )
);

-- ---------------------------------------------------------------------------
-- 7. FINANZAS (ledger inmutable)
-- ---------------------------------------------------------------------------
CREATE TABLE "transacciones_financieras" (
    "id"                       UUID NOT NULL DEFAULT gen_random_uuid(),
    "paciente_id"              UUID NOT NULL,
    "cita_id"                  UUID,
    "tipo_movimiento"          "tipo_movimiento_financiero" NOT NULL,
    "monto"                    DECIMAL(10,2) NOT NULL,
    "registrado_por"           UUID NOT NULL,
    "registrado_en"            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "transaccion_corregida_id" UUID,

    CONSTRAINT "transacciones_financieras_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transacciones_financieras_monto_check" CHECK ("monto" <> 0),
    -- Hallazgo H-06: un AJUSTE sin origen es un numero sin explicacion.
    CONSTRAINT "chk_ajuste_referencia_origen"
        CHECK ("tipo_movimiento" <> 'AJUSTE' OR "transaccion_corregida_id" IS NOT NULL)
);

CREATE INDEX "idx_transacciones_paciente" ON "transacciones_financieras"("paciente_id", "registrado_en");

-- >>> INDICE PARCIAL, NO EXPRESABLE EN schema.prisma <<<
CREATE INDEX "idx_transacciones_corrige"
    ON "transacciones_financieras"("transaccion_corregida_id")
    WHERE "transaccion_corregida_id" IS NOT NULL;

COMMENT ON TABLE "transacciones_financieras" IS 'Ledger inmutable de movimientos financieros. No se permite UPDATE, DELETE ni TRUNCATE (se revierte con un movimiento AJUSTE compensatorio) - garantiza trazabilidad ante auditoria (ASVS V1.2.2).';
COMMENT ON COLUMN "transacciones_financieras"."transaccion_corregida_id" IS 'Asiento de reversa: apunta al movimiento que este AJUSTE corrige. Obligatorio para tipo_movimiento = AJUSTE.';

-- >>> TRIGGERS, NO EXPRESABLES EN schema.prisma <<<
-- El ERRCODE es esencial: sin el, PostgreSQL emite P0001 (raise_exception), el
-- mismo codigo generico que cualquier otra excepcion de PL/pgSQL, y Prisma no
-- puede distinguir "violaste la inmutabilidad del ledger" de otro error.
CREATE OR REPLACE FUNCTION fn_bloquear_mutacion_ledger()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'transacciones_financieras es un ledger inmutable: % denegado sobre la fila %',
        TG_OP, OLD.id
        USING ERRCODE = 'restrict_violation',
              HINT    = 'Registre un movimiento tipo AJUSTE referenciando transaccion_corregida_id.';
    RETURN NULL;  -- inalcanzable; explicito para claridad
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_update_ledger
    BEFORE UPDATE OR DELETE ON "transacciones_financieras"
    FOR EACH ROW EXECUTE FUNCTION fn_bloquear_mutacion_ledger();

-- TRUNCATE no opera fila por fila, asi que no existe OLD que pasar a un trigger
-- FOR EACH ROW: el trigger de arriba NO lo intercepta. PostgreSQL exige
-- FOR EACH STATEMENT para este evento; declararlo FOR EACH ROW falla al crearlo
-- con "TRUNCATE FOR EACH ROW triggers are not supported".
CREATE OR REPLACE FUNCTION fn_bloquear_truncate_ledger()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'transacciones_financieras es un ledger inmutable: TRUNCATE denegado sobre %',
        TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation',
              HINT    = 'El ledger no se vacia. Para corregir saldos, registre movimientos AJUSTE.';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bloquear_truncate_ledger
    BEFORE TRUNCATE ON "transacciones_financieras"
    FOR EACH STATEMENT                       -- obligatorio para TRUNCATE
    EXECUTE FUNCTION fn_bloquear_truncate_ledger();

-- ---------------------------------------------------------------------------
-- 8. PRESUPUESTOS
-- ---------------------------------------------------------------------------
CREATE TABLE "presupuestos" (
    "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
    "paciente_id" UUID NOT NULL,
    "doctor_id"   UUID NOT NULL,
    "estado"      "estado_presupuesto" NOT NULL DEFAULT 'BORRADOR',
    "creado_en"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "presupuestos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "presupuesto_items" (
    "id"                  UUID NOT NULL DEFAULT gen_random_uuid(),
    "presupuesto_id"      UUID NOT NULL,
    "tipo_tratamiento_id" UUID NOT NULL,
    "cantidad"            SMALLINT NOT NULL,
    "precio_unitario"     DECIMAL(10,2) NOT NULL,

    CONSTRAINT "presupuesto_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "presupuesto_items_cantidad_check" CHECK ("cantidad" > 0),
    CONSTRAINT "presupuesto_items_precio_unitario_check" CHECK ("precio_unitario" >= 0)
);

-- ---------------------------------------------------------------------------
-- 9. PRE-TRIAJE IA
-- ---------------------------------------------------------------------------
CREATE TABLE "pretriaje_sesiones" (
    "id"                    UUID NOT NULL DEFAULT gen_random_uuid(),
    "paciente_id"           UUID NOT NULL,
    "resumen_clasificacion" JSONB NOT NULL,
    "creado_en"             TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "pretriaje_sesiones_pkey" PRIMARY KEY ("id")
);

COMMENT ON TABLE "pretriaje_sesiones" IS 'Resultado de clasificacion orientativa (no diagnostica). No almacenar el texto libre del paciente sin minimizacion previa (ASVS V13.2.1).';

-- ---------------------------------------------------------------------------
-- 10. SESIONES / TOKENS
-- ---------------------------------------------------------------------------
CREATE TABLE "refresh_tokens" (
    "id"         UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expira_en"  TIMESTAMPTZ(6) NOT NULL,
    "revocado"   BOOLEAN NOT NULL DEFAULT false,
    "creado_en"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- >>> INDICE PARCIAL, NO EXPRESABLE EN schema.prisma <<<
CREATE INDEX "idx_refresh_tokens_usuario"
    ON "refresh_tokens"("usuario_id")
    WHERE "revocado" = false;

COMMENT ON COLUMN "refresh_tokens"."token_hash" IS 'Nunca almacenar el token en texto plano.';

-- ---------------------------------------------------------------------------
-- 11. AUDITORIA
-- ---------------------------------------------------------------------------
CREATE TABLE "auditoria_logs" (
    "id"               UUID NOT NULL DEFAULT gen_random_uuid(),
    "usuario_id"       UUID,
    "accion"           VARCHAR(100) NOT NULL,
    "recurso_afectado" VARCHAR(150),
    "trace_id"         UUID NOT NULL,
    "metadata"         JSONB,
    "ocurrido_en"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "auditoria_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_auditoria_usuario_fecha" ON "auditoria_logs"("usuario_id", "ocurrido_en" DESC);
CREATE INDEX "idx_auditoria_trace_id"      ON "auditoria_logs"("trace_id");
CREATE INDEX "idx_auditoria_accion_fecha"  ON "auditoria_logs"("accion", "ocurrido_en" DESC);

COMMENT ON TABLE "auditoria_logs" IS 'Registro append-only de eventos criticos. No debe contener password_hash, tokens en claro, ni contenido clinico textual (ASVS V7.1.4).';

-- ---------------------------------------------------------------------------
-- 12. CLAVES FORANEAS
--     Todas ON DELETE RESTRICT: integridad referencial estricta.
-- ---------------------------------------------------------------------------
ALTER TABLE "doctores"       ADD CONSTRAINT "doctores_usuario_id_fkey"       FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "recepcionistas" ADD CONSTRAINT "recepcionistas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pacientes"      ADD CONSTRAINT "pacientes_usuario_id_fkey"      FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tipos_tratamiento" ADD CONSTRAINT "tipos_tratamiento_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "citas" ADD CONSTRAINT "citas_paciente_id_fkey"         FOREIGN KEY ("paciente_id")         REFERENCES "pacientes"("id")         ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "citas" ADD CONSTRAINT "citas_doctor_id_fkey"           FOREIGN KEY ("doctor_id")           REFERENCES "doctores"("id")          ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "citas" ADD CONSTRAINT "citas_tipo_tratamiento_id_fkey" FOREIGN KEY ("tipo_tratamiento_id") REFERENCES "tipos_tratamiento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "citas" ADD CONSTRAINT "citas_creado_por_fkey"          FOREIGN KEY ("creado_por")          REFERENCES "usuarios"("id")          ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "fichas_clinicas" ADD CONSTRAINT "fichas_clinicas_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fichas_clinicas" ADD CONSTRAINT "fichas_clinicas_doctor_id_fkey"   FOREIGN KEY ("doctor_id")   REFERENCES "doctores"("id")  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fichas_clinicas" ADD CONSTRAINT "fichas_clinicas_cita_id_fkey"     FOREIGN KEY ("cita_id")     REFERENCES "citas"("id")     ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "odontograma_piezas" ADD CONSTRAINT "odontograma_piezas_ficha_clinica_id_fkey" FOREIGN KEY ("ficha_clinica_id") REFERENCES "fichas_clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "transacciones_financieras" ADD CONSTRAINT "transacciones_financieras_paciente_id_fkey"              FOREIGN KEY ("paciente_id")              REFERENCES "pacientes"("id")                 ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transacciones_financieras" ADD CONSTRAINT "transacciones_financieras_cita_id_fkey"                  FOREIGN KEY ("cita_id")                  REFERENCES "citas"("id")                     ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transacciones_financieras" ADD CONSTRAINT "transacciones_financieras_registrado_por_fkey"           FOREIGN KEY ("registrado_por")           REFERENCES "usuarios"("id")                  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transacciones_financieras" ADD CONSTRAINT "transacciones_financieras_transaccion_corregida_id_fkey" FOREIGN KEY ("transaccion_corregida_id") REFERENCES "transacciones_financieras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "presupuestos" ADD CONSTRAINT "presupuestos_doctor_id_fkey"   FOREIGN KEY ("doctor_id")   REFERENCES "doctores"("id")  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "presupuesto_items" ADD CONSTRAINT "presupuesto_items_presupuesto_id_fkey"      FOREIGN KEY ("presupuesto_id")      REFERENCES "presupuestos"("id")      ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "presupuesto_items" ADD CONSTRAINT "presupuesto_items_tipo_tratamiento_id_fkey" FOREIGN KEY ("tipo_tratamiento_id") REFERENCES "tipos_tratamiento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pretriaje_sesiones" ADD CONSTRAINT "pretriaje_sesiones_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "auditoria_logs" ADD CONSTRAINT "auditoria_logs_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
