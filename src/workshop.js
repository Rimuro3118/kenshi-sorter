/**
 * Workshop details (title, description, tags, Required items) with an on-disk cache. Only the
 * public Steam Web API is used (never the HTML pages), politely:
 *   - batches of 100 ids per request, at least 2 s between requests;
 *   - on HTTP 429 or a "too many requests" answer: wait 30 s, 1 min, 2 min and retry (3 tries),
 *     then stop, report `limitado` and do not call Steam again for 30 min;
 *   - a timeout, network error, HTTP error or malformed answer is not an attempt: nothing is
 *     saved for the mods, Steam is left alone for 30 min (`sinRed`) and asked again after that;
 *   - only a valid answer is cached for a week (also when it has no useful data) unless `forzar`.
 * Offline is normal: the cache is returned and nothing else in the analysis depends on it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { leerJson, escribirJsonAtomico } from './json.js';

/** Workshop cache next to the parse cache (shared by the CLI and BEEP). */
export const rutaCacheWorkshop = (dirCache) => path.join(dirCache, '..', 'workshop.json');

const API = 'https://api.steampowered.com/ISteamRemoteStorage';
export const SEMANA_MS = 7 * 24 * 3600 * 1000;
const ESPERAS_LIMITE = [30_000, 60_000, 120_000];
const PAUSA_TRAS_LIMITE_MS = 30 * 60 * 1000;
const RE_LIMITE = /too many requests|demasiadas solicitudes/i;

/** Steam is limiting us: the caller stops and tells the user. */
export class LimiteSteam extends Error {}
/** Timeout, network or malformed answer: retried after the pause, never cached as an attempt. */
class FalloRed extends Error {}

const dormirReal = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Time of the last request, shared by every call in this process (the 2 s gap holds across analyses). */
const RITMO = { ultimo: 0 };

/**
 * One API call with the politeness rules. Returns `response` or null (network/format error).
 * Throws LimiteSteam after the retries. `ritmo` keeps the time of the last request across calls.
 */
export async function pedirSteam(metodo, campos, { fetch: fetchFn, dormir = dormirReal, pausaMs = 2000, esperas = ESPERAS_LIMITE, timeoutMs = 8000, ritmo = RITMO, ahora = Date.now } = {}) {
  for (let intento = 0; ; intento++) {
    const falta = ritmo.ultimo + pausaMs - ahora();
    if (ritmo.ultimo && falta > 0) await dormir(falta);
    ritmo.ultimo = ahora();
    let r;
    let texto = '';
    try {
      r = await fetchFn(`${API}/${metodo}/v1/`, { method: 'POST', body: new URLSearchParams(campos), signal: AbortSignal.timeout(timeoutMs) });
      texto = await r.text();
    } catch {
      return null; // offline or timeout: not a limit, the cache is enough
    }
    if (r.status === 429 || RE_LIMITE.test(texto)) {
      if (intento >= esperas.length) throw new LimiteSteam(`Steam limitó las peticiones (${metodo})`);
      await dormir(esperas[intento]);
      continue;
    }
    if (!r.ok) return null;
    try {
      return JSON.parse(texto).response ?? null;
    } catch {
      return null;
    }
  }
}

const lotes = (ids, n = 100) => Array.from({ length: Math.ceil(ids.length / n) }, (_, i) => ids.slice(i * n, i * n + n));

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
 * @param {{ rutaCache:string, fetch?:typeof fetch, red?:boolean, requeridos?:boolean, forzar?:boolean,
 *           informe?:object, dormir?:Function, pausaMs?:number, esperas?:number[], timeoutMs?:number, ahora?:Function, ritmo?:object }} op
 *   red: false = never touch the network (cache only).
 *   requeridos: also read the Required items (GetCollectionDetails "children", same batches). Only a
 *   clear answer (result 1 with a children list) is saved; otherwise the mod stays "not verified".
 *   forzar: ask again even if the cache is less than a week old.
 *   informe: filled with { pedidos, nuevos, limitado, sinRed } for the caller to tell the user.
 * @returns {Promise<Record<string,{title,description,tags,leido,requeridos?,noEncontrado?}>>}
 */
export async function detallesWorkshop(ids, { rutaCache, fetch: fetchFn = globalThis.fetch, red = true, requeridos = false, forzar = false, informe = {}, dormir, pausaMs, esperas, timeoutMs, ahora = Date.now, ritmo }) {
  const cache = leerJson(rutaCache, {}) || {};
  Object.assign(informe, { pedidos: 0, nuevos: 0, limitado: false, sinRed: false });
  const meta = cache._meta || {};
  if (!red || !fetchFn) return cache;
  if (meta.limitadoHasta && ahora() < meta.limitadoHasta) {
    informe.limitado = true; // still in the pause after a limit: do not ask
    return cache;
  }
  if (meta.sinRedHasta && ahora() < meta.sinRedHasta) {
    informe.sinRed = true; // still in the pause after a network failure
    return cache;
  }
  const t = ahora();
  // Entries saved before `leido` existed count from the cache file's date.
  let fechaArchivo = 0;
  try { fechaArchivo = fs.statSync(rutaCache).mtimeMs; } catch { /* no cache yet */ }
  const vigente = (e) => e && t - (e.leido ?? fechaArchivo) < SEMANA_MS;
  const todos = [...new Set(ids.map(String))].filter((id) => /^\d+$/.test(id));
  const faltanDetalles = todos.filter((id) => forzar || !vigente(cache[id]));
  const op = { fetch: fetchFn, dormir, pausaMs, esperas, timeoutMs, ritmo, ahora };
  /** A valid response with the expected list, or FalloRed (stops this refresh). */
  const pedir = async (metodo, campos, lista) => {
    informe.pedidos++;
    const r = await pedirSteam(metodo, campos, op);
    if (!r || !Array.isArray(r[lista])) throw new FalloRed(metodo);
    return r;
  };
  const conIds = (lote, cuenta) => Object.fromEntries([[cuenta, String(lote.length)], ...lote.map((id, i) => [`publishedfileids[${i}]`, id])]);
  const entrada = (d) => ({ title: d.title || '', description: d.description || '', tags: (d.tags || []).map((x) => x.tag).filter(Boolean), leido: t });
  let cambios = 0;
  try {
    for (const lote of lotes(faltanDetalles)) {
      const r = await pedir('GetPublishedFileDetails', conIds(lote, 'itemcount'), 'publishedfiledetails');
      const det = new Map((r.publishedfiledetails || []).filter((d) => d.result === 1).map((d) => [String(d.publishedfileid), d]));
      for (const id of lote) {
        const d = det.get(id);
        cache[id] = d ? entrada(d) : { title: '', description: '', tags: [], noEncontrado: true, leido: t };
        informe.nuevos++;
        cambios++;
      }
    }
    if (requeridos) {
      // A valid but unclear answer is "not verified", never an empty list: the mod keeps no
      // `requeridos` and only the attempt date is saved, so it is not asked again for a week.
      // A failed request saves nothing (FalloRed / LimiteSteam).
      const intentado = (e) => e.requeridosIntento && t - e.requeridosIntento < SEMANA_MS;
      const faltanHijos = todos.filter((id) => cache[id] && !cache[id].noEncontrado && !cache[id].requeridos && (forzar || !intentado(cache[id])));
      for (const lote of lotes(faltanHijos)) {
        const rc = await pedir('GetCollectionDetails', conIds(lote, 'collectioncount'), 'collectiondetails');
        const porId = new Map((rc.collectiondetails || []).map((x) => [String(x.publishedfileid), x]));
        for (const id of lote) {
          const x = porId.get(id);
          if (x && x.result === 1 && Array.isArray(x.children)) {
            cache[id].requeridos = x.children.map((h) => ({ id: String(h.publishedfileid) }));
            delete cache[id].requeridosIntento;
          } else cache[id].requeridosIntento = t;
        }
        cambios++;
      }
      // Titles of required items: from the cache or one more batched call (they are cached too).
      const sinTitulo = [...new Set(todos.flatMap((id) => (cache[id]?.requeridos || []).map((x) => x.id)))].filter((h) => !cache[h]?.title && !cache[h]?.noEncontrado);
      for (const lote of lotes(sinTitulo)) {
        const r = await pedir('GetPublishedFileDetails', conIds(lote, 'itemcount'), 'publishedfiledetails');
        for (const d of r.publishedfiledetails || []) {
          if (d.result !== 1) continue;
          cache[String(d.publishedfileid)] = entrada(d);
          cambios++;
        }
      }
      for (const id of todos) for (const x of cache[id]?.requeridos || []) if (cache[x.id]?.title) x.titulo = cache[x.id].title;
    }
  } catch (e) {
    if (e instanceof LimiteSteam) {
      informe.limitado = true;
      cache._meta = { ...meta, limitadoHasta: ahora() + PAUSA_TRAS_LIMITE_MS };
    } else if (e instanceof FalloRed) {
      informe.sinRed = true;
      cache._meta = { ...meta, sinRedHasta: ahora() + PAUSA_TRAS_LIMITE_MS };
    } else throw e;
    cambios++;
  }
  for (const id of todos) for (const x of cache[id]?.requeridos || []) x.titulo ||= cache[x.id]?.title || `Workshop ${x.id}`;
  if (cambios) escribirJsonAtomico(rutaCache, cache, { compacto: true });
  return cache;
}
