ALTER TABLE "usuarios" ADD COLUMN "identidad_facebook" TEXT;
CREATE UNIQUE INDEX "usuarios_identidad_facebook_key" ON "usuarios"("identidad_facebook");
ALTER TYPE "metodo_autenticacion" ADD VALUE 'FACEBOOK';
