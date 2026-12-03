-- Configuracion global de la clinica, editable desde el panel de recepcion.
--
-- Sustituye a la variable NEXT_PUBLIC_QR_PAGO del frontend: aquella quedaba
-- incrustada en el build, asi que cambiar de cuenta bancaria exigia recompilar.
CREATE TABLE "configuracion_sistema" (
    "clave" VARCHAR(60) NOT NULL,
    "valor" VARCHAR(300) NOT NULL,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "configuracion_sistema_pkey" PRIMARY KEY ("clave")
);

-- Claves cerradas: una clave mal escrita en el codigo falla al escribir, no
-- crea un ajuste fantasma que nadie lee.
ALTER TABLE "configuracion_sistema"
  ADD CONSTRAINT "chk_configuracion_clave_conocida"
  CHECK ("clave" IN ('QR_DE_COBRO'));

-- El QR de cobro es una imagen de ESTE backend, de su carpeta. Una URL externa
-- en la pantalla de pago haria que el paciente pagara a lo que sirva otro.
ALTER TABLE "configuracion_sistema"
  ADD CONSTRAINT "chk_configuracion_qr_es_local"
  CHECK ("clave" <> 'QR_DE_COBRO' OR "valor" LIKE '/uploads/sistema/%');
