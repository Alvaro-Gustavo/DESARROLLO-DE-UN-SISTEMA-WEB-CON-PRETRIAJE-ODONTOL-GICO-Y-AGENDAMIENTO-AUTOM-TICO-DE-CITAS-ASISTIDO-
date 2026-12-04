# DuoDent

**DESARROLLO DE UN SISTEMA WEB CON PRETRIAJE ODONTOLÓGICO Y AGENDAMIENTO AUTOMÁTICO DE CITAS ASISTIDO PARA LA CLÍNICA DENTAL “DUODENT”**

**Alvaro Gustavo Torrez** · Ingeniería de Sistemas · Universidad Salesiana de Bolivia

Sistema web para gestionar citas, realizar el pretriaje odontológico virtual y registrar la atención en la clínica dental Duo Dent. La API usa NestJS y Prisma, el portal usa Next.js y los datos se almacenan en PostgreSQL.

| Rol | Funciones |
| --- | --- |
| Paciente | Reserva citas, completa el pretriaje odontológico, consulta el estado de sus reservas y solicita reprogramaciones. |
| Recepción | Registra pacientes, agenda citas presenciales, verifica el adelanto pagado por QR y gestiona las solicitudes de reprogramación. |
| Odontólogo | Consulta su agenda y los antecedentes del pretriaje, registra la atención y actualiza la ficha clínica y el odontograma. |

## Requisitos

- Node.js 24 con npm.
- PostgreSQL 17 con `psql` y las extensiones `pgcrypto`, `citext` y `btree_gist` disponibles. Las migraciones crean las extensiones.
- Git para clonar el repositorio.

Abre la carpeta raíz, que contiene `backend` y `frontend`. Los ejemplos usan PowerShell en Windows.

## 1. Preparar la base de demostración

Desde una terminal, con PostgreSQL iniciado, entra como administrador. Si tu instancia local usa `5433`, cambia el puerto y repite ese valor en `DATABASE_URL`.

```powershell
psql -h 127.0.0.1 -p 5432 -U postgres -d postgres
```

Dentro de `psql`, crea un rol local y una base vacía. `\password` pide escribir dos veces la misma contraseña y oculta los caracteres mientras escribes. Si el rol ya existe, conserva sus credenciales y crea solo la base que falte.

```sql
CREATE ROLE duodent_app LOGIN;
\password duodent_app
CREATE DATABASE duodent_demo OWNER duodent_app;
\q
```

## 2. Configurar y levantar el backend

Desde la raíz del proyecto, copia la configuración de ejemplo y genera dos claves diferentes.

```powershell
Set-Location backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Edita `backend/.env`. Usa la contraseña de PostgreSQL en `TU_CLAVE` y asigna una clave generada a cada variable de seguridad según la tabla. Si la contraseña de PostgreSQL incluye caracteres reservados en una URL, codifícalos en `DATABASE_URL`.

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

El script también crea un odontólogo con horario de lunes a viernes y una consulta de 30 minutos para probar la agenda. Usa perfiles de navegador separados si necesitas mantener abiertas las tres sesiones al mismo tiempo.

### Escenario de demostración

Usa la cuenta de paciente, la consulta de demostración y un horario futuro disponible. Anota la fecha, la hora y el odontólogo de la reserva.

1. **Paciente.** Selecciona la consulta de demostración, elige un horario disponible y envía la reserva.
2. **Recepción.** Abre la agenda y encuentra la cita por la fecha y el odontólogo seleccionados.
3. **Odontólogo.** Abre tu agenda y comprueba que la cita figura en el horario reservado.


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

**Acceso web.** Apunta el DNS del dominio a la máquina y configura el proxy inverso con HTTPS. En este proyecto las cookies de autenticación usan el atributo `Secure` en producción. Configura el firewall para que el público pueda acceder solo al proxy y deja PostgreSQL y la API en acceso interno. Instala Caddy en la máquina y guarda el siguiente bloque en su archivo `Caddyfile`.

```caddyfile
dent.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

## Capturas del prototipo

La cita de demostración del viernes 4 de diciembre de 2026 a las 10:30 aparece en «Mis citas» y en los avisos de recepción y odontología.

### Paciente

**Reserva y adelanto del 30 %**

![Pantalla de reserva con el adelanto del 30 % pendiente de confirmación](docs/capturas/01-paciente.png)

**Mis citas pendientes de pago**

![Listado de citas pendientes de pago en el portal del paciente](docs/capturas/02-paciente.png)

### Recepción

**Avisos de nuevas reservas**

![Panel de recepción con avisos de reservas pendientes de pago](docs/capturas/03-recepcion.png)

**Agendamiento presencial**

![Formulario de recepción para seleccionar paciente, consulta y horario](docs/capturas/04-recepcion.png)

### Odontólogo

**Aviso de pretriaje de urgencia alta**

![Panel del odontólogo con un aviso de pretriaje de urgencia alta y acceso al antecedente en la agenda](docs/capturas/05-odontologo.png)
