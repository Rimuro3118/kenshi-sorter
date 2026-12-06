/**
 * Batch reading of mods. A truncated or corrupt file never stops the analysis: it is marked
 * "ilegible" with a warning and the rest are read normally.
 */
import { leerArchivoMod } from './parser.js';
import { huellaArchivo } from './huella.js';

/**
 * @param {{ archivo:string, ruta:string }[]} lista
 * @param {{ cache?: import('./cache.js').CacheMods, campos?: boolean }} [opciones]
 * @returns {{ mods: object[], avisos: { nivel:'aviso'|'info', tipo:string, mods:string[], texto:string }[],
 *             ms:number }}
 *   each mod: { archivo, ruta, estado:'ok'|'ilegible', datos?, huella?, desdeCache?, error? }
 */
export function leerMods(lista, opciones = {}) {
  const inicio = performance.now();
  const avisos = [];
  const mods = lista.map((m) => {
    let r;
    if (opciones.cache) {
      r = opciones.cache.leer(m.ruta, { campos: opciones.campos });
    } else {
      r = leerArchivoMod(m.ruta, { campos: opciones.campos });
      if (r.ok) {
        try {
          r.huella = huellaArchivo(m.ruta);
        } catch {
          r.huella = null;
        }
      }
    }
    if (!r.ok) {
      avisos.push({ nivel: 'aviso', tipo: 'ilegible', mods: [m.archivo], texto: `${m.archivo} no se puede leer (${r.error}); se deja en su posición y se analiza el resto.` });
      return { ...m, estado: 'ilegible', error: r.error, huella: r.huella || null };
    }
    if (r.datos.bytesSobrantes !== 0) {
      avisos.push({ nivel: 'aviso', tipo: 'bytes-sobrantes', mods: [m.archivo], texto: `${m.archivo}: la lectura terminó ${r.datos.bytesSobrantes} bytes antes del final; el formato puede tener algo no reconocido.` });
    }
    if (r.datos.codificacion !== 'utf-8') {
      avisos.push({ nivel: 'info', tipo: 'codificacion', mods: [m.archivo], texto: `${m.archivo} tiene textos que no son UTF-8; se leyó como ${r.datos.codificacion}.` });
    }
    return { ...m, estado: 'ok', datos: r.datos, huella: r.huella, desdeCache: !!r.desdeCache };
  });
  if (opciones.cache) opciones.cache.guardar();
  return { mods, avisos, ms: Math.round(performance.now() - inicio) };
}
