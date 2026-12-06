/**
 * Locating Kenshi and its mods (read-only). Works offline; nothing here touches the network.
 */
import fs from 'node:fs';
import path from 'node:path';

const STEAM_POR_DEFECTO = 'C:/Program Files (x86)/Steam/steamapps';

/**
 * Game and Workshop folders: explicit values > KENSHI_PATH / KENSHI_WORKSHOP env vars > default
 * Steam location. Missing folders come back as null.
 */
export function rutasPorDefecto({ juego, workshop } = {}) {
  const existe = (p) => (p && fs.existsSync(p) ? p : null);
  return {
    juego: existe(juego || process.env.KENSHI_PATH || path.join(STEAM_POR_DEFECTO, 'common', 'Kenshi')),
    workshop: existe(workshop || process.env.KENSHI_WORKSHOP || path.join(STEAM_POR_DEFECTO, 'workshop', 'content', '233860')),
  };
}

/**
 * Every .mod reachable by the game: <juego>/mods/<carpeta>/*.mod (manual / Nexus) and
 * <workshop>/<id>/*.mod (Steam). Sorted by file name; duplicates keep the local copy first.
 * @returns {{ archivo:string, ruta:string, origen:'local'|'workshop', workshopId:string|null }[]}
 */
export function listarMods({ juego, workshop } = {}) {
  const out = [];
  const vistos = new Set();
  const agregar = (dir, origen, workshopId) => {
    let nombres = [];
    try {
      nombres = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const f of nombres) {
      if (!f.toLowerCase().endsWith('.mod') || vistos.has(f.toLowerCase())) continue;
      vistos.add(f.toLowerCase());
      out.push({ archivo: f, ruta: path.join(dir, f), origen, workshopId });
    }
  };
  const subcarpetas = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return [];
    }
  };
  if (juego) for (const d of subcarpetas(path.join(juego, 'mods'))) agregar(path.join(juego, 'mods', d), 'local', null);
  if (workshop) for (const d of subcarpetas(workshop)) agregar(path.join(workshop, d), 'workshop', /^\d+$/.test(d) ? d : null);
  return out.sort((a, b) => (a.archivo.toLowerCase() < b.archivo.toLowerCase() ? -1 : 1));
}
