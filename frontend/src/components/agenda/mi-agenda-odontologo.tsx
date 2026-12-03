'use client';
import { useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { MultiAgenda } from './multi-agenda';
import { AntecedentePretriajeModal } from './antecedente-pretriaje-modal';
import { obtenerMiCita } from '@/lib/api/reservas';
import { usePerfilActual } from '@/lib/query/use-clinico';
import { useDatosDeMostrador } from '@/lib/query/use-datos-de-mostrador';
import { mensajeParaUsuario } from '@/lib/http/errores';

export function MiAgendaOdontologo() {
  const router = useRouter();
  const parametros = useSearchParams();
  const perfil = usePerfilActual();
  const autorizado = perfil.data?.rol === 'ODONTOLOGO';
  const id = parametros.get('cita');
  const cita = useQuery({
    queryKey: ['odontologo', perfil.data?.id, 'antecedente-cita', id],
    queryFn: ({ signal }) => obtenerMiCita(id!, signal),
    enabled: autorizado && !!id,
    retry: false,
    staleTime: 0,
  });
  const citas = useMemo(
    () => (autorizado && cita.data?.triaje ? [cita.data] : []),
    [autorizado, cita.data],
  );
  const doctores = useMemo(() => citas.map((c) => c.doctorId), [citas]);
  const nombres = useDatosDeMostrador(citas, doctores);
  return (
    <>
      <MultiAgenda
        citaDeAviso={autorizado ? cita.data : undefined}
        citaResaltada={autorizado ? (id ?? undefined) : undefined}
        onVerAntecedente={
          autorizado
            ? (c) =>
                router.push(
                  `/odontologo/agenda?cita=${encodeURIComponent(c.id)}&antecedente=1`,
                  { scroll: false },
                )
            : undefined
        }
      />
      {autorizado && id && (
        <AntecedentePretriajeModal
          cita={cita.data}
          cargando={cita.isPending}
          error={cita.isError ? mensajeParaUsuario(cita.error) : undefined}
          nombrePaciente={
            cita.data
              ? nombres.nombrePorPaciente.get(cita.data.pacienteId)
              : undefined
          }
          nombreTratamiento={
            cita.data
              ? nombres.nombrePorTratamiento.get(cita.data.tipoTratamientoId)
              : undefined
          }
          onReintentar={() => void cita.refetch()}
          onCerrar={() =>
            router.replace('/odontologo/agenda', { scroll: false })
          }
        />
      )}
    </>
  );
}
