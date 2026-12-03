-- Recordatorio automatico de la cita del dia siguiente (2026-10-12).
--
-- UN SOLO RECORDATORIO POR CITA, garantizado por la base y no por el codigo.
-- El cron que los encola corre en proceso y sin coordinacion, como el barrido de
-- reservas: si hubiera dos instancias del backend, o si el proceso se reiniciara
-- y la pasada se repitiera el mismo dia, el `INSERT ... ON CONFLICT DO NOTHING`
-- que hace contra este indice deja la segunda pasada sin efecto. Comprobar antes
-- con un SELECT no bastaria: dos pasadas concurrentes verian las dos que no hay
-- recordatorio y escribirian dos.
--
-- PARCIAL porque la unicidad solo vale para este tipo: una cita puede tener a la
-- vez su aviso de reserva, el de pago confirmado y el de reprogramacion. Prisma
-- no modela indices parciales; vive solo aqui, como los demas (ver la cabecera
-- de schema.prisma).
CREATE UNIQUE INDEX "uq_notificaciones_recordatorio_por_cita"
    ON "notificaciones" ("cita_id")
    WHERE "tipo" = 'RECORDATORIO_CITA';
