ALTER TABLE pacientes ALTER COLUMN responsable_usuario_id DROP NOT NULL;
ALTER TABLE pacientes ADD COLUMN registro_presencial BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pacientes ADD CONSTRAINT chk_responsable_o_presencial CHECK (responsable_usuario_id IS NOT NULL OR (registro_presencial AND usuario_id IS NULL));
ALTER TABLE citas ADD COLUMN nota_recepcion VARCHAR(500), ADD COLUMN medio_pago VARCHAR(10),
  ADD COLUMN porcentaje_pago SMALLINT NOT NULL DEFAULT 30, ADD COLUMN pago_revisado_en TIMESTAMPTZ(6), ADD COLUMN observacion_pago VARCHAR(500);
ALTER TABLE citas ADD CONSTRAINT chk_porcentaje_pago CHECK (porcentaje_pago IN (30,100)),
  ADD CONSTRAINT chk_medio_pago CHECK (medio_pago IS NULL OR medio_pago IN ('EFECTIVO','QR'));
