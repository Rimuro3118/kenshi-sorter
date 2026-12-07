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
const URL_PAGINA = 'https://steamcommunity.com/sharedfiles/filedetails/?id=';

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
      out[String(d.publishedfileid)] = {
        title: d.title || '', description: d.description || '', tags: (d.tags || []).map((t) => t.tag).filter(Boolean),
        actualizado: d.time_updated ?? null,
      };
    }
    return out;
  } catch {
    return {};
  }
}

const desescapar = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * "Required items" of a Workshop page (pure). The Steam API does not give them, so the page HTML is
 * read like the kenshi-modlist-architect skill does. [] when the page has none.
 */
export function requeridosDesdeHtml(html) {
  const texto = String(html || '');
  let p = texto.indexOf('id="RequiredItems"');
  if (p < 0) p = texto.indexOf('requiredItemsContainer');
  if (p < 0) return [];
  const bloque = texto.slice(p, p + 8000);
  return [...bloque.matchAll(/filedetails\/\?id=(\d+)"[^>]*>\s*<div class="requiredItem">\s*([\s\S]*?)\s*<\/div>/g)]
    .map((m) => ({ id: m[1], titulo: desescapar(m[2]).trim() }));
}

/** The description asks to import the save (or start a new game) for the mod to work. */
const RE_IMPORTAR = /\b(requires?|needs?(?: to)?|must|have to|should)\b[^.!\n]{0,40}\bimport|\bold saves?\b[^.!\n]{0,30}\bimport|\bimport (?:your|the|an? )?\s*(?:old )?save|\(mod requires import/i;
const RE_NEGACION = /\b(not|no|without|never)\b|n't\b/i;
/** One sentence asks for it, without a negation before the match ("does not need an import"). */
export const pideImportar = (descripcion) => String(descripcion || '').split(/[.!?\n]+/).some((frase) => {
  const m = RE_IMPORTAR.exec(frase);
  return !!m && !RE_NEGACION.test(frase.slice(0, m.index + m[0].length));
});

/**
 * @param {string[]} ids  Workshop ids
 * @param {{ rutaCache:string, fetch?:typeof fetch, red?:boolean, timeoutMs?:number,
 *           requeridos?:boolean, pausaMs?:number }} op
 *   red: false = never touch the network (cache only).
 *   requeridos: also read each page's "Required items" (once per mod version, at most maxPaginas pages
 *   per call; stops if Steam limits).
 * @returns {Promise<Record<string,{title,description,tags,actualizado?,requeridos?,noEncontrado?}>>}
 */
export async function detallesWorkshop(ids, { rutaCache, fetch: fetchFn = globalThis.fetch, red = true, timeoutMs = 8000, requeridos = false, pausaMs = 400, maxPaginas = 60 }) {
  const cache = leerJson(rutaCache, {}) || {};
  const todos = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id));
  let cambios = 0;
  if (red && fetchFn) {
    // Details of every id (one request per 100): a newer time_updated refreshes the entry.
    for (let i = 0; i < todos.length; i += 100) {
      const lote = todos.slice(i, i + 100);
      const r = await pedirLote(lote, fetchFn, timeoutMs);
      // An empty answer means a network error: keep the cache, the next run retries.
      if (!Object.keys(r).length) break;
      for (const id of lote) {
        const nuevo = r[id] || { title: '', description: '', tags: [], noEncontrado: true };
        const viejo = cache[id];
        // Same version as cached: keep it (and its Required items).
        if (viejo && 'actualizado' in viejo === 'actualizado' in nuevo && viejo.actualizado === nuevo.actualizado) continue;
        cache[id] = nuevo;
        cambios++;
      }
    }
    if (requeridos) {
      let paginas = 0;
      for (const id of todos) {
        if (paginas >= maxPaginas) break; // shortcut: a few pages per run, so a 700-mod list fills in over several analyses; move to a background job if that is too slow
        const e = cache[id];
        if (!e || e.noEncontrado || e.requeridos) continue;
        try {
          const r = await fetchFn(URL_PAGINA + id, { signal: AbortSignal.timeout(timeoutMs * 2) });
          if (r.status === 429) break; // Steam limits: stop, the rest is read next time
          if (!r.ok) continue;
          paginas++;
          e.requeridos = requeridosDesdeHtml(await r.text());
          cambios++;
        } catch {
          break; // offline
        }
        if (pausaMs) await new Promise((ok) => setTimeout(ok, pausaMs));
      }
    }
  }
  if (cambios) escribirJsonAtomico(rutaCache, cache, { compacto: true });
  return cache;
}
