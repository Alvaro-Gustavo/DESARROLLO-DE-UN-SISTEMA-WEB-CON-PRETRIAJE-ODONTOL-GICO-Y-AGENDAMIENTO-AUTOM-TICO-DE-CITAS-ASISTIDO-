import type { CategoriaPii } from '../sanitizador-pii';

/**
 * Puerto unico hacia el modelo de lenguaje.
 *
 * TODO el trafico hacia el proveedor pasa por aqui, y no es una preferencia
 * estetica: es lo que hace posible garantizar la minimizacion de PII. Si cada
 * caso de uso llamara al proveedor por su cuenta, la sanitizacion dependeria de
 * que nadie se olvidara nunca — y alguien se olvida siempre.
 *
 * El contrato obliga a que el ADAPTADOR sanitice: recibe el texto crudo y
 * devuelve, junto al resultado, el recuento de lo que redacto. Un caso de uso
 * no puede saltarselo porque no tiene otra forma de llegar al modelo.
 *
 * SALIDA ESTRUCTURADA, NUNCA TEXTO LIBRE. El puerto solo ofrece
 * `completarEstructurado`: el modelo responde rellenando el esquema de una
 * herramienta. No existe un metodo que devuelva prosa, y esa ausencia es
 * deliberada — es lo que impide que una respuesta del LLM acabe mostrandose
 * tal cual a un paciente como si fuera un diagnostico (ASVS V13.2.1).
 */

export const LLM_PORT = Symbol('LlmPort');

/**
 * Herramienta que el modelo debe rellenar. `esquemaEntrada` es JSON Schema, que
 * es lo que entiende la API; la validacion REAL la hace despues el dominio con
 * sus propios Value Objects, porque un esquema JSON no sabe que la pieza 29 no
 * existe.
 */
export interface EsquemaHerramienta {
  readonly nombre: string;
  readonly descripcion: string;
  readonly esquemaEntrada: Record<string, unknown>;
}

export interface PeticionEstructurada {
  /** Instrucciones y limites. Nunca lleva datos del paciente. */
  readonly sistema: string;
  /** Texto del usuario SIN sanitizar: lo sanitiza el adaptador. */
  readonly textoUsuario: string;
  readonly herramienta: EsquemaHerramienta;
  readonly maxTokens?: number;
}

export interface RespuestaEstructurada {
  /** Lo que el modelo puso en la herramienta. Sin validar por el dominio aun. */
  readonly datos: Record<string, unknown>;
  /** Identificador exacto del modelo. Se persiste: sin el, dos versiones se mezclan. */
  readonly modelo: string;
  readonly redacciones: Readonly<Record<CategoriaPii, number>>;
  readonly huboRedacciones: boolean;
}

export interface LlmPort {
  /** Para registrar la procedencia del resultado junto a la fila. */
  readonly identificadorModelo: string;

  completarEstructurado(
    peticion: PeticionEstructurada,
  ): Promise<RespuestaEstructurada>;
}
