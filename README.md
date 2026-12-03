# Duo Dent

Plataforma web de gestión de citas para la clínica dental Duo Dent, en La Paz. El sistema reúne la agenda, el pretriaje odontológico virtual y el registro clínico.

| Rol | Funciones |
| --- | --- |
| Paciente | Crea su cuenta, reserva citas, completa el pretriaje, consulta el estado de sus reservas y solicita cambios. |
| Recepción | Registra pacientes, agenda citas presenciales, verifica el adelanto por QR y gestiona las solicitudes de reprogramación. |
| Odontólogo | Consulta su agenda y los antecedentes del pretriaje, registra la atención y actualiza la ficha clínica y el odontograma. |

## Requisitos

- Node.js 24 con npm.
- PostgreSQL 17 con una base de datos vacía para desarrollo.

## Backend

Desde la raíz del proyecto, ejecuta en PowerShell los dos primeros comandos para crear el archivo de entorno:

```powershell
Set-Location backend
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Configura `DATABASE_URL` con los datos de tu base local. Ejecuta dos veces el comando de Node para generar valores distintos para `JWT_SECRET` y `CIFRADO_CLAVE_MAESTRA`. Luego ejecuta:

```powershell
npm ci
npm run prisma:generate
npm run prisma:migrate:deploy
npm run start:dev
```

La API escucha en el puerto `3000`. Completa la configuración SMTP de `.env` si vas a probar el registro por correo.

## Frontend

Abre otra terminal en la raíz del proyecto:

```powershell
Set-Location frontend
Copy-Item .env.example .env.local
npm ci
npm run dev -- --port 3001
```

Abre [http://localhost:3001](http://localhost:3001). Si cambias el puerto de la API, actualiza `BACKEND_URL` en `.env.local`.
