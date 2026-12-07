/**
 * Lógica pura para analizar colecciones de la Workshop de Kenshi ordenadas con separadores
 * (estilo KLOO: "[6.2] MOD ORGANIZER (Building Additions)").
 */

const RE_CODIGO = /^\s*\[(\d+(?:\.\d+)*)\]/;
const RE_SEPARADOR = /organi[sz]er|separator|separador|^\s*[-=_~|*]{3,}|[-=_~]{5,}\s*$/i;

/**
 * Si el título es un separador, devuelve { codigo, nombre }; si no, null.
 * `codigo` es la sección ("6.2.1") o null si el separador no está numerado.
 * @param {string} titulo
 */
export function parseSeparator(titulo) {
  const t = String(titulo ?? '').trim();
  const m = t.match(RE_CODIGO);
  if (m && /organi[sz]er|separator|separador/i.test(t)) return { codigo: m[1], nombre: t };
  if (RE_SEPARADOR.test(t)) return { codigo: m ? m[1] : null, nombre: t };
  return null;
}

/** Compara códigos de sección numéricamente ("6.10" > "6.2", "6" < "6.1"). */
export function compareSection(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? -1;
    const y = pb[i] ?? -1;
    if (x !== y) return x - y;
  }
  return 0;
}

/**
 * Etiqueta cada mod con la sección del último separador numerado que lo precede.
 * @param {{ id: string, titulo: string }[]} items  en el orden de la colección
 * @returns {{ mods: { id: string, titulo: string, pos: number, seccion: string|null }[],
 *             separadores: { pos: number, codigo: string|null, nombre: string }[] }}
 *   `pos` es la posición 1-based dentro de la colección completa.
 */
export function labelCollection(items) {
  const mods = [];
  const separadores = [];
  let seccion = null;
  items.forEach((it, i) => {
    const sep = parseSeparator(it.titulo);
    if (sep) {
      separadores.push({ pos: i + 1, ...sep });
      if (sep.codigo) seccion = sep.codigo;
    } else {
      mods.push({ id: it.id, titulo: it.titulo, pos: i + 1, seccion });
    }
  });
  return { mods, separadores };
}

/**
 * Cruza varias colecciones etiquetadas.
 * - `mods`: por mod, en qué colecciones aparece, su posición relativa (0–1) y sección.
 * - `conflictosSeccion`: mods que distintas colecciones ponen en secciones de primer nivel diferentes.
 * - `concordancia`: por par de colecciones, cuántos pares de mods comunes van en el mismo orden.
 * - `contradicciones`: pares (A, B) que unas colecciones ponen A<B y otras B<A.
 * @param {{ id: string, mods: { id: string, titulo: string, pos: number, seccion: string|null }[] }[]} colecciones
 */
export function crossCollections(colecciones) {
  const porMod = new Map();
  const rango = new Map(); // coleccion -> Map(modId -> índice)
  for (const col of colecciones) {
    const r = new Map();
    col.mods.forEach((m, i) => {
      r.set(m.id, i);
      if (!porMod.has(m.id)) porMod.set(m.id, { id: m.id, titulo: m.titulo, apariciones: [] });
      porMod.get(m.id).apariciones.push({
        coleccion: col.id,
        indice: i + 1,
        relativo: col.mods.length > 1 ? Math.round((i / (col.mods.length - 1)) * 1000) / 1000 : 0,
        seccion: m.seccion,
      });
    });
    rango.set(col.id, r);
  }

  const mods = [...porMod.values()].sort((a, b) => b.apariciones.length - a.apariciones.length || a.id.localeCompare(b.id));

  const conflictosSeccion = mods
    .filter((m) => new Set(m.apariciones.filter((a) => a.seccion).map((a) => a.seccion.split('.')[0])).size > 1)
    .map((m) => ({ id: m.id, titulo: m.titulo, secciones: m.apariciones.map((a) => ({ coleccion: a.coleccion, seccion: a.seccion })) }));

  const concordancia = [];
  const votos = new Map(); // "a|b" (a<b por id) -> { aPrimero, bPrimero }
  for (let x = 0; x < colecciones.length; x++) {
    for (let y = x + 1; y < colecciones.length; y++) {
      const rx = rango.get(colecciones[x].id);
      const ry = rango.get(colecciones[y].id);
      const comunes = [...rx.keys()].filter((id) => ry.has(id));
      let iguales = 0;
      let total = 0;
      for (let i = 0; i < comunes.length; i++) {
        for (let j = i + 1; j < comunes.length; j++) {
          total++;
          if (Math.sign(rx.get(comunes[i]) - rx.get(comunes[j])) === Math.sign(ry.get(comunes[i]) - ry.get(comunes[j]))) iguales++;
        }
      }
      concordancia.push({
        a: colecciones[x].id,
        b: colecciones[y].id,
        comunes: comunes.length,
        acuerdo: total ? Math.round((iguales / total) * 1000) / 1000 : null,
      });
    }
  }
  for (const col of colecciones) {
    const ids = col.mods.map((m) => m.id);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = ids[i] < ids[j] ? [ids[i], ids[j]] : [ids[j], ids[i]];
        const k = `${a}|${b}`;
        if (!votos.has(k)) votos.set(k, { aPrimero: [], bPrimero: [] });
        (ids[i] === a ? votos.get(k).aPrimero : votos.get(k).bPrimero).push(col.id);
      }
    }
  }
  const titulo = (id) => porMod.get(id).titulo;
  const contradicciones = [...votos.entries()]
    .filter(([, v]) => v.aPrimero.length && v.bPrimero.length)
    .map(([k, v]) => {
      const [a, b] = k.split('|');
      return { a: titulo(a), b: titulo(b), aAntes: v.aPrimero, bAntes: v.bPrimero };
    })
    .sort((p, q) => q.aAntes.length + q.bAntes.length - (p.aAntes.length + p.bAntes.length) || p.a.localeCompare(q.a) || p.b.localeCompare(q.b));

  return { mods, conflictosSeccion, concordancia, contradicciones };
}

/**
 * Extrae la lista de mods (líneas terminadas en .mod) del primer mensaje de un hilo de
 * discusión de Steam (HTML), en orden y sin duplicados (sin distinguir mayúsculas).
 * @param {string} html
 * @returns {string[]}
 */
export function parseDiscussionCfg(html) {
  const h = String(html ?? '');
  const ini = h.indexOf('forum_op');
  const fin = ini >= 0 ? h.indexOf('commentthread_area', ini) : -1;
  const cuerpo = ini >= 0 ? h.slice(ini, fin > 0 ? fin : undefined) : h;
  const texto = cuerpo
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
  const vistos = new Set();
  const out = [];
  for (const linea of texto.split('\n')) {
    const l = linea.trim();
    if (!/\.mod$/i.test(l) || vistos.has(l.toLowerCase())) continue;
    vistos.add(l.toLowerCase());
    out.push(l);
  }
  return out;
}
