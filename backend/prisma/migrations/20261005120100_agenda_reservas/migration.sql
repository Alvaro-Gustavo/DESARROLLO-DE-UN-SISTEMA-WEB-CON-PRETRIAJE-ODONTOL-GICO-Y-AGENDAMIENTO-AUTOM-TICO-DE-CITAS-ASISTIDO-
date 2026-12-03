-- ---------------------------------------------------------------------------
-- AGENDA DE RESERVAS, REPROGRAMACION, REEMBOLSOS Y NOTIFICACIONES
--
-- Soporte estructural de las 30 reglas de negocio cerradas con el cliente.
-- Depende de 20261005120000_vocabularios_reserva, que anade los estados
-- RESERVADA y EXPIRADA al enum y renombra el catalogo de especialidades. Esa
-- migracion debe estar CONFIRMADA antes de esta: el predicado del EXCLUDE de
-- la seccion 4 usa el literal 'EXPIRADA'.
--
-- ESTADO DE LA BASE AL ESCRIBIRLA (duodent_dev, 2026-10-05):
--   usuarios 6 · pacientes 2 · doctores 2 · citas 7 · fichas 2
--   transacciones 3 · tipos_tratamiento 4 · triaje_sesiones 3 · presupuestos 0
--   doctores.especialidad contiene un unico valor: 'Odontologia general'
--
-- Las dos conversiones con relleno —`doctores.especialidad` y
-- `pacientes.responsable_usuario_id`— estan escritas contra esos datos reales y
-- ABORTAN si encuentran una fila que no puedan convertir, en vez de dejarla con
-- un valor por defecto. Una especialidad mal mapeada no da error: desaparece
-- del filtro por especialidad y el profesional deja de ser encontrable.
-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- 1. ESPECIALIDAD DEL ODONTOLOGO: TEXTO LIBRE -> CATALOGO CERRADO  (RN-25)
--
-- Prerrequisito declarado de RN-23 y RN-20 del documento: mientras la columna
-- fuera VARCHAR(100), un filtro por especialidad devolveria resultados
-- incompletos por diferencias de escritura —'Endodoncia', 'endodoncia',
-- 'Endodoncista'— y el paciente concluiria que no hay profesional disponible.
--
-- Se convierte con columna puente en vez de un USING directo porque el mapeo
-- no es mecanico: exige normalizar acentos, mayusculas y sinonimos. El bloque
-- DO final es la red de seguridad.
-- ---------------------------------------------------------------------------
ALTER TABLE "doctores" ADD COLUMN "especialidad_catalogo" "especialidad_odontologica";

UPDATE "doctores" SET "especialidad_catalogo" = CASE
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('odontologia general', 'general', 'odontologo general', 'odontologia')
        THEN 'ODONTOLOGIA_GENERAL'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('endodoncia', 'endodoncista')
        THEN 'ENDODONCIA'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('periodoncia', 'periodoncista')
        THEN 'PERIODONCIA'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('ortodoncia', 'ortodoncista')
        THEN 'ORTODONCIA'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('cirugia oral', 'cirugia', 'cirujano oral', 'cirugia maxilofacial')
        THEN 'CIRUGIA_ORAL'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('odontopediatria', 'odontopediatra', 'pediatrica')
        THEN 'ODONTOPEDIATRIA'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('protesis', 'protesista', 'rehabilitacion oral')
        THEN 'PROTESIS'::"especialidad_odontologica"
    WHEN lower(translate("especialidad", 'áéíóúÁÉÍÓÚñÑ', 'aeiouAEIOUnN')) IN
         ('estetica dental', 'estetica', 'odontologia estetica')
        THEN 'ESTETICA_DENTAL'::"especialidad_odontologica"
    ELSE NULL
END;

-- Aborta la migracion antes de perder la columna de origen si algun valor no
-- se pudo mapear. El mensaje nombra los valores exactos para que el mapeo de
-- arriba se pueda ampliar y reintentar.
DO $$
DECLARE
    sin_mapear text;
BEGIN
    SELECT string_agg(DISTINCT quote_literal("especialidad"), ', ')
      INTO sin_mapear
      FROM "doctores"
     WHERE "especialidad_catalogo" IS NULL;

    IF sin_mapear IS NOT NULL THEN
        RAISE EXCEPTION
            'RN-25: especialidades sin equivalencia en el catalogo cerrado: %. Amplie el CASE de la migracion 20261005120100_agenda_reservas y reintente.',
            sin_mapear;
    END IF;
END $$;

ALTER TABLE "doctores" ALTER COLUMN "especialidad_catalogo" SET NOT NULL;
ALTER TABLE "doctores" DROP COLUMN "especialidad";
ALTER TABLE "doctores" RENAME COLUMN "especialidad_catalogo" TO "especialidad";

-- El filtro por especialidad de RF-20 es el camino de acceso del paciente al
-- catalogo de profesionales. Sin indice recorre la tabla entera por consulta.
CREATE INDEX "idx_doctores_especialidad" ON "doctores" ("especialidad");

COMMENT ON COLUMN "doctores"."especialidad" IS
  'RN-25: catalogo cerrado, mismo tipo que triaje_sesiones.especialidad_sugerida. Convertida desde VARCHAR(100) libre en 20261005120100.';


-- ---------------------------------------------------------------------------
-- 2. JORNADA LABORAL POR PROFESIONAL  (RN-02, RF-18)
--
-- Lunes a viernes 09:00-20:00 con descanso de 12:00 a 13:00, sabados y toda
-- variacion configurables por profesional. Hasta ahora el sistema no tenia
-- NINGUN modelo de horario: la agenda aceptaba una cita a las tres de la
-- manana de un domingo porque no existia nada con lo que contrastarla.
--
-- MODELO DE BANDAS, no de dia con descanso. Un dia se representa con una fila
-- por tramo continuo de atencion: el martes tipico son dos filas, 09:00-12:00 y
-- 13:00-20:00. La alternativa —una fila por dia con cuatro columnas de hora y
-- un hueco de almuerzo— solo admite UN descanso y obliga a cambiar el esquema
-- el dia que alguien reserve dos horas intermedias para cirugia.
--
-- MINUTOS DESDE MEDIANOCHE, no `time`. Un `time` sin zona que se compara contra
-- un `timestamptz` arrastra una conversion implicita en cada consulta de
-- disponibilidad, y es exactamente donde se cuelan los errores de una hora. Un
-- entero no se puede interpretar mal: el huso es unico y fijo (America/La_Paz,
-- RN-02 y RNF-08), y la conversion ocurre una sola vez, explicita, en la capa
-- que genera la rejilla.
--
-- Rango 0..1440 y no 0..1439: 1440 es la medianoche del dia siguiente como
-- cierre de banda, que es la unica forma de expresar un turno que termina a las
-- 24:00 con un limite superior exclusivo.
-- ---------------------------------------------------------------------------
CREATE TYPE "dia_semana" AS ENUM
    ('LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO', 'DOMINGO');

CREATE TABLE "horarios_laborales" (
    "id"            UUID NOT NULL DEFAULT gen_random_uuid(),
    "doctor_id"     UUID NOT NULL,
    "dia_semana"    "dia_semana" NOT NULL,
    "minuto_inicio" SMALLINT NOT NULL,
    "minuto_fin"    SMALLINT NOT NULL,
    "creado_en"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "horarios_laborales_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "horarios_laborales_doctor_id_fkey"
        FOREIGN KEY ("doctor_id") REFERENCES "doctores" ("id") ON DELETE RESTRICT,

    CONSTRAINT "chk_banda_horaria_valida"
        CHECK ("minuto_fin" > "minuto_inicio"),
    CONSTRAINT "chk_banda_horaria_en_rango"
        CHECK ("minuto_inicio" >= 0 AND "minuto_fin" <= 1440),

    -- RN-01: la rejilla se genera en :00 y :30. Una banda que empezara a las
    -- 09:15 produciria huecos inalcanzables —el generador nunca propone esa
    -- hora— y los primeros quince minutos del dia quedarian invisibles sin que
    -- nada lo senalara. Alinear la banda a la rejilla es lo que hace que la
    -- jornada declarada y la jornada ofertable coincidan.
    CONSTRAINT "chk_banda_alineada_a_rejilla"
        CHECK ("minuto_inicio" % 30 = 0 AND "minuto_fin" % 30 = 0)
);

-- Dos bandas del mismo profesional en el mismo dia no pueden solaparse. Misma
-- tecnica que el EXCLUDE de `citas` y por el mismo motivo: la invariante
-- depende de OTRAS filas, asi que una comprobacion en la aplicacion tiene
-- ventana de carrera y esta no. `int4range` es un tipo nativo —no hace falta
-- declarar un rango de `time`— y btree_gist aporta las clases de operador que
-- permiten mezclar `=` sobre uuid y enum con `&&` sobre el rango en un mismo
-- indice GiST.
ALTER TABLE "horarios_laborales"
    ADD CONSTRAINT "excl_horarios_doctor_sin_solapamiento"
    EXCLUDE USING gist (
        "doctor_id" WITH =,
        "dia_semana" WITH =,
        int4range("minuto_inicio", "minuto_fin", '[)') WITH &&
    );

CREATE INDEX "idx_horarios_doctor_dia"
    ON "horarios_laborales" ("doctor_id", "dia_semana");

COMMENT ON TABLE "horarios_laborales" IS
  'RN-02/RF-18. Una fila por tramo continuo de atencion. Minutos desde medianoche en America/La_Paz, alineados a la rejilla de 30 min de RN-01. El solapamiento entre bandas lo impide excl_horarios_doctor_sin_solapamiento.';


-- ---------------------------------------------------------------------------
-- 3. EXCEPCIONES DE CALENDARIO  (RN-02)
--
-- La jornada semanal describe lo habitual; esta tabla describe el dia concreto
-- que se aparta de ello. Cubre los dos sentidos:
--
--   disponible = false  ->  cierre (vacaciones, feriado, congreso)
--   disponible = true   ->  apertura extraordinaria (el sabado que si atiende)
--
-- Con minutos NULL la excepcion abarca el dia completo; con minutos, solo ese
-- tramo. Un cierre parcial es lo que permite bloquear una tarde sin borrar la
-- banda semanal y tener que volver a crearla despues.
-- ---------------------------------------------------------------------------
CREATE TABLE "excepciones_horario" (
    "id"            UUID NOT NULL DEFAULT gen_random_uuid(),
    "doctor_id"     UUID NOT NULL,
    "fecha"         DATE NOT NULL,
    "disponible"    BOOLEAN NOT NULL,
    "minuto_inicio" SMALLINT,
    "minuto_fin"    SMALLINT,
    "motivo"        VARCHAR(200),
    "registrado_por" UUID NOT NULL,
    "creado_en"     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "excepciones_horario_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "excepciones_horario_doctor_id_fkey"
        FOREIGN KEY ("doctor_id") REFERENCES "doctores" ("id") ON DELETE RESTRICT,
    CONSTRAINT "excepciones_horario_registrado_por_fkey"
        FOREIGN KEY ("registrado_por") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,

    -- Los dos minutos van juntos o no van: un tramo con solo inicio no
    -- describe ningun intervalo y la consulta de disponibilidad no sabria
    -- hasta donde aplicarlo.
    CONSTRAINT "chk_excepcion_tramo_completo"
        CHECK (("minuto_inicio" IS NULL) = ("minuto_fin" IS NULL)),
    CONSTRAINT "chk_excepcion_tramo_valido"
        CHECK ("minuto_inicio" IS NULL OR
               ("minuto_fin" > "minuto_inicio"
                AND "minuto_inicio" >= 0 AND "minuto_fin" <= 1440)),
    -- Una apertura extraordinaria sin tramo no significa nada util: abriria el
    -- dia de 00:00 a 24:00. Un cierre sin tramo si es valido —cierra el dia—,
    -- de modo que la exigencia es asimetrica a proposito.
    CONSTRAINT "chk_excepcion_apertura_con_tramo"
        CHECK ("disponible" = false OR "minuto_inicio" IS NOT NULL)
);

CREATE INDEX "idx_excepciones_doctor_fecha"
    ON "excepciones_horario" ("doctor_id", "fecha");

COMMENT ON TABLE "excepciones_horario" IS
  'RN-02. Desviaciones de la jornada semanal para una fecha concreta. disponible=false cierra, disponible=true abre de forma extraordinaria. Minutos NULL = dia completo (solo valido en cierres).';


-- ---------------------------------------------------------------------------
-- 4. CITAS: RETENCION, REPROGRAMACION Y CADENA DE ORIGEN
--
-- RN-05 (vigencia de la reserva), RN-13 (limite de dos reprogramaciones y
-- traslado del adelanto), RN-09 (la cancelacion tardia computa como
-- inasistencia).
-- ---------------------------------------------------------------------------
ALTER TABLE "citas"
    ADD COLUMN "reserva_expira_en"   TIMESTAMPTZ(6),
    ADD COLUMN "veces_reprogramada"  SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN "cita_origen_id"      UUID,
    ADD COLUMN "cancelacion_tardia"  BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "citas"
    ADD CONSTRAINT "citas_cita_origen_id_fkey"
        FOREIGN KEY ("cita_origen_id") REFERENCES "citas" ("id") ON DELETE RESTRICT;

-- Una cita RESERVADA sin fecha de vencimiento es una retencion perpetua: el
-- barrido que libera huecos no la encontraria nunca y la franja quedaria
-- bloqueada de forma indefinida sin que nadie la hubiera pagado.
--
-- La implicacion es en un solo sentido a proposito. Al confirmarse el pago la
-- columna NO se limpia: deja constancia de hasta cuando estuvo retenida, que
-- es el dato con el que se mide si el plazo de RN-05 esta bien calibrado.
ALTER TABLE "citas"
    ADD CONSTRAINT "chk_reservada_con_vencimiento"
        CHECK ("estado" <> 'RESERVADA' OR "reserva_expira_en" IS NOT NULL);

-- RN-13 en el motor, no solo en el caso de uso. El limite de dos
-- reprogramaciones es la unica barrera frente a mover una cita
-- indefinidamente conservando el mismo adelanto, y es la clase de regla que un
-- endpoint nuevo olvida comprobar.
ALTER TABLE "citas"
    ADD CONSTRAINT "chk_limite_reprogramaciones"
        CHECK ("veces_reprogramada" >= 0 AND "veces_reprogramada" <= 2);

ALTER TABLE "citas"
    ADD CONSTRAINT "chk_cita_origen_distinta"
        CHECK ("cita_origen_id" IS NULL OR "cita_origen_id" <> "id");

-- -------------------------------------------------------------------
-- 4.1 REDEFINICION DEL EXCLUDE
--
-- El predicado original era `WHERE (estado <> 'CANCELADA')`. Con el estado
-- EXPIRADA ese predicado se vuelve un error silencioso y grave: una reserva
-- vencida seguiria ocupando la franja para el indice, de modo que el hueco
-- nunca volveria a ofertarse y el mecanismo de RN-05 liberaria el horario en
-- la aplicacion mientras la base lo mantiene bloqueado. El sintoma seria una
-- agenda que se vacia de citas y no admite ninguna nueva.
--
-- Se mantienen bloqueando NO_ASISTIO y COMPLETADA, por el motivo original: el
-- doctor consumio ese horario igualmente.
--
-- El DROP y el ADD van en la misma transaccion. No hay ventana en la que la
-- tabla quede sin proteccion.
-- -------------------------------------------------------------------
ALTER TABLE "citas" DROP CONSTRAINT "excl_citas_doctor_sin_solapamiento";

ALTER TABLE "citas"
    ADD CONSTRAINT "excl_citas_doctor_sin_solapamiento"
    EXCLUDE USING gist (
        "doctor_id" WITH =,
        tstzrange("fecha_hora_inicio", "fecha_hora_fin", '[)') WITH &&
    )
    WHERE ("estado" <> 'CANCELADA' AND "estado" <> 'EXPIRADA');

-- El barrido de RN-05 busca reservas vencidas y nada mas. Indice parcial para
-- que el coste no crezca con el historico de citas ya resueltas.
CREATE INDEX "idx_citas_reservas_por_vencer"
    ON "citas" ("reserva_expira_en")
    WHERE "estado" = 'RESERVADA';

COMMENT ON COLUMN "citas"."cita_origen_id" IS
  'RN-13: cita de la que esta procede por reprogramacion. Permite seguir el traslado del adelanto por la cadena completa sin recalcularlo.';


-- ---------------------------------------------------------------------------
-- 5. PACIENTES: RESPONSABLE Y PACIENTE SIN CUENTA  (RN-19 a RN-22)
--
-- Hasta ahora `pacientes.usuario_id` era UNIQUE NOT NULL: un 1:1 estricto que
-- hacia IMPOSIBLE registrar a un menor, porque habria exigido crearle una
-- cuenta de acceso con su propio correo. Ese era el bloqueo real detras de
-- RN-19.
--
-- Dos cambios:
--   usuario_id              pasa a ANULABLE  (el menor no tiene cuenta propia)
--   responsable_usuario_id  nuevo, OBLIGATORIO (quien paga y recibe avisos)
--
-- El UNIQUE sobre usuario_id se conserva intacto y sigue siendo correcto:
-- PostgreSQL admite multiples NULL en una columna unica, asi que varios
-- menores sin cuenta conviven sin colisionar, y un usuario sigue sin poder ser
-- dos pacientes.
--
-- RN-22 (mayoria de edad) no necesita nada mas: al cumplir dieciocho se crea
-- la cuenta y se escribe aqui su usuario_id. El `id` del paciente no cambia,
-- asi que la historia clinica, las citas y las transacciones siguen colgando
-- de la misma fila y no hay migracion de historial.
-- ---------------------------------------------------------------------------
ALTER TABLE "pacientes" ALTER COLUMN "usuario_id" DROP NOT NULL;

ALTER TABLE "pacientes" ADD COLUMN "responsable_usuario_id" UUID;

-- Relleno: todos los pacientes existentes son adultos con cuenta propia, de
-- modo que son responsables de si mismos (RN-19, caso del adulto).
UPDATE "pacientes"
   SET "responsable_usuario_id" = "usuario_id"
 WHERE "responsable_usuario_id" IS NULL;

DO $$
DECLARE
    huerfanos int;
BEGIN
    SELECT count(*) INTO huerfanos
      FROM "pacientes" WHERE "responsable_usuario_id" IS NULL;

    IF huerfanos > 0 THEN
        RAISE EXCEPTION
            'RN-19: % paciente(s) sin responsable asignable. Un paciente sin responsable no tiene a quien cobrar ni a quien notificar; asigne el responsable manualmente antes de aplicar esta migracion.',
            huerfanos;
    END IF;
END $$;

ALTER TABLE "pacientes" ALTER COLUMN "responsable_usuario_id" SET NOT NULL;

ALTER TABLE "pacientes"
    ADD CONSTRAINT "pacientes_responsable_usuario_id_fkey"
        FOREIGN KEY ("responsable_usuario_id") REFERENCES "usuarios" ("id") ON DELETE RESTRICT;

-- RN-21 dirige cada notificacion y cada comprobante al responsable. Esa
-- consulta parte del usuario y busca a su cargo, no al contrario.
CREATE INDEX "idx_pacientes_responsable"
    ON "pacientes" ("responsable_usuario_id");

COMMENT ON COLUMN "pacientes"."usuario_id" IS
  'RN-19: ANULABLE. Un menor registrado por su tutor existe como paciente sin cuenta de acceso. Sigue siendo UNIQUE; PostgreSQL admite multiples NULL.';
COMMENT ON COLUMN "pacientes"."responsable_usuario_id" IS
  'RN-19/RN-21: responsable de pago y destinatario de toda notificacion. En un adulto coincide con usuario_id; en un menor es el tutor.';


-- ---------------------------------------------------------------------------
-- 6. INDICACIONES PARA EL PACIENTE  (RN-17, RN-18, RF-28)
--
-- Campo propio, separado del diagnostico. RN-17 lo exige porque el diagnostico
-- clinico permanece de uso interno y el paciente necesita igualmente llevarse
-- algo escrito: que tomar, que evitar, cuando volver.
--
-- CIFRADO, como el diagnostico y las notas. Que su destinatario sea el
-- paciente no lo vuelve publico: sigue siendo informacion de salud de una
-- persona identificada, y el motivo del cifrado en reposo —que una base
-- comprometida no entregue el contenido clinico— aplica igual. El coste de
-- cifrarlo es una llamada al mismo adaptador que ya existe.
--
-- Columna NUEVA en una tabla append-only: las fichas anteriores la tendran en
-- NULL y es correcto, significa que esa atencion no emitio indicaciones.
-- ---------------------------------------------------------------------------
ALTER TABLE "fichas_clinicas" ADD COLUMN "indicaciones_cifradas" BYTEA;

COMMENT ON COLUMN "fichas_clinicas"."indicaciones_cifradas" IS
  'RN-17/RN-18: indicaciones redactadas por el odontologo PARA el paciente, separadas del diagnostico. Cifradas en reposo con el mismo adaptador que diagnostico_cifrado: el destinatario cambia, la naturaleza del dato no.';


-- ---------------------------------------------------------------------------
-- 7. SOLICITUDES DE REPROGRAMACION  (RN-12, RF-11, RF-12)
--
-- El paciente SOLICITA en linea; recepcion coordina con el odontologo y
-- EJECUTA. Son dos actos de personas distintas separados en el tiempo, asi que
-- necesitan una fila donde esperar: sin ella, la solicitud del paciente seria
-- una llamada telefonica sin rastro y el tramite no seria trazable, que es lo
-- que RN-12 pide explicitamente.
-- ---------------------------------------------------------------------------
CREATE TYPE "estado_solicitud_reprogramacion" AS ENUM
    ('PENDIENTE', 'APROBADA', 'RECHAZADA');

CREATE TABLE "solicitudes_reprogramacion" (
    "id"             UUID NOT NULL DEFAULT gen_random_uuid(),
    "cita_id"        UUID NOT NULL,
    "solicitado_por" UUID NOT NULL,
    "motivo"         VARCHAR(500) NOT NULL,
    "estado"         "estado_solicitud_reprogramacion" NOT NULL DEFAULT 'PENDIENTE',
    "resuelto_por"   UUID,
    "cita_nueva_id"  UUID,
    "observacion"    VARCHAR(500),
    "creado_en"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "resuelto_en"    TIMESTAMPTZ(6),

    CONSTRAINT "solicitudes_reprogramacion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "solicitudes_reprogramacion_cita_id_fkey"
        FOREIGN KEY ("cita_id") REFERENCES "citas" ("id") ON DELETE RESTRICT,
    CONSTRAINT "solicitudes_reprogramacion_solicitado_por_fkey"
        FOREIGN KEY ("solicitado_por") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,
    CONSTRAINT "solicitudes_reprogramacion_resuelto_por_fkey"
        FOREIGN KEY ("resuelto_por") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,
    CONSTRAINT "solicitudes_reprogramacion_cita_nueva_id_fkey"
        FOREIGN KEY ("cita_nueva_id") REFERENCES "citas" ("id") ON DELETE RESTRICT,

    -- Una solicitud resuelta tiene quien la resolvio y cuando; una pendiente no
    -- tiene ninguna de las dos cosas. El estado y el rastro de la resolucion no
    -- pueden contradecirse.
    CONSTRAINT "chk_resolucion_coherente"
        CHECK (("estado" = 'PENDIENTE'
                AND "resuelto_por" IS NULL AND "resuelto_en" IS NULL)
            OR ("estado" <> 'PENDIENTE'
                AND "resuelto_por" IS NOT NULL AND "resuelto_en" IS NOT NULL)),

    -- Solo una aprobacion produce cita nueva. Una solicitud rechazada con cita
    -- nueva apuntada seria un horario ocupado por un tramite que se denego.
    CONSTRAINT "chk_cita_nueva_solo_si_aprobada"
        CHECK ("cita_nueva_id" IS NULL OR "estado" = 'APROBADA'),

    CONSTRAINT "chk_cita_nueva_distinta"
        CHECK ("cita_nueva_id" IS NULL OR "cita_nueva_id" <> "cita_id")
);

-- Una sola solicitud pendiente por cita. Sin esto, un paciente que pulsa dos
-- veces genera dos tramites y recepcion coordina dos veces el mismo cambio con
-- el odontologo. Indice parcial unico: las resueltas no estorban, puede haber
-- varias por cita a lo largo de las dos reprogramaciones que permite RN-13.
CREATE UNIQUE INDEX "idx_solicitud_reprog_una_pendiente"
    ON "solicitudes_reprogramacion" ("cita_id")
    WHERE "estado" = 'PENDIENTE';

CREATE INDEX "idx_solicitud_reprog_pendientes"
    ON "solicitudes_reprogramacion" ("creado_en")
    WHERE "estado" = 'PENDIENTE';

COMMENT ON TABLE "solicitudes_reprogramacion" IS
  'RN-12: el paciente solicita, recepcion ejecuta. La fila es el tramite en espera entre ambos actos y lo que lo vuelve trazable.';


-- ---------------------------------------------------------------------------
-- 8. NOTIFICACIONES  (RN-15, RN-16, RN-21, RF-21 a RF-24)
--
-- Bandeja de salida. La peticion que confirma un pago no espera al servidor de
-- correo: escribe aqui y responde. Un SMTP caido deja notificaciones
-- PENDIENTES, no pagos sin registrar.
--
-- ESTA TABLA NO TIENE COLUMNA DE CUERPO, Y ES EL PUNTO CENTRAL DEL DISENO.
--
-- RN-16 establece que el diagnostico no viaja por correo: el mensaje lleva un
-- aviso de disponibilidad con enlace, y el contenido clinico se consulta
-- autenticado dentro del portal. Si existiera una columna `cuerpo TEXT`, la
-- regla dependeria de que cada programador recuerde no escribir el
-- diagnostico en ella, y bastaria un caso de uso descuidado para enviar por un
-- canal en claro lo que se cifro en reposo.
--
-- Al no haber columna de cuerpo, el contenido se deriva del `tipo` mediante
-- plantillas fijas en la aplicacion. Meter un diagnostico en un correo no es
-- algo que este prohibido: es algo que no se puede expresar. Es la misma
-- tecnica que ya protege al clasificador de triaje, donde el enum cerrado hace
-- inexpresable un diagnostico (ASVS V13.2.1).
-- ---------------------------------------------------------------------------
CREATE TYPE "tipo_notificacion" AS ENUM (
    'RESERVA_REGISTRADA',          -- hecha la reserva, pago pendiente (RN-05)
    'RESERVA_POR_VENCER',          -- la retencion esta a punto de expirar
    'RESERVA_EXPIRADA',            -- el horario se libero por falta de pago
    'PAGO_CONFIRMADO',             -- recepcion verifico el adelanto (RF-21)
    'RECORDATORIO_CITA',           -- 48 h antes (RN-15, RF-22)
    'REPROGRAMACION_APLICADA',     -- recepcion movio la cita (RF-23)
    'REPROGRAMACION_RECHAZADA',
    'CITA_CANCELADA_CONSULTORIO',  -- RN-11
    'REEMBOLSO_EJECUTADO',
    'INFORME_DISPONIBLE'           -- aviso con enlace, SIN contenido (RN-16, RF-24)
);

CREATE TYPE "estado_notificacion" AS ENUM ('PENDIENTE', 'ENVIADA', 'FALLIDA');

CREATE TABLE "notificaciones" (
    "id"                UUID NOT NULL DEFAULT gen_random_uuid(),
    "tipo"              "tipo_notificacion" NOT NULL,
    -- Destinatario: el RESPONSABLE del paciente, nunca el paciente sin cuenta
    -- (RN-21). Se resuelve al crear la fila y se congela aqui, para que un
    -- cambio de tutor posterior no reescriba a quien se aviso en su momento.
    "destinatario_id"   UUID NOT NULL,
    "email_destino"     CITEXT NOT NULL,
    "cita_id"           UUID,
    "estado"            "estado_notificacion" NOT NULL DEFAULT 'PENDIENTE',
    "programada_para"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "intentos"          SMALLINT NOT NULL DEFAULT 0,
    "enviada_en"        TIMESTAMPTZ(6),
    "ultimo_error"      VARCHAR(500),
    "creado_en"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "notificaciones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notificaciones_destinatario_id_fkey"
        FOREIGN KEY ("destinatario_id") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,
    CONSTRAINT "notificaciones_cita_id_fkey"
        FOREIGN KEY ("cita_id") REFERENCES "citas" ("id") ON DELETE RESTRICT,

    CONSTRAINT "chk_enviada_con_fecha"
        CHECK (("estado" = 'ENVIADA') = ("enviada_en" IS NOT NULL)),
    CONSTRAINT "chk_intentos_no_negativos"
        CHECK ("intentos" >= 0)
);

-- RN-15: un unico recordatorio por cita, garantizado por el motor. El barrido
-- que emite recordatorios se ejecuta periodicamente; si dos ejecuciones se
-- solapan —reinicio, despliegue, un cron duplicado— ambas verian la misma cita
-- pendiente y el paciente recibiria dos correos. Este indice hace que la
-- segunda insercion falle en vez de duplicar.
CREATE UNIQUE INDEX "idx_notificaciones_un_recordatorio_por_cita"
    ON "notificaciones" ("cita_id")
    WHERE "tipo" = 'RECORDATORIO_CITA' AND "cita_id" IS NOT NULL;

-- El despachador lee exactamente esto: lo pendiente cuya hora ya llego.
CREATE INDEX "idx_notificaciones_despacho"
    ON "notificaciones" ("programada_para")
    WHERE "estado" = 'PENDIENTE';

CREATE INDEX "idx_notificaciones_destinatario"
    ON "notificaciones" ("destinatario_id", "creado_en" DESC);

COMMENT ON TABLE "notificaciones" IS
  'Bandeja de salida (RF-21 a RF-24). SIN COLUMNA DE CUERPO a proposito: RN-16 impide que el diagnostico viaje por correo, y al no existir donde escribirlo el incumplimiento es inexpresable, no solo prohibido. El contenido se deriva del tipo con plantillas fijas en la aplicacion.';


-- ---------------------------------------------------------------------------
-- 9. CLAVES DE IDEMPOTENCIA  (RN-07, RNF-07)
--
-- "El doble clic no genera doble pago". El cliente envia una clave por
-- operacion; esta tabla la convierte en garantia.
--
-- El mecanismo es la PRIMARY KEY, no una consulta previa. El caso de uso
-- INSERTA primero: si la insercion pasa, es la primera vez y procede; si choca
-- contra la clave (SQLSTATE 23505), la operacion ya ocurrio y se devuelve el
-- `recurso_id` guardado. Un `SELECT` previo seguido de un `INSERT` tendria
-- entre ambos la ventana por la que entra justamente el segundo clic.
-- ---------------------------------------------------------------------------
CREATE TABLE "claves_idempotencia" (
    "clave"       VARCHAR(120) NOT NULL,
    "operacion"   VARCHAR(80)  NOT NULL,
    "usuario_id"  UUID NOT NULL,
    "recurso_id"  UUID,
    "creado_en"   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    -- La clave se compone con la operacion: la misma cadena enviada a dos
    -- endpoints distintos son dos intenciones distintas, y un unico espacio de
    -- claves haria que la segunda se descartara como repeticion de la primera.
    CONSTRAINT "claves_idempotencia_pkey" PRIMARY KEY ("operacion", "clave"),
    CONSTRAINT "claves_idempotencia_usuario_id_fkey"
        FOREIGN KEY ("usuario_id") REFERENCES "usuarios" ("id") ON DELETE RESTRICT
);

-- Las claves caducan: sin purga la tabla crece sin limite. El indice sostiene
-- el barrido de limpieza.
CREATE INDEX "idx_claves_idempotencia_antiguedad"
    ON "claves_idempotencia" ("creado_en");

COMMENT ON TABLE "claves_idempotencia" IS
  'RN-07/RNF-07. La garantia es la PRIMARY KEY: se inserta primero y se interpreta el 23505 como repeticion. Un SELECT previo dejaria abierta la ventana que el doble clic aprovecha.';


-- ---------------------------------------------------------------------------
-- 10. AUTORIZACION DE REEMBOLSO  (RN-08, RN-10, RF-15, RF-16)
--
-- Segregacion de funciones: el odontologo AUTORIZA, recepcion o superadmin
-- EJECUTA. Dos personas, dos momentos, ambos auditados. Es el mismo criterio
-- que separa quien aprueba un gasto de quien lo paga, y existe porque el
-- reembolso es la unica salida de dinero del sistema.
--
-- Esta tabla NO mueve dinero. El movimiento vive donde siempre: un asiento en
-- `transacciones_financieras`, que es inmutable. Aqui se guarda la decision y
-- el enlace al asiento que la materializo.
-- ---------------------------------------------------------------------------
CREATE TYPE "estado_autorizacion_reembolso" AS ENUM
    ('PENDIENTE', 'AUTORIZADA', 'DENEGADA', 'EJECUTADA');

CREATE TABLE "autorizaciones_reembolso" (
    "id"                UUID NOT NULL DEFAULT gen_random_uuid(),
    "cita_id"           UUID NOT NULL,
    "paciente_id"       UUID NOT NULL,
    "monto"             DECIMAL(10,2) NOT NULL,
    "motivo"            VARCHAR(500) NOT NULL,
    "estado"            "estado_autorizacion_reembolso" NOT NULL DEFAULT 'PENDIENTE',
    "solicitado_por"    UUID NOT NULL,
    "autorizado_por"    UUID,
    "autorizado_en"     TIMESTAMPTZ(6),
    "ejecutado_por"     UUID,
    "ejecutado_en"      TIMESTAMPTZ(6),
    "transaccion_id"    UUID,
    "creado_en"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "autorizaciones_reembolso_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "autorizaciones_reembolso_cita_id_fkey"
        FOREIGN KEY ("cita_id") REFERENCES "citas" ("id") ON DELETE RESTRICT,
    CONSTRAINT "autorizaciones_reembolso_paciente_id_fkey"
        FOREIGN KEY ("paciente_id") REFERENCES "pacientes" ("id") ON DELETE RESTRICT,
    CONSTRAINT "autorizaciones_reembolso_solicitado_por_fkey"
        FOREIGN KEY ("solicitado_por") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,
    CONSTRAINT "autorizaciones_reembolso_autorizado_por_fkey"
        FOREIGN KEY ("autorizado_por") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,
    CONSTRAINT "autorizaciones_reembolso_ejecutado_por_fkey"
        FOREIGN KEY ("ejecutado_por") REFERENCES "usuarios" ("id") ON DELETE RESTRICT,
    CONSTRAINT "autorizaciones_reembolso_transaccion_id_fkey"
        FOREIGN KEY ("transaccion_id") REFERENCES "transacciones_financieras" ("id") ON DELETE RESTRICT,

    CONSTRAINT "chk_reembolso_monto_positivo"
        CHECK ("monto" > 0),

    -- RN-10 en el motor. Que autoriza y ejecuta sean la misma persona anula la
    -- separacion entera: quien puede firmar su propia salida de caja no esta
    -- sujeto a control alguno. Es la clase de regla que no puede quedarse solo
    -- en el caso de uso.
    CONSTRAINT "chk_segregacion_autoriza_ejecuta"
        CHECK ("autorizado_por" IS NULL OR "ejecutado_por" IS NULL
               OR "autorizado_por" <> "ejecutado_por"),

    CONSTRAINT "chk_autorizacion_coherente"
        CHECK (("autorizado_por" IS NULL) = ("autorizado_en" IS NULL)),
    CONSTRAINT "chk_ejecucion_coherente"
        CHECK (("ejecutado_por" IS NULL) = ("ejecutado_en" IS NULL)),

    -- No se ejecuta lo que no se autorizo, y lo ejecutado deja asiento. El
    -- estado EJECUTADA sin transaccion seria dinero que consta devuelto y no
    -- aparece en el libro.
    CONSTRAINT "chk_ejecutada_con_asiento"
        CHECK ("estado" <> 'EJECUTADA'
               OR ("autorizado_por" IS NOT NULL
                   AND "ejecutado_por" IS NOT NULL
                   AND "transaccion_id" IS NOT NULL))
);

-- Un reembolso vivo por cita. Las denegadas no cuentan: tras una denegacion se
-- puede volver a solicitar.
CREATE UNIQUE INDEX "idx_reembolso_uno_vivo_por_cita"
    ON "autorizaciones_reembolso" ("cita_id")
    WHERE "estado" IN ('PENDIENTE', 'AUTORIZADA');

CREATE INDEX "idx_reembolso_paciente"
    ON "autorizaciones_reembolso" ("paciente_id", "creado_en" DESC);

CREATE INDEX "idx_reembolso_pendientes"
    ON "autorizaciones_reembolso" ("creado_en")
    WHERE "estado" = 'PENDIENTE';

COMMENT ON TABLE "autorizaciones_reembolso" IS
  'RN-10: el odontologo autoriza, recepcion o superadmin ejecuta. chk_segregacion_autoriza_ejecuta impone la separacion en el motor. El dinero se mueve en transacciones_financieras; aqui vive la decision y el enlace al asiento.';
