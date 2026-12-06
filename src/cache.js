/**
 * Parse cache on disk. Key = SHA-256 of the file + parser format + options, so a cached result is
 * never stale: a changed file has a new hash, a changed parser has a new format number.
 *
 *   <dir>/indice.json          path -> fingerprint (lets an untouched file skip re-hashing)
 *   <dir>/mods/<sha>-f<N>.json parsed result
 *
 * Writes are atomic (temporary file + rename). A corrupt cache entry is ignored and rewritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { leerModBuffer, FORMATO_PARSER } from './parser.js';
import { huellaArchivo, sha256 } from './huella.js';
import { leerJson, escribirJsonAtomico } from './json.js';

/** Default cache folder: %LOCALAPPDATA%\kenshi-sorter\cache on Windows, ~/.cache/kenshi-sorter elsewhere. */
export function dirCachePorDefecto() {
  const baseDir = process.env.LOCALAPPDATA || path.join(os.homedir(), '.cache');
  return path.join(baseDir, 'kenshi-sorter', 'cache');
}

export class CacheMods {
  /** @param {string} dir */
  constructor(dir = dirCachePorDefecto()) {
    this.dir = dir;
    this.rutaIndice = path.join(dir, 'indice.json');
    this.indice = leerJson(this.rutaIndice, {});
    this.sucio = false;
    this.estadisticas = { aciertos: 0, fallos: 0 };
  }

  rutaEntrada(hash, opciones) {
    const variante = opciones && opciones.campos === false ? 'r' : 'c';
    return path.join(this.dir, 'mods', `${hash}-f${FORMATO_PARSER}${variante}.json`);
  }

  /**
   * Parses a file through the cache.
   * @returns {{ ok:true, datos:object, huella:object, desdeCache:boolean } | { ok:false, error:string, huella?:object }}
   */
  leer(ruta, opciones = {}) {
    const clave = path.resolve(ruta).toLowerCase();
    let huella;
    let buffer = null;
    try {
      const anterior = this.indice[clave] || null;
      huella = huellaArchivo(ruta, anterior);
    } catch (err) {
      return { ok: false, error: `no se pudo leer ${path.basename(ruta)}: ${err.code || err.message}` };
    }
    if (!this.indice[clave] || this.indice[clave].sha256 !== huella.sha256 || this.indice[clave].mtimeMs !== huella.mtimeMs) {
      this.indice[clave] = huella;
      this.sucio = true;
    }

    const entrada = this.rutaEntrada(huella.sha256, opciones);
    const guardado = leerJson(entrada, null);
    if (guardado && guardado.formato === FORMATO_PARSER) {
      this.estadisticas.aciertos++;
      return { ok: true, datos: guardado, huella, desdeCache: true };
    }

    this.estadisticas.fallos++;
    try {
      buffer = fs.readFileSync(ruta);
      // The file may have changed between hashing and reading: trust the bytes we parse.
      const hashLeido = sha256(buffer);
      if (hashLeido !== huella.sha256) {
        huella = { ...huella, sha256: hashLeido, tamano: buffer.length };
        this.indice[clave] = huella;
        this.sucio = true;
      }
      const datos = leerModBuffer(buffer, opciones);
      escribirJsonAtomico(this.rutaEntrada(huella.sha256, opciones), datos, { compacto: true });
      return { ok: true, datos, huella, desdeCache: false };
    } catch (err) {
      return { ok: false, error: `${path.basename(ruta)}: ${err.message}`, huella };
    }
  }

  /** Persists the path index (call once after a batch of reads). */
  guardar() {
    if (!this.sucio) return;
    const ordenado = Object.fromEntries(Object.entries(this.indice).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    escribirJsonAtomico(this.rutaIndice, ordenado);
    this.sucio = false;
  }
}
