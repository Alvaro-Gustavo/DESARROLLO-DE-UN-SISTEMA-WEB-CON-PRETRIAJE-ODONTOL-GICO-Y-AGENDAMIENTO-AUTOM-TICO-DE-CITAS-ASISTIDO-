-- ---------------------------------------------------------------------------
-- UNIFORMIDAD DE LAS CLAVES FORANEAS NUEVAS: ON UPDATE CASCADE
--
-- CORRECCION de 20261005120100_agenda_reservas. Aquella migracion declaro sus
-- 18 claves foraneas con `ON DELETE RESTRICT` y SIN clausula `ON UPDATE`, de
-- modo que PostgreSQL aplico su valor por defecto, NO ACTION. Las 23 claves
-- anteriores del esquema usan `ON DELETE RESTRICT ON UPDATE CASCADE`, que es
-- tambien el valor por defecto de Prisma cuando una relacion no declara
-- `onUpdate`.
--
-- POR QUE NO SE EDITA LA MIGRACION ANTERIOR: ya esta aplicada, y Prisma guarda
-- su suma de verificacion en `_prisma_migrations`. Modificar el archivo la
-- invalidaria y todo despliegue posterior fallaria con "migration modified
-- after being applied". Una migracion aplicada no se reescribe: se corrige con
-- otra.
--
-- POR QUE IMPORTA, SIENDO LOS IDENTIFICADORES INMUTABLES: ninguna de estas
-- claves apunta a una columna que vaya a cambiar —todas son UUID generados por
-- `gen_random_uuid()`—, asi que la diferencia no tiene efecto en tiempo de
-- ejecucion. El problema es de mantenimiento: con la discrepancia, el esquema
-- de Prisma y la base nunca coinciden, `prisma migrate diff` informa de
-- divergencia de forma permanente, y cada `prisma migrate dev` futuro propone
-- rehacer estas 18 claves. Una divergencia que siempre esta presente es una
-- divergencia que deja de leerse, y la proxima —la que si importe— pasa
-- inadvertida entre el ruido.
-- ---------------------------------------------------------------------------

-- pacientes (RN-19)
ALTER TABLE "pacientes" DROP CONSTRAINT "pacientes_responsable_usuario_id_fkey";
ALTER TABLE "pacientes" ADD CONSTRAINT "pacientes_responsable_usuario_id_fkey"
    FOREIGN KEY ("responsable_usuario_id") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- citas: cadena de reprogramacion (RN-13)
ALTER TABLE "citas" DROP CONSTRAINT "citas_cita_origen_id_fkey";
ALTER TABLE "citas" ADD CONSTRAINT "citas_cita_origen_id_fkey"
    FOREIGN KEY ("cita_origen_id") REFERENCES "citas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- horarios_laborales (RN-02)
ALTER TABLE "horarios_laborales" DROP CONSTRAINT "horarios_laborales_doctor_id_fkey";
ALTER TABLE "horarios_laborales" ADD CONSTRAINT "horarios_laborales_doctor_id_fkey"
    FOREIGN KEY ("doctor_id") REFERENCES "doctores"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- excepciones_horario (RN-02)
ALTER TABLE "excepciones_horario" DROP CONSTRAINT "excepciones_horario_doctor_id_fkey";
ALTER TABLE "excepciones_horario" ADD CONSTRAINT "excepciones_horario_doctor_id_fkey"
    FOREIGN KEY ("doctor_id") REFERENCES "doctores"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "excepciones_horario" DROP CONSTRAINT "excepciones_horario_registrado_por_fkey";
ALTER TABLE "excepciones_horario" ADD CONSTRAINT "excepciones_horario_registrado_por_fkey"
    FOREIGN KEY ("registrado_por") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- solicitudes_reprogramacion (RN-12)
ALTER TABLE "solicitudes_reprogramacion" DROP CONSTRAINT "solicitudes_reprogramacion_cita_id_fkey";
ALTER TABLE "solicitudes_reprogramacion" ADD CONSTRAINT "solicitudes_reprogramacion_cita_id_fkey"
    FOREIGN KEY ("cita_id") REFERENCES "citas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "solicitudes_reprogramacion" DROP CONSTRAINT "solicitudes_reprogramacion_solicitado_por_fkey";
ALTER TABLE "solicitudes_reprogramacion" ADD CONSTRAINT "solicitudes_reprogramacion_solicitado_por_fkey"
    FOREIGN KEY ("solicitado_por") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "solicitudes_reprogramacion" DROP CONSTRAINT "solicitudes_reprogramacion_resuelto_por_fkey";
ALTER TABLE "solicitudes_reprogramacion" ADD CONSTRAINT "solicitudes_reprogramacion_resuelto_por_fkey"
    FOREIGN KEY ("resuelto_por") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "solicitudes_reprogramacion" DROP CONSTRAINT "solicitudes_reprogramacion_cita_nueva_id_fkey";
ALTER TABLE "solicitudes_reprogramacion" ADD CONSTRAINT "solicitudes_reprogramacion_cita_nueva_id_fkey"
    FOREIGN KEY ("cita_nueva_id") REFERENCES "citas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- notificaciones (RN-16, RN-21)
ALTER TABLE "notificaciones" DROP CONSTRAINT "notificaciones_destinatario_id_fkey";
ALTER TABLE "notificaciones" ADD CONSTRAINT "notificaciones_destinatario_id_fkey"
    FOREIGN KEY ("destinatario_id") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "notificaciones" DROP CONSTRAINT "notificaciones_cita_id_fkey";
ALTER TABLE "notificaciones" ADD CONSTRAINT "notificaciones_cita_id_fkey"
    FOREIGN KEY ("cita_id") REFERENCES "citas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- claves_idempotencia (RN-07)
ALTER TABLE "claves_idempotencia" DROP CONSTRAINT "claves_idempotencia_usuario_id_fkey";
ALTER TABLE "claves_idempotencia" ADD CONSTRAINT "claves_idempotencia_usuario_id_fkey"
    FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- autorizaciones_reembolso (RN-10)
ALTER TABLE "autorizaciones_reembolso" DROP CONSTRAINT "autorizaciones_reembolso_cita_id_fkey";
ALTER TABLE "autorizaciones_reembolso" ADD CONSTRAINT "autorizaciones_reembolso_cita_id_fkey"
    FOREIGN KEY ("cita_id") REFERENCES "citas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "autorizaciones_reembolso" DROP CONSTRAINT "autorizaciones_reembolso_paciente_id_fkey";
ALTER TABLE "autorizaciones_reembolso" ADD CONSTRAINT "autorizaciones_reembolso_paciente_id_fkey"
    FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "autorizaciones_reembolso" DROP CONSTRAINT "autorizaciones_reembolso_solicitado_por_fkey";
ALTER TABLE "autorizaciones_reembolso" ADD CONSTRAINT "autorizaciones_reembolso_solicitado_por_fkey"
    FOREIGN KEY ("solicitado_por") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "autorizaciones_reembolso" DROP CONSTRAINT "autorizaciones_reembolso_autorizado_por_fkey";
ALTER TABLE "autorizaciones_reembolso" ADD CONSTRAINT "autorizaciones_reembolso_autorizado_por_fkey"
    FOREIGN KEY ("autorizado_por") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "autorizaciones_reembolso" DROP CONSTRAINT "autorizaciones_reembolso_ejecutado_por_fkey";
ALTER TABLE "autorizaciones_reembolso" ADD CONSTRAINT "autorizaciones_reembolso_ejecutado_por_fkey"
    FOREIGN KEY ("ejecutado_por") REFERENCES "usuarios"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "autorizaciones_reembolso" DROP CONSTRAINT "autorizaciones_reembolso_transaccion_id_fkey";
ALTER TABLE "autorizaciones_reembolso" ADD CONSTRAINT "autorizaciones_reembolso_transaccion_id_fkey"
    FOREIGN KEY ("transaccion_id") REFERENCES "transacciones_financieras"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
