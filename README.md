# Duo Dent

Plataforma web para gestionar las citas y la atención odontológica de la clínica Duo Dent, en La Paz. La API usa NestJS y Prisma, el portal usa Next.js y los datos se almacenan en PostgreSQL.

| Rol | Funciones |
| --- | --- |
| Paciente | Reserva una cita, completa el pretriaje odontológico, consulta el estado de la reserva y solicita una reprogramación. |
| Recepción | Registra pacientes, agenda citas presenciales, verifica el adelanto pagado por QR y gestiona las solicitudes de reprogramación. |
| Odontólogo | Consulta su agenda y los antecedentes del pretriaje, registra la atención y actualiza la ficha clínica y el odontograma. |

## Requisitos

- Node.js 24 con npm.
- PostgreSQL 17 con `psql` y las extensiones `pgcrypto`, `citext` y `btree_gist` disponibles. Las migraciones crean las extensiones.
- Git para clonar el repositorio. Después de clonar, abre la carpeta que contiene `backend` y `frontend`.

Los ejemplos usan Windows PowerShell. En Linux o macOS usa `npm`, `cd` y `cp` en lugar de `npm.cmd`, `Set-Location` y `Copy-Item`. Las llamadas a npm y Node usan el mismo nombre de script en ambos entornos.

## 1. Preparar la base de demostración

Desde una terminal, con PostgreSQL iniciado, entra como administrador. Si tu instancia local usa `5433`, cambia el puerto y repite ese valor en `DATABASE_URL`.

```powershell
psql -h 127.0.0.1 -p 5432 -U postgres -d postgres
```

Dentro de `psql`, crea un rol local y una base vacía. `\password` pide una clave interactiva para el rol. Si el rol ya existe, conserva sus credenciales y crea solo la base que falte.

```sql
CREATE ROLE duodent_app LOGIN;
\password duodent_app
CREATE DATABASE duodent_demo OWNER duodent_app;
\q
```

## 2. Configurar y levantar el backend

Desde la raíz del proyecto:

```powershell
Set-Location backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Edita `backend/.env` y completa los valores siguientes. Si la contraseña de PostgreSQL incluye caracteres reservados en una URL, codifícalos en `DATABASE_URL`.

| Variable | Valor para la demostración |
| --- | --- |
| `NODE_ENV` | `development` |
| `PORT` | `3000` |
| `DATABASE_URL` | `postgresql://duodent_app:TU_CLAVE@127.0.0.1:5432/duodent_demo` |
| `JWT_SECRET` | Un valor generado con el comando de Node. |
| `CIFRADO_CLAVE_MAESTRA` | Otro valor generado con el mismo comando, de 64 caracteres hexadecimales. Conserva esta clave para poder leer los datos cifrados de esa base. |
| `URL_PUBLICA_FRONTEND` | `http://localhost:3001` |

Desde `backend`, instala las dependencias, genera el cliente de Prisma y aplica las migraciones. Compila una vez para que el script de demostración pueda reutilizar la configuración de contraseñas del backend.

```powershell
npm.cmd ci
npm.cmd run prisma:generate
npm.cmd run prisma:migrate:deploy
npm.cmd run build
node scripts/crear-cuentas-demo.mjs
npm.cmd run start:dev
```

El servidor de desarrollo escucha en el puerto `3000`. La documentación Swagger está disponible en [http://localhost:3000/api/docs](http://localhost:3000/api/docs).

## 3. Levantar el frontend

Abre una segunda terminal en la raíz. `frontend/.env.local` debe tener `BACKEND_URL=http://localhost:3000` para que el portal reenvíe solicitudes a la API local. Si cambias el puerto de la API, actualiza ese valor.

```powershell
Set-Location frontend
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm.cmd ci
npm.cmd run dev -- --port 3001
```

Abre [http://localhost:3001/login](http://localhost:3001/login). Usa el mismo host, `localhost`, para abrir las páginas del portal durante la prueba.

## 4. Accesos y recorrido de prueba

`crear-cuentas-demo.mjs` crea tres cuentas ficticias en una base local llamada `duodent_demo`. Genera una contraseña distinta por cuenta y la muestra en la terminal al crearla. Guarda esas contraseñas para iniciar sesión. Si ejecutas el script de nuevo, conserva las cuentas y sus contraseñas. El script se limita al entorno de desarrollo.

| Rol | Correo de prueba | Vista después de iniciar sesión |
| --- | --- | --- |
| Paciente | `paciente@duodent.test` | [Portal del paciente](http://localhost:3001/portal-paciente) |
| Recepción | `recepcion@duodent.test` | [Agenda de recepción](http://localhost:3001/recepcion/agenda) |
| Odontólogo | `odontologo@duodent.test` | [Agenda del odontólogo](http://localhost:3001/odontologo/agenda) |

El script también crea un odontólogo con horario de lunes a viernes y una consulta de 30 minutos para probar la agenda. Usa ventanas o perfiles de navegador separados si necesitas mantener abiertas las tres sesiones al mismo tiempo.

1. **Paciente.** Reserva un horario futuro disponible en la consulta de demostración y completa el pretriaje si quieres probar ese flujo.
2. **Recepción.** Localiza la reserva, revisa su estado y verifica el adelanto con datos ficticios. Para visualizar un QR en el portal, carga una imagen de prueba desde recepción. Para probar un cambio de fecha, envía primero la solicitud desde el portal del paciente.
3. **Odontólogo.** Abre la cita en la agenda, revisa el antecedente de pretriaje cuando esté disponible y registra la atención en la ficha clínica.

Para probar el alta real por correo, configura `SMTP_HOST`, `SMTP_PORT`, `SMTP_USUARIO`, `SMTP_CONTRASENA` y `CORREO_REMITENTE`. Los accesos de demostración están creados antes del inicio de sesión y se pueden usar sin SMTP. Las integraciones de Gemini, Google y Facebook se configuran por separado en `backend/.env`.

Las pruebas unitarias se ejecutan con `npm.cmd test` desde cada módulo. El backend también tiene `npm.cmd run test:e2e`. Para esa suite usa una base separada llamada `duodent_test`, aplica las migraciones a esa base y configura `backend/.env.test` con sus propios valores.

## 5. Desplegar en una máquina con dominio y HTTPS

Estos pasos suponen que PostgreSQL, la API y el frontend están en una misma máquina. Copia o clona el repositorio e instala Node.js y PostgreSQL. Crea una base propia para el despliegue y configura `backend/.env` con `NODE_ENV=production`, `DATABASE_URL`, claves persistentes, `PORT=3000` y `URL_PUBLICA_FRONTEND=https://dent.example.com`. Cambia `dent.example.com` por el dominio real. Conserva la clave de cifrado que corresponde a la base si estás migrando datos existentes. Si habilitas Google o Facebook, configura sus URLs de retorno con el dominio HTTPS.

**Backend.** En la carpeta `backend`, aplica las migraciones al entorno de despliegue y ejecuta el servidor compilado.

```powershell
npm.cmd ci --include=dev
npm.cmd run prisma:generate
npm.cmd run prisma:migrate:deploy
npm.cmd run build
npm.cmd run start:prod
```

**Frontend.** En la carpeta `frontend`, crea `.env.local` con `BACKEND_URL=http://127.0.0.1:3000` antes de compilar. La dirección del backend queda incorporada a los rewrites en el build. Si cambia, recompila el frontend.

```powershell
npm.cmd ci --include=dev
npm.cmd run build
npm.cmd run start -- --hostname 127.0.0.1 --port 3001
```

**Acceso web.** Apunta el DNS del dominio a la máquina y configura el proxy inverso con HTTPS. En este proyecto las cookies de autenticación usan el atributo `Secure` en producción. Configura el firewall para que el público pueda acceder solo al proxy y deja PostgreSQL y la API en acceso interno. Guarda este bloque en un archivo Caddyfile en la máquina donde instalaste Caddy:

```caddyfile
dent.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

Comprueba la configuración con `caddy validate --config Caddyfile` e inicia el proxy con `caddy run --config Caddyfile`. Para mantener el servicio disponible después de cerrar la terminal, configura el proxy y los dos procesos de Node bajo el supervisor de tu sistema, con arranque automático y reinicio ante fallos. Usa las carpetas `backend` y `frontend` como sus directorios de trabajo. Después de desplegar, verifica `https://dent.example.com/login` y prueba el inicio de sesión con cuentas autorizadas para esa base. Si migras una instalación, respalda PostgreSQL y `backend/uploads`, donde el sistema guarda recursos cargados desde el portal.

## Por qué usar `npm.cmd` en PowerShell

En Windows, Node instala `npm.ps1` y `npm.cmd`. Al escribir `npm`, PowerShell puede elegir `npm.ps1`. Si la política de esa terminal bloquea scripts PowerShell, `npm.cmd` llama explícitamente al lanzador de Windows del mismo npm. Puedes comprobar qué elige tu terminal con `Get-Command npm` y ver tu política con `Get-ExecutionPolicy -List`. `run start:dev` ejecuta `nest start --watch`, que recompila y reinicia el backend cuando guardas cambios. [Precedencia de comandos en PowerShell](https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_command_precedence)
