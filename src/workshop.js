/**
 * Workshop details (title, description, tags) with an on-disk cache. Ported from BEEP's
 * tools/sorter/steam-cache.js. Offline is normal: a failed request returns what the cache has and
 * is retried next time; nothing else in the analysis depends on it.
 */
import path from 'node:path';
import { leerJson, escribirJsonAtomico } from './json.js';

/** Workshop cache next to the parse cache (shared by the CLI and BEEP). */
export const rutaCacheWorkshop = (dirCache) => path.join(dirCache, '..', 'workshop.json');

const URL_STEAM = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/';

/** One batch (<= 100 ids). Returns {} on any network or format error. */
async function pedirLote(ids, fetchFn, timeoutMs) {
  const cuerpo = new URLSearchParams({ itemcount: String(ids.length) });
  ids.forEach((id, i) => cuerpo.append(`publishedfileids[${i}]`, id));
  try {
    const r = await fetchFn(URL_STEAM, { method: 'POST', body: cuerpo, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return {};
    const json = await r.json();
    const out = {};
    for (const d of json?.response?.publishedfiledetails || []) {
      if (d.result !== 1) continue;
      out[String(d.publishedfileid)] = { title: d.title || '', description: d.description || '', tags: (d.tags || []).map((t) => t.tag).filter(Boolean) };
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * @param {string[]} ids  Workshop ids
 * @param {{ rutaCache:string, fetch?:typeof fetch, red?:boolean, timeoutMs?:number }} op
 *   red: false = never touch the network (cache only)
 * @returns {Promise<Record<string,{title,description,tags,noEncontrado?}>>} details by id (cache + fetched)
 */
export async function detallesWorkshop(ids, { rutaCache, fetch: fetchFn = globalThis.fetch, red = true, timeoutMs = 8000 }) {
  const cache = leerJson(rutaCache, {}) || {};
  const faltan = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id) && !cache[id]);
  let nuevos = 0;
  if (red && fetchFn) {
    for (let i = 0; i < faltan.length; i += 100) {
      const lote = faltan.slice(i, i + 100);
      const r = await pedirLote(lote, fetchFn, timeoutMs);
      // An empty answer means a network error: do not cache it, so the next run retries.
      if (!Object.keys(r).length) break;
      for (const id of lote) cache[id] = r[id] || { title: '', description: '', tags: [], noEncontrado: true };
      nuevos += lote.length;
    }
  }
  if (nuevos) escribirJsonAtomico(rutaCache, cache, { compacto: true });
  return cache;
}
