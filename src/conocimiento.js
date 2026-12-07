/**
 * Guide knowledge (data/conocimiento.json) from the Workshop guides exported by mi-sistema
 * (ported from BEEP's tools/sorter/construir-conocimiento.js). Pure: data in, data out.
 *   colecciones: steam-collections.js output (workshop ids + KLOO section of each mod)
 *   ordenes:     steam-loadorders.js output (real mods.cfg of each guide, by file name)
 */

const redondear = (n) => Math.round(n * 1000) / 1000;

/** A collection is a source only if its separators are spread over the list (not alphabetical). */
export function coleccionOrdenada(col) {
  const seps = col.separadores.filter((s) => s.codigo);
  return seps.length >= 5 && seps.at(-1).pos > col.total * 0.5;
}

function acumular(destino, clave, seccion, rel, fuente) {
  const d = (destino[clave] ||= { s: {}, _p: [], f: [] });
  if (seccion) d.s[seccion] = (d.s[seccion] || 0) + 1;
  if (rel != null) d._p.push(rel);
  if (!d.f.includes(fuente)) d.f.push(fuente);
}

function cerrar(tabla) {
  const out = {};
  for (const k of Object.keys(tabla).sort()) {
    const { s, _p, f } = tabla[k];
    const e = { f: f.sort() };
    if (Object.keys(s).length) e.s = s;
    if (_p.length) e.p = redondear(_p.reduce((a, b) => a + b, 0) / _p.length);
    out[k] = e;
  }
  return out;
}

/**
 * @param {{ colecciones: object[] }} colecciones
 * @param {{ ordenes: object[] }} ordenes
 * @param {Set<string>} [excluir]  collection ids left out (evaluate without "knowing the answer")
 */
export function construirConocimiento(colecciones, ordenes, excluir = new Set()) {
  const porId = {};
  const porArchivo = {};
  const fuentes = [];
  for (const col of colecciones.colecciones) {
    if (excluir.has(col.id) || !coleccionOrdenada(col)) continue;
    fuentes.push({ tipo: 'coleccion', id: col.id, titulo: col.titulo });
    col.mods.forEach((m, i) => acumular(porId, m.id, m.seccion, i / Math.max(1, col.mods.length - 1), col.id));
  }
  for (const o of ordenes.ordenes) {
    if (excluir.has(o.id.split('/')[0])) continue;
    fuentes.push({ tipo: 'mods.cfg', id: o.id, titulo: o.titulo });
    o.mods.forEach((m, i) => acumular(porArchivo, m.titulo.toLowerCase() + '.mod', m.seccion, i / Math.max(1, o.mods.length - 1), o.id));
  }
  return { version: 1, fuentes, porId: cerrar(porId), porArchivo: cerrar(porArchivo) };
}
