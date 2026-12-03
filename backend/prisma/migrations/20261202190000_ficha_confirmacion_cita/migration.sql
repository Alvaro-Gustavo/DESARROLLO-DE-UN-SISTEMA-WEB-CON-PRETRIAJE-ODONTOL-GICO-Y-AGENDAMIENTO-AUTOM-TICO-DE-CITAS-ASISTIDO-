ALTER TABLE citas
  ADD COLUMN precio_confirmado NUMERIC(10,2),
  ADD COLUMN adelanto_confirmado NUMERIC(10,2),
  ADD COLUMN pago_confirmado_en TIMESTAMPTZ(6),
  ADD CONSTRAINT chk_importes_confirmacion CHECK (
    (precio_confirmado IS NULL AND adelanto_confirmado IS NULL AND pago_confirmado_en IS NULL)
    OR (precio_confirmado IS NOT NULL AND adelanto_confirmado IS NOT NULL AND pago_confirmado_en IS NOT NULL
      AND precio_confirmado >= 0 AND adelanto_confirmado >= 0 AND adelanto_confirmado <= precio_confirmado)
  );
