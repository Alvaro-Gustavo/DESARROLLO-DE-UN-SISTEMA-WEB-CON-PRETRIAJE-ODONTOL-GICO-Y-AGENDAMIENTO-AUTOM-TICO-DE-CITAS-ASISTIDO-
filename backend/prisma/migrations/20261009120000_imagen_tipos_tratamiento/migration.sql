-- Portada del catalogo de tratamientos.
--
-- NULLABLE Y SIN DEFAULT: los tratamientos existentes no tienen foto y eso no
-- es un dato ausente sino el estado real. La tarjeta se pinta sin portada.
ALTER TABLE "tipos_tratamiento" ADD COLUMN "imagen_url" VARCHAR(300);

-- La portada es una RUTA de este backend, y ademas de SU carpeta.
--
-- Mas estricto que `chk_servicio_imagen_es_local` del portal, que acepta todo
-- '/uploads/': aqui se exige '/uploads/tratamientos/'. Asi una fila del catalogo
-- no puede apuntar a una imagen del portal, y el borrado de una portada
-- reemplazada —que se hace a partir del valor de esta columna— no puede
-- alcanzar un archivo que no es suyo. El adaptador lo comprueba tambien; esto
-- lo sostiene aunque una escritura llegue por otra via.
ALTER TABLE "tipos_tratamiento"
  ADD CONSTRAINT "chk_tratamiento_imagen_es_local"
  CHECK ("imagen_url" IS NULL OR "imagen_url" LIKE '/uploads/tratamientos/%');
