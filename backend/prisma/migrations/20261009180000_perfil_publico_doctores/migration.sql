-- Perfil publico del odontologo: lo que se ve en el directorio «Nuestro equipo».
--
-- LAS TRES SON NULLABLE: un doctor existe antes de redactar su perfil, y el
-- directorio lo pinta con su especialidad hasta entonces.
--
-- `nombre_publico` existe porque el sistema no guardaba ningun nombre de los
-- odontologos —`usuarios` solo tiene el email— y un directorio sin nombres no
-- sirve. Es el nombre CON EL QUE SE PRESENTA, editable por el propio doctor;
-- no es un dato de identidad verificado.
ALTER TABLE "doctores"
  ADD COLUMN "nombre_publico" VARCHAR(120),
  ADD COLUMN "descripcion_corta" VARCHAR(280),
  ADD COLUMN "foto_url" VARCHAR(300);

-- Ningun texto en blanco: un perfil «vacio» es NULL, no una cadena de espacios
-- que pintaria una tarjeta sin contenido.
ALTER TABLE "doctores"
  ADD CONSTRAINT "chk_doctor_nombre_publico_no_vacio"
  CHECK ("nombre_publico" IS NULL OR btrim("nombre_publico") <> '');
ALTER TABLE "doctores"
  ADD CONSTRAINT "chk_doctor_descripcion_no_vacia"
  CHECK ("descripcion_corta" IS NULL OR btrim("descripcion_corta") <> '');

-- La foto es una RUTA de este backend, de SU carpeta. Mismo criterio que
-- `chk_tratamiento_imagen_es_local`: la pagina que la muestra es PUBLICA, y una
-- URL externa seria un pixel de seguimiento sobre cada visitante.
ALTER TABLE "doctores"
  ADD CONSTRAINT "chk_doctor_foto_es_local"
  CHECK ("foto_url" IS NULL OR "foto_url" LIKE '/uploads/doctores/%');
