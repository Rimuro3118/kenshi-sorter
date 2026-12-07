/**
 * The user's own Workshop collections ("mods actuales", "mods de todo un poco"): the KLOO section
 * each mod has there. Stored next to overrides.json (user data, never in the repository):
 *
 *   { "version": 1, "fuentes": [{ "id": "3741333183", "nombre": "mods actuales" }],
 *     "mods": { "2882658082": { "s": "7.1", "f": "mods actuales" } } }
 *
 * In the classifier it weighs more than the guides and the content, and less than a decision.
 */
import path from 'node:path';
import { leerJson } from './json.js';

export const rutaColeccionesUsuario = (rutaOverrides) => path.join(path.dirname(rutaOverrides), 'colecciones-usuario.json');

/** Missing or broken file = no collections. */
export function leerColeccionesUsuario(ruta) {
  const d = leerJson(ruta, null);
  return d && d.mods && typeof d.mods === 'object' ? d : null;
}

const CODIGO = /^\d+(\.\d+)*$/;

/** From steam-collections output ({ colecciones: [{ id, titulo, mods: [{ id, seccion }] }] }). Pure. */
export function desdeColecciones(json) {
  const fuentes = [];
  const mods = {};
  for (const col of json.colecciones || []) {
    fuentes.push({ id: String(col.id), nombre: col.titulo || String(col.id) });
    for (const m of col.mods || []) if (m.seccion && CODIGO.test(m.seccion) && !mods[m.id]) mods[String(m.id)] = { s: m.seccion, f: col.titulo || String(col.id) };
  }
  return { version: 1, fuentes, mods };
}

/**
 * From the kenshi-modlist-architect inventory (data/inventario.json). Only what the user decided:
 * "ordenado" (position in their collection) and "manual"; the skill's own guesses ("sugerido") are
 * left out. Pure.
 */
export function desdeInventario(json) {
  const nombres = Object.fromEntries(Object.entries(json.colecciones || {}).map(([id, c]) => [c.etiqueta, { id, nombre: c.nombre }]));
  const mods = {};
  for (const m of json.mods || []) {
    if (!['ordenado', 'manual'].includes(m.estado) || !CODIGO.test(String(m.separador || ''))) continue;
    const f = nombres[String(m.colecciones || '')[0]]?.nombre;
    mods[String(m.id)] = f ? { s: String(m.separador), f } : { s: String(m.separador) };
  }
  return { version: 1, fuentes: Object.values(nombres), mods };
}
