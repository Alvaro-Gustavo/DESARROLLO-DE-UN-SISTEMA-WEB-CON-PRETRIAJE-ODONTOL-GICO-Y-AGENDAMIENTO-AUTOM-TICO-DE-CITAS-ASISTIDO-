import type { HeroSlide } from '@/types/carousel';

/** Datos de demostración. El carrusel también acepta este contrato desde una API. */
export const heroSlides: readonly HeroSlide[] = [
  {
    id: 'odontologia-general',
    titulo: 'Odontología general',
    subtitulo: 'Cuida tu sonrisa con controles y atención preventiva.',
    detalle: {
      descripcion: 'Una consulta para conocer el estado de tus dientes y encías, conversar sobre lo que te preocupa y definir qué cuidados o tratamientos conviene evaluar.',
      aspectos: [
        { titulo: 'Evaluación bucal', texto: 'Revisión de dientes y encías según el motivo de tu consulta.' },
        { titulo: 'Cuidado preventivo', texto: 'Orientación sobre higiene bucal y controles según tus necesidades.' },
        { titulo: 'Próximos pasos', texto: 'Explicación de los hallazgos y de las opciones que se pueden considerar.' },
      ],
    },
    imagen: {
      src: '/portada/odontologia-general.webp',
      alt: 'Odontóloga conversando con una paciente en el consultorio',
      encuadre: 'center 26%',
    },
  },
  {
    id: 'ortodoncia',
    titulo: 'Ortodoncia',
    subtitulo: 'Conoce las opciones para alinear tu sonrisa.',
    detalle: {
      descripcion: 'La evaluación de ortodoncia revisa la posición de los dientes y cómo encajan al morder. En consulta podrás conversar sobre tus objetivos y las alternativas que podrían adaptarse a tu caso.',
      aspectos: [
        { titulo: 'Alineación y mordida', texto: 'Revisión de la posición de los dientes y de cómo encajan entre sí.' },
        { titulo: 'Opciones de tratamiento', texto: 'Conversación sobre las alternativas que se puedan considerar tras la valoración.' },
        { titulo: 'Controles y seguimiento', texto: 'Orientación sobre las etapas y los controles si decides iniciar un tratamiento.' },
      ],
    },
    imagen: {
      src: '/portada/ortodoncia.webp',
      alt: 'Alineador dental transparente sostenido con un guante turquesa',
      encuadre: 'center 42%',
    },
  },
  {
    id: 'estetica-dental',
    titulo: 'Estética dental',
    subtitulo: 'Explora alternativas para realzar tu sonrisa natural.',
    detalle: {
      descripcion: 'Una valoración para conversar sobre los cambios que te gustaría ver en tu sonrisa. El equipo puede revisar qué alternativas se ajustan a tus objetivos y al estado de tus dientes y encías.',
      aspectos: [
        { titulo: 'Objetivos de tu sonrisa', texto: 'Conversación sobre el color, la forma o los detalles que te gustaría mejorar.' },
        { titulo: 'Valoración previa', texto: 'Revisión del estado de tus dientes y encías antes de considerar un procedimiento.' },
        { titulo: 'Alternativas de cuidado', texto: 'Explicación de las opciones, sus alcances y los cuidados asociados.' },
      ],
    },
    imagen: {
      src: '/portada/estetica-dental.webp',
      alt: 'Paciente adulta sonriendo en un consultorio dental',
      encuadre: 'center 35%',
    },
  },
];
