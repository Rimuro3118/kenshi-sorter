#!/usr/bin/env node
// Uso: node scripts/steam-collections.js <id|url> [<id|url> ...] [--out <ruta>] [--forzar]
// Copiado de mi-sistema/scripts/steam-collections.js (con src/lib/collection.js y json.js en scripts/lib/).
// Después: node scripts/importar-colecciones.js salida/colecciones.json
// Descarga colecciones de la Workshop vía la API pública de Steam (sin clave), etiqueta cada mod
// con su sección KLOO y cruza las colecciones. Escribe JSON (por defecto salida/colecciones.json)
// e imprime SOLO una línea de resumen.
import fs from 'node:fs';
import path from 'node:path';
import { labelCollection, crossCollections } from './lib/collection.js';
import { writeJson } from './lib/json.js';

const API = 'https://api.steampowered.com/ISteamRemoteStorage';
const PAUSA_MS = 2000; // mínimo entre peticiones
const ESPERAS_LIMITE = [30_000, 60_000, 120_000]; // 429 / "demasiadas solicitudes": 3 reintentos y parar
const SEMANA_MS = 7 * 24 * 3600 * 1000;
const RUTA_CACHE = path.resolve('salida', 'cache', 'steam-detalles.json'); // salida/ no va a git
const forzar = process.argv.includes('--forzar');
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ultima = 0;

async function post(metodo, campos) {
  for (let intento = 0; ; intento++) {
    const falta = ultima + PAUSA_MS - Date.now();
    if (falta > 0) await dormir(falta);
    ultima = Date.now();
    const r = await fetch(`${API}/${metodo}/v1/`, { method: 'POST', body: new URLSearchParams(campos) });
    const texto = await r.text();
    if (r.status === 429 || /too many requests|demasiadas solicitudes/i.test(texto)) {
      if (intento >= ESPERAS_LIMITE.length) throw new Error(`Steam limitó las peticiones (${metodo}). Espera un rato y vuelve a ejecutar; lo ya descargado está en la caché.`);
      console.error(`Steam limita las peticiones: espero ${ESPERAS_LIMITE[intento] / 1000} s…`);
      await dormir(ESPERAS_LIMITE[intento]);
      continue;
    }
    if (!r.ok) throw new Error(`${metodo}: HTTP ${r.status}`);
    return JSON.parse(texto).response;
  }
}

// Caché de detalles: un mod guardado no se vuelve a pedir en una semana (salvo --forzar).
const cache = (() => { try { return JSON.parse(fs.readFileSync(RUTA_CACHE, 'utf8')); } catch { return {}; } })();
const guardarCache = () => { fs.mkdirSync(path.dirname(RUTA_CACHE), { recursive: true }); fs.writeFileSync(RUTA_CACHE, JSON.stringify(cache)); };

async function detalles(ids) {
  const ahora = Date.now();
  const faltan = ids.filter((id) => forzar || !(cache[id] && ahora - cache[id].leido < SEMANA_MS));
  try {
    for (let i = 0; i < faltan.length; i += 100) {
      const lote = faltan.slice(i, i + 100);
      const campos = { itemcount: String(lote.length) };
      lote.forEach((id, j) => (campos[`publishedfileids[${j}]`] = id));
      for (const f of (await post('GetPublishedFileDetails', campos)).publishedfiledetails) {
        cache[f.publishedfileid] = { title: f.title, description: f.description, time_updated: f.time_updated, leido: ahora };
      }
    }
  } finally {
    guardarCache();
  }
  return new Map(ids.filter((id) => cache[id]).map((id) => [id, cache[id]]));
}

const args = process.argv.slice(2);
const iOut = args.indexOf('--out');
const salida = path.resolve(iOut >= 0 ? args[iOut + 1] : path.join('salida', 'colecciones.json'));
const ids = args.filter((a, i) => !(iOut >= 0 && (i === iOut || i === iOut + 1))).map((a) => (a.match(/id=(\d+)/) ?? a.match(/^(\d+)$/) ?? [])[1]).filter(Boolean);

if (!ids.length) {
  console.error('Uso: node scripts/steam-collections.js <id|url> [...] [--out <ruta>]');
  process.exit(1);
}

try {
  const campos = { collectioncount: String(ids.length) };
  ids.forEach((id, j) => (campos[`publishedfileids[${j}]`] = id));
  const cols = (await post('GetCollectionDetails', campos)).collectiondetails;
  const cabeceras = await detalles(ids);

  const colecciones = [];
  for (const id of ids) {
    const hijos = (cols.find((c) => c.publishedfileid === id)?.children ?? [])
      .slice()
      .sort((a, b) => a.sortorder - b.sortorder)
      .map((c) => c.publishedfileid);
    const det = await detalles(hijos);
    const items = hijos.map((h) => ({ id: h, titulo: det.get(h)?.title ?? `(sin título ${h})` }));
    const { mods, separadores } = labelCollection(items);
    const cab = cabeceras.get(id) ?? {};
    colecciones.push({
      id,
      titulo: cab.title ?? '',
      actualizada: cab.time_updated ? new Date(cab.time_updated * 1000).toISOString().slice(0, 10) : null,
      descripcion: cab.description ?? '',
      total: items.length,
      etiquetados: mods.filter((m) => m.seccion).length,
      separadores,
      mods,
    });
  }

  const cruce = crossCollections(colecciones);
  await writeJson(salida, { colecciones, ...cruce });

  const ruta = path.relative(process.cwd(), salida).split(path.sep).join('/');
  console.log(
    JSON.stringify({
      ruta,
      colecciones: colecciones.map((c) => ({ id: c.id, titulo: c.titulo, actualizada: c.actualizada, total: c.total, separadores: c.separadores.length, etiquetados: c.etiquetados })),
      modsUnicos: cruce.mods.length,
      enVarias: cruce.mods.filter((m) => m.apariciones.length > 1).length,
      conflictosSeccion: cruce.conflictosSeccion.length,
      contradicciones: cruce.contradicciones.length,
    }),
  );
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
