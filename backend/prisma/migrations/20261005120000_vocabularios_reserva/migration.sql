-- ---------------------------------------------------------------------------
-- VOCABULARIOS PREVIOS A LA AGENDA DE RESERVAS
--
-- Esta migracion contiene UNICAMENTE cambios sobre tipos enumerados. Esta
-- separada de 20261005120100_agenda_reservas a proposito, y el motivo es una
-- restriccion del motor que no se puede sortear:
--
--   PostgreSQL 12+ admite `ALTER TYPE ... ADD VALUE` dentro de una transaccion,
--   pero el valor nuevo NO se puede USAR hasta que esa transaccion confirme
--   (error 55P04, unsafe_use_of_new_value_of_enum_type).
--
-- La migracion siguiente necesita el literal 'EXPIRADA' en el predicado del
-- EXCLUDE de `citas`, que es un uso. Si ambas cosas viajaran en el mismo
-- archivo, Prisma las enviaria en una sola transaccion y el despliegue fallaria
-- en produccion aunque funcionara en una base recreada desde cero.
--
-- Regla general que deja esta separacion: anadir un valor de enum y usarlo son
-- dos migraciones, siempre.
-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- 1. ESTADOS NUEVOS DE LA CITA (RN-05)
--
-- El ciclo del paciente que reserva por su cuenta introduce dos estados que la
-- agenda gestionada solo por recepcion no necesitaba:
--
--   RESERVADA  El paciente tomo el hueco y el adelanto del 30% esta pendiente
--              de verificacion por recepcion. OCUPA la franja: si no la
--              ocupara, la retencion no retendria nada y dos pacientes podrian
--              reservar el mismo horario mientras ambos pagan.
--
--   EXPIRADA   La retencion vencio sin confirmacion de pago. LIBERA la franja.
--              Es un estado terminal distinto de CANCELADA porque mide algo
--              distinto: CANCELADA es una decision, EXPIRADA es un abandono.
--              Mezclarlos impediria calcular cuantas reservas se pierden por
--              falta de pago, que es justamente lo que el adelanto pretende
--              corregir.
--
-- Se insertan en su posicion logica y no al final del enum: el orden de un
-- enum de PostgreSQL es el orden de comparacion, y es lo que determina el
-- resultado de un `ORDER BY estado`.
-- ---------------------------------------------------------------------------
ALTER TYPE "estado_cita" ADD VALUE IF NOT EXISTS 'RESERVADA' BEFORE 'AGENDADA';
ALTER TYPE "estado_cita" ADD VALUE IF NOT EXISTS 'EXPIRADA'  AFTER  'NO_ASISTIO';


-- ---------------------------------------------------------------------------
-- 2. UNIFICACION DEL VOCABULARIO DE ESPECIALIDADES (RN-25)
--
-- `especialidad_sugerida` nacio como salida del clasificador de triaje, y el
-- esquema documentaba que no se emparejaba con `doctores.especialidad` —un
-- VARCHAR(100) libre— porque unificar ambos vocabularios era una decision de
-- negocio pendiente. RN-25 la resuelve: la especialidad del odontologo pasa a
-- catalogo cerrado para que el paciente pueda filtrar por ella.
--
-- Se RENOMBRA el tipo existente en lugar de crear uno nuevo. Dos enums gemelos
-- —uno para lo que el triaje sugiere y otro para lo que el doctor ejerce—
-- divergirian en la primera especialidad que se anadiera a uno y no al otro, y
-- entonces la sugerencia del triaje apuntaria a una especialidad que ningun
-- profesional declara. Un unico tipo hace esa divergencia imposible.
--
-- El nombre `especialidad_sugerida` describia un rol, no un dominio. Como
-- ahora sirve a ambos lados de la relacion, pasa a nombrar la cosa.
--
-- La conversion de la COLUMNA `doctores.especialidad` vive en la migracion
-- siguiente: renombrar un tipo es seguro en la misma transaccion, pero poblar
-- una columna con sus valores se beneficia de hacerse junto al resto del
-- cambio estructural.
-- ---------------------------------------------------------------------------
ALTER TYPE "especialidad_sugerida" RENAME TO "especialidad_odontologica";

COMMENT ON TYPE "especialidad_odontologica" IS
  'Catalogo cerrado de especialidades. Vocabulario UNICO compartido por la especialidad que ejerce el odontologo (doctores.especialidad) y la que sugiere el triaje (triaje_sesiones.especialidad_sugerida). RN-25: un solo tipo impide que ambos lados divergan.';
