'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PATRON_UUID_V4 } from '@/lib/validacion/paciente';
import type { PacienteRespuesta } from '@/types/api';

/**
 * El padron, en tabla.
 *
 * ES UNA `<table>` DE VERDAD y no una rejilla de `<div>`. Son datos tabulares:
 * cada fila es un registro y cada columna significa lo mismo en todas. Con
 * marcado real, un lector de pantalla anuncia "Telefono: 71234567" al entrar en
 * la celda; con `div`s hay que reconstruir esa relacion con `role` y `aria-*`, y
 * es justo lo que se suele dejar a medias.
 *
 * SE DESPLAZA EN HORIZONTAL EN PANTALLA ESTRECHA en vez de ocultar columnas. Un
 * telefono que desaparece en el movil del mostrador no es una simplificacion: es
 * el dato que hacia falta.
 */

interface Props {
  readonly pacientes: readonly PacienteRespuesta[];
  readonly onEditar: (paciente: PacienteRespuesta) => void;
}

/**
 * Fecha de calendario -> texto local.
 *
 * Se anade `T00:00:00` para forzar la interpretacion en hora LOCAL. Sin eso,
 * `new Date('1990-05-14')` se interpreta como UTC, y al oeste de Greenwich
 * —Bolivia esta en UTC-4— la fecha retrocede un dia al mostrarla. El cumpleanos
 * de un paciente saldria el 13 de mayo.
 */
function formatearFechaDeNacimiento(fecha: string): string {
  return new Date(`${fecha}T00:00:00`).toLocaleDateString('es-BO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function TablaDePacientes({ pacientes, onEditar }: Props) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Pacientes registrados, con su edad, fecha de nacimiento y telefono de
          contacto.
        </caption>
        <thead>
          <tr className="border-b border-border bg-muted/40 text-left">
            <th scope="col" className="px-4 py-3 font-medium text-foreground">
              Paciente
            </th>
            <th scope="col" className="px-4 py-3 font-medium text-foreground">
              Nacimiento
            </th>
            <th scope="col" className="px-4 py-3 font-medium text-foreground">
              Edad
            </th>
            <th scope="col" className="px-4 py-3 font-medium text-foreground">
              Telefono
            </th>
            <th scope="col" className="px-4 py-3 text-right font-medium text-foreground">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {pacientes.map((paciente) => (
            <tr
              key={paciente.id}
              className="border-b border-border last:border-b-0 hover:bg-muted/30"
            >
              <th
                scope="row"
                className="px-4 py-3 text-left font-normal text-foreground"
              >
                {paciente.nombreCompleto}
              </th>
              <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                {formatearFechaDeNacimiento(paciente.fechaNacimiento)}
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                <span className="tabular-nums text-foreground">
                  {paciente.edad}
                </span>
                {/*
                  La condicion de menor de edad la calcula el BACKEND y se
                  muestra tal cual. Deducirla aqui comparando la edad con 18
                  seria replicar una regla del dominio en el sitio donde nadie la
                  mantiene, y en Bolivia la mayoria de edad es materia legal, no
                  aritmetica de interfaz.
                */}
                {paciente.esMenorDeEdad && (
                  <Badge variant="secondary" className="ml-2">
                    Menor
                  </Badge>
                )}
              </td>
              <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                {paciente.telefonoContacto ?? (
                  <span className="text-xs italic">Sin telefono</span>
                )}
              </td>
              {/*
                LA FICHA SOLO SE PUEDE CORREGIR SI SU IDENTIFICADOR ES UN UUID
                v4. El backend valida el parametro con
                `ParseUUIDPipe({ version: '4' })` y responde 400 antes de mirar
                el cuerpo, asi que para una ficha con identificador invalido el
                boton no es que "a veces falle": no puede funcionar nunca.

                Se descubrio el 2026-09-21, la primera vez que el padron se uso
                desde el navegador: «Paciente Prueba», sembrado con
                `44444444-4444-4444-4444-444444444444`, devolvia 400 en cada
                intento. Ese identificador supera el digito de VERSION y falla el
                de VARIANTE, que solo admite 8, 9, a o b — por eso parece valido
                a simple vista.

                Es la misma regla que ya se aplico a la emision de presupuestos:
                un control que siempre falla es peor que un control ausente. Aqui
                no se oculta la fila —es un paciente real del padron— sino que se
                explica por que esa ficha no se puede editar.
              */}
              <td className="px-4 py-3 text-right">
                {PATRON_UUID_V4.test(paciente.id) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onEditar(paciente)}
                  >
                    Corregir
                    <span className="sr-only">
                      {' '}
                      los datos de {paciente.nombreCompleto}
                    </span>
                  </Button>
                ) : (
                  <span
                    title="El identificador de esta ficha no es un UUID version 4 y el backend rechaza cualquier peticion que lo referencie."
                    className="text-xs text-muted-foreground italic"
                  >
                    Identificador invalido
                    <span className="sr-only">
                      : la ficha de {paciente.nombreCompleto} no se puede
                      corregir porque su identificador no es un UUID version 4.
                    </span>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
