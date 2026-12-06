/**
 * Version fingerprint of a mod file: SHA-256 + size + modification time.
 * The hash decides identity; size and time only let us skip re-hashing an untouched file.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

/** Hash of a buffer (pure). */
export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * @param {string} ruta
 * @param {{ sha256:string, tamano:number, mtimeMs:number } | null} [anterior]
 *        a previous fingerprint of the same path: reused if size and mtime are unchanged
 * @returns {{ sha256:string, tamano:number, mtimeMs:number }}
 */
export function huellaArchivo(ruta, anterior = null) {
  const st = fs.statSync(ruta);
  const tamano = st.size;
  const mtimeMs = Math.trunc(st.mtimeMs);
  if (anterior && anterior.tamano === tamano && anterior.mtimeMs === mtimeMs && anterior.sha256) {
    return { sha256: anterior.sha256, tamano, mtimeMs };
  }
  return { sha256: sha256(fs.readFileSync(ruta)), tamano, mtimeMs };
}

/**
 * Compares two snapshots { "<file>": huella } (pure).
 * @returns {{ nuevos:string[], cambiados:string[], quitados:string[], iguales:string[] }} sorted names
 */
export function compararHuellas(anterior = {}, actual = {}) {
  const r = { nuevos: [], cambiados: [], quitados: [], iguales: [] };
  for (const [k, h] of Object.entries(actual)) {
    if (!anterior[k]) r.nuevos.push(k);
    else if (anterior[k].sha256 !== h.sha256) r.cambiados.push(k);
    else r.iguales.push(k);
  }
  for (const k of Object.keys(anterior)) if (!actual[k]) r.quitados.push(k);
  for (const lista of Object.values(r)) lista.sort();
  return r;
}
