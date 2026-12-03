-- Motor de correos transaccionales (2026-10-11).
--
-- 1. Tipo nuevo: el aviso al odontologo titular cuando un paciente pide mover
--    su cita. Los demas tipos que usa el motor ya existian.
ALTER TYPE "tipo_notificacion" ADD VALUE IF NOT EXISTS 'REPROGRAMACION_SOLICITADA' AFTER 'RESERVA_REGISTRADA';

-- 2. `notificaciones` es una COLA DE ENVIO, no un registro contable: cada fila es
--    un correo pendiente o ya enviado. Un aviso cuya cita o destinatario ya no
--    existen no se puede componer, asi que se va con ellos (CASCADE) en vez de
--    impedir su borrado (RESTRICT). En produccion ni citas ni usuarios se borran;
--    lo que cambia es que esta tabla deja de bloquear las limpiezas.
ALTER TABLE "notificaciones" DROP CONSTRAINT "notificaciones_destinatario_id_fkey";
ALTER TABLE "notificaciones" ADD CONSTRAINT "notificaciones_destinatario_id_fkey"
    FOREIGN KEY ("destinatario_id") REFERENCES "usuarios"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "notificaciones" DROP CONSTRAINT "notificaciones_cita_id_fkey";
ALTER TABLE "notificaciones" ADD CONSTRAINT "notificaciones_cita_id_fkey"
    FOREIGN KEY ("cita_id") REFERENCES "citas"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
