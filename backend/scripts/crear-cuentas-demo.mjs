import { randomBytes } from 'node:crypto';
import 'dotenv/config';

const cuentas = [
  { email: 'paciente@duodent.test', rol: 'PACIENTE' },
  { email: 'recepcion@duodent.test', rol: 'RECEPCIONISTA' },
  { email: 'odontologo@duodent.test', rol: 'ODONTOLOGO' },
];

async function crearCuentasDemo() {
  const url = URL.parse(process.env.DATABASE_URL ?? '');
  if (
    process.env.NODE_ENV !== 'development' ||
    !url ||
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/duodent_demo' ||
    url.search !== ''
  ) {
    console.error('Configura NODE_ENV=development y DATABASE_URL para duodent_demo en PostgreSQL local.');
    process.exitCode = 1;
    return;
  }

  const { PrismaClient } = await import('@prisma/client');
  const { hash } = await import('argon2');
  const { PARAMETROS_ARGON2ID } = await import(
    '../dist/modules/auth/infrastructure/services/argon2-password-hasher.adapter.js'
  );
  const prisma = new PrismaClient();

  try {
    const existentes = await prisma.usuario.findMany({
      where: { email: { in: cuentas.map(({ email }) => email) } },
      select: { email: true, rol: true },
    });
    if (existentes.length > 0) {
      if (cuentas.every(({ email, rol }) => existentes.some((u) => u.email === email && u.rol === rol))) {
        console.info('Las cuentas de demostración ya existen. Usa las contraseñas generadas al crearlas.');
        return;
      }
      throw new Error('cuentas_demo_en_conflicto');
    }

    const accesos = [];
    for (const cuenta of cuentas) {
      const password = randomBytes(18).toString('base64url');
      const passwordHash = await hash(password, PARAMETROS_ARGON2ID);
      accesos.push({ ...cuenta, password, passwordHash });
    }

    await prisma.$transaction(async (tx) => {
      for (const { email, rol, passwordHash } of accesos) {
        const usuario = await tx.usuario.create({ data: { email, rol, passwordHash } });

        if (rol === 'PACIENTE') {
          await tx.paciente.create({
            data: {
              usuarioId: usuario.id,
              responsableUsuarioId: usuario.id,
              nombreCompleto: 'Paciente de demostración',
              fechaNacimiento: new Date('1990-05-20T00:00:00Z'),
            },
          });
        } else if (rol === 'RECEPCIONISTA') {
          await tx.recepcionista.create({ data: { usuarioId: usuario.id } });
        } else {
          const doctor = await tx.doctor.create({
            data: {
              usuarioId: usuario.id,
              nombrePublico: 'Odontólogo de demostración',
              especialidad: 'ODONTOLOGIA_GENERAL',
              numeroColegiatura: 'DEMO-0001',
            },
          });
          const doctorId = doctor.id;
          await tx.tipoTratamiento.create({
            data: {
              doctorId,
              nombre: 'Consulta de demostración',
              precioBase: '100.00',
              duracionMinutos: 30,
            },
          });
          await tx.horarioLaboral.createMany({
            data: ['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES'].flatMap((diaSemana) => [
              { doctorId, diaSemana, minutoInicio: 540, minutoFin: 720 },
              { doctorId, diaSemana, minutoInicio: 780, minutoFin: 1200 },
            ]),
          });
        }
      }
    });

    console.table(accesos.map(({ email, rol, password }) => ({ rol, email, password })));
  } finally {
    await prisma.$disconnect();
  }
}

try {
  await crearCuentasDemo();
} catch (error) {
  console.error('No se pudieron crear las cuentas de demostración.', error.code ?? error.message);
  process.exitCode = 1;
}
