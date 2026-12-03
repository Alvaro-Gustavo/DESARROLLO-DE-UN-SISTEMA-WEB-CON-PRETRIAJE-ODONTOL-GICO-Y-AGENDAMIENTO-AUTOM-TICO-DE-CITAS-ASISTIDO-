import { PanelDelOdontologo } from '@/components/panel/panel-del-odontologo';

/**
 * Panel del odontologo (ODONTOLOGO).
 *
 * Sustituye al menu de enlaces, que declaraba «Mi agenda del dia» como
 * pendiente. No lo estaba: `GET /citas` esta abierto a este rol y solo faltaba
 * pedirla. El panel vive en un componente de cliente porque consulta el perfil
 * profesional, la agenda y la jornada con las cookies del navegador.
 */
export default function PaginaOdontologo() {
  return <PanelDelOdontologo />;
}
