/**
 * The user's manual decisions: overrides.json (in the user's data folder, never in the repository).
 * Keyed by Workshop id when there is one, otherwise by the .mod file name in lowercase:
 *
 *   { "version": 1, "mods": { "2822248814": {
 *       "seccion": "7.1", "antesDe": ["X.mod"], "despuesDe": [], "nota": "",
 *       "fijar": true, "fijadoBajo": "Vecino.mod", "soloEste": true } } }
 *
 * "soloEste": the decision is not learned from (similar mods are not pulled to the same section).
 *
 * "fijar" stores the name of the mod that was right above it WHEN it was pinned ("fijadoBajo";
 * null = it was the first of the list). It is not recalculated on later runs.
 * Overrides beat the section classification; hard requirements of the .mod still win over them.
 */
import { leerJson, escribirJsonAtomico } from './json.js';

export const VERSION_OVERRIDES = 1;

/** Key of a mod in overrides.json. */
export function claveOverride({ workshopId, archivo }) {
  return workshopId ? String(workshopId) : String(archivo || '').toLowerCase();
}

/** Reads overrides.json; a missing or broken file is an empty set of overrides. */
export function leerOverrides(ruta) {
  const datos = leerJson(ruta, null);
  return { version: VERSION_OVERRIDES, mods: datos && datos.mods && typeof datos.mods === 'object' ? datos.mods : {} };
}

/** Keeps only meaningful fields (pure). */
export function limpiarOverrides(datos) {
  const mods = {};
  for (const k of Object.keys(datos.mods || {}).sort()) {
    const o = datos.mods[k] || {};
    const e = {};
    if (o.seccion) e.seccion = String(o.seccion);
    if (o.antesDe?.length) e.antesDe = [...o.antesDe];
    if (o.despuesDe?.length) e.despuesDe = [...o.despuesDe];
    if (o.fijar) {
      e.fijar = true;
      if ('fijadoBajo' in o) e.fijadoBajo = o.fijadoBajo ?? null;
    }
    if (o.soloEste) e.soloEste = true; // a one-off decision: not an example for similar mods
    if (o.nota) e.nota = String(o.nota);
    if (Object.keys(e).length) mods[k] = e;
  }
  return { version: VERSION_OVERRIDES, mods };
}

/** Writes overrides.json atomically (cleaned, sorted keys). */
export function guardarOverrides(ruta, datos) {
  const limpio = limpiarOverrides(datos);
  escribirJsonAtomico(ruta, limpio);
  return limpio;
}

/** Sets (or clears with null) one mod's override; returns new data (pure). */
export function ponerOverride(datos, clave, cambio) {
  const mods = { ...(datos.mods || {}) };
  if (cambio === null) delete mods[clave];
  else mods[clave] = { ...(mods[clave] || {}), ...cambio };
  return { version: VERSION_OVERRIDES, mods };
}

/** Adds "load after" (pure): no duplicates, and removes the opposite "antesDe" for the same mod. */
export function ponerDespues(datos, clave, otro) {
  const o = (datos.mods || {})[clave] || {};
  const igual = (x) => x.toLowerCase() === String(otro).toLowerCase();
  const despuesDe = [...(o.despuesDe || []).filter((x) => !igual(x)), otro];
  return ponerOverride(datos, clave, { despuesDe, antesDe: (o.antesDe || []).filter((x) => !igual(x)) });
}

/**
 * Pins a mod under the mod that is right above it now (pure).
 * @param {string[]} ordenActual  current mods.cfg order
 * @param {string} archivo  the mod being pinned
 */
export function fijarMod(datos, clave, archivo, ordenActual) {
  const i = ordenActual.findIndex((f) => f.toLowerCase() === String(archivo).toLowerCase());
  if (i < 0) throw new Error(`${archivo} no está en el orden actual: no se puede fijar`);
  return ponerOverride(datos, clave, { fijar: true, fijadoBajo: i === 0 ? null : ordenActual[i - 1] });
}

/** Override of a mod, looked up by Workshop id first and then by file name. */
export function overridePara(datos, { workshopId, archivo }) {
  const mods = (datos && datos.mods) || {};
  return (workshopId && mods[String(workshopId)]) || mods[String(archivo || '').toLowerCase()] || null;
}
