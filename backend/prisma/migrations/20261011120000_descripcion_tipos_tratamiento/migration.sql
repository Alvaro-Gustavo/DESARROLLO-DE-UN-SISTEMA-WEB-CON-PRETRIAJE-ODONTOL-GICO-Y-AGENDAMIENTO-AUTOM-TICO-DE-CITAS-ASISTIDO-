-- Descripcion del tratamiento: lo que el paciente lee en el modal «Ver
-- detalles» del paso 2 de la reserva. La redacta el odontologo en su catalogo.
--
-- NULLABLE: un tratamiento ya ofertado sigue siendolo sin descripcion, y el
-- modal lo dice en vez de inventar un texto.
ALTER TABLE "tipos_tratamiento" ADD COLUMN "descripcion" VARCHAR(1000);

-- Una descripcion «vacia» es NULL, no una cadena de espacios que pintaria un
-- modal sin contenido.
ALTER TABLE "tipos_tratamiento"
  ADD CONSTRAINT "chk_tratamiento_descripcion_no_vacia"
  CHECK ("descripcion" IS NULL OR btrim("descripcion") <> '');
