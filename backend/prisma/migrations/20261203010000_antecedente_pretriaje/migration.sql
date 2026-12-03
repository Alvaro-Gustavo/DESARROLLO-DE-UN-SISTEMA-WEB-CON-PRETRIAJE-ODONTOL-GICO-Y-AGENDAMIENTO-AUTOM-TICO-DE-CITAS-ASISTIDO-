ALTER TABLE triaje_sesiones ADD COLUMN descripcion_cifrada BYTEA;

-- Un solo aviso clínico por cita y odontólogo, incluso al confirmar el pago
-- después de reservar o al reintentar el envío concurrentemente.
CREATE UNIQUE INDEX uq_aviso_pretriaje_por_cita_doctor
ON avisos_en_app (usuario_id, cita_id)
WHERE tipo = 'PRETRIAJE_ADJUNTO';
