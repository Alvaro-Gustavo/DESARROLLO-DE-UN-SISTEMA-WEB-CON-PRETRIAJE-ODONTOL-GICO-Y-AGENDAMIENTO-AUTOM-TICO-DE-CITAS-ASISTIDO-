/** Contrato de lectura que puede devolver el panel de recepción. */
export interface HeroSlide {
  readonly id: string;
  readonly titulo: string;
  readonly subtitulo: string;
  readonly detalle: {
    readonly descripcion: string;
    readonly aspectos: readonly {
      readonly titulo: string;
      readonly texto: string;
    }[];
  };
  readonly imagen: {
    /** Ruta pública del sitio, por ejemplo /uploads/portada/ortodoncia.webp. */
    readonly src: `/${string}`;
    readonly alt: string;
    /** Punto de interés del recorte, en sintaxis CSS object-position. */
    readonly encuadre?: string;
  };
}
