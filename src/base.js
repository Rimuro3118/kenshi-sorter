/**
 * Base-game content (base.json), generated automatically from <Kenshi>/data.
 *
 * Every *.base and *.mod in that folder is base content (gamedata.base, Newwworld.mod,
 * Dialogue.mod, rebirth.mod...), and so is every origin file named inside their records'
 * stringIDs (e.g. "ark haircuts.mod", "gamedata.quack"): content that was merged into the base
 * game long ago and no longer exists as a separate file.
 *
 * Anything in base.json is never a missing parent, never an external dependency, never moved
 * in the order and never a party to a conflict between mods.
 */
import fs from 'node:fs';
import path from 'node:path';
import { leerJson, escribirJsonAtomico } from './json.js';
import { leerArchivoMod } from './parser.js';

export const FORMATO_BASE = 1;
// Always base, even if the data folder cannot be read.
export const BASE_MINIMA = ['dialogue.mod', 'gamedata.base', 'newwworld.mod', 'rebirth.mod'];

/** Lists the base files of a Kenshi install with size + mtime (pure I/O, no parsing). */
export function listarArchivosBase(gamePath) {
  const dir = path.join(gamePath, 'data');
  let nombres = [];
  try {
    nombres = fs.readdirSync(dir).filter((f) => /\.(base|mod)$/i.test(f));
  } catch {
    return [];
  }
  return nombres
    .map((nombre) => {
      const st = fs.statSync(path.join(dir, nombre));
      return { nombre, tamano: st.size, mtimeMs: Math.trunc(st.mtimeMs) };
    })
    .sort((a, b) => (a.nombre.toLowerCase() < b.nombre.toLowerCase() ? -1 : 1));
}

const mismosArchivos = (a = [], b = []) =>
  a.length === b.length && a.every((x, i) => x.nombre === b[i].nombre && x.tamano === b[i].tamano && x.mtimeMs === b[i].mtimeMs);

/**
 * Returns base.json, regenerating it only when the game's data files changed.
 * @param {string} gamePath  Kenshi install folder
 * @param {{ ruta?:string, cache?:import('./cache.js').CacheMods }} [opciones]
 *        ruta: where base.json is kept; cache: parse cache for the (large) base files
 * @returns {{ formato:number, archivos:object[], origenes:string[], errores:string[], regenerado:boolean }}
 */
export function obtenerBase(gamePath, opciones = {}) {
  const archivos = listarArchivosBase(gamePath);
  const previo = opciones.ruta ? leerJson(opciones.ruta, null) : null;
  if (previo && previo.formato === FORMATO_BASE && mismosArchivos(previo.archivos, archivos)) {
    return { ...previo, regenerado: false };
  }

  const origenes = new Set(BASE_MINIMA);
  const errores = [];
  for (const a of archivos) {
    origenes.add(a.nombre.toLowerCase());
    const ruta = path.join(gamePath, 'data', a.nombre);
    const r = opciones.cache ? opciones.cache.leer(ruta, { campos: false }) : leerSinCache(ruta);
    if (!r.ok) {
      errores.push(r.error);
      continue;
    }
    for (const reg of r.datos.registros) if (reg.origen) origenes.add(reg.origen);
  }
  if (opciones.cache) opciones.cache.guardar();

  const base = { formato: FORMATO_BASE, archivos, origenes: [...origenes].sort(), errores };
  if (opciones.ruta) escribirJsonAtomico(opciones.ruta, base);
  return { ...base, regenerado: true };
}

function leerSinCache(ruta) {
  return leerArchivoMod(ruta, { campos: false });
}

/** Set of base origins (lowercase) for fast lookups. */
export function conjuntoBase(base) {
  return new Set((base && base.origenes) || BASE_MINIMA);
}
