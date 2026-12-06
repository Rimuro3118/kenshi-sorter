/**
 * Conditions of secciones.json: nestable lists, no text expressions.
 *
 *   { "todos": [...], "alguno": [...], "ninguno": [...] }
 *     true when every "todos" item is true, at least one "alguno" item is true (if the list is
 *     present and not empty) and no "ninguno" item is true. Items are atoms or nested conditions.
 *
 * Atoms (one key each):
 *   { "registro": "T" }    the mod has at least one record of type T (new or edited)
 *   { "nuevo": "T" }       ... a record of type T created by the mod itself
 *   { "editado": "T" }     ... a record of type T that edits someone else's (base game or another mod)
 *   { "proporcion": { "tipo": "T", "min": 60 } }  records of T are at least 60 % of the weighted records
 *   { "tag": "Factions" }  Steam tag (from the mod's .info file; works offline)
 *   { "titulo": "word" }   whole word in the title
 *   { "texto": "word" }    whole word in the title or the description
 *   { "archivo": "*.dll" } a file of the mod folder matches (*.ext, dir/** or substring)
 *   { "dependencias": true } the mod declares requirements
 *   { "registros": true }  the mod has records at all
 */

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole-word, case-insensitive matcher for lowercase text. */
export const regexPalabra = (palabra) => new RegExp(`(^|[^a-z0-9])${escapar(String(palabra).toLowerCase())}([^a-z0-9]|$)`);

/** Matcher for a folder file path (lowercase, "/" separators). */
export function patronArchivo(p) {
  const pat = String(p).toLowerCase();
  if (pat.startsWith('*.')) return (f) => f.endsWith(pat.slice(1));
  if (pat.endsWith('/**')) {
    const dir = pat.slice(0, -3);
    return (f) => f.startsWith(dir + '/') || f.includes('/' + dir + '/');
  }
  return (f) => f.includes(pat);
}

const LISTAS = ['todos', 'alguno', 'ninguno'];
const TIPO = /^[A-Z0-9_]+$/;

/**
 * Validates and compiles a condition. Throws a clear error, with `donde` in the message.
 * @returns {object} compiled tree for evaluar()
 */
export function compilarCondicion(c, donde = 'condición') {
  if (typeof c === 'string') throw new Error(`${donde}: las condiciones no admiten expresiones de texto ("${c}"); usa { "todos": [...], "alguno": [...], "ninguno": [...] }`);
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error(`${donde}: se esperaba un objeto`);
  const claves = Object.keys(c);
  if (claves.every((k) => LISTAS.includes(k))) {
    const nodo = {};
    for (const k of LISTAS) {
      if (!(k in c)) continue;
      if (!Array.isArray(c[k])) throw new Error(`${donde}: "${k}" debe ser una lista`);
      nodo[k] = c[k].map((h, i) => compilarCondicion(h, `${donde} > ${k}[${i}]`));
    }
    return { op: 'lista', ...nodo };
  }
  if (claves.length !== 1) throw new Error(`${donde}: un átomo tiene una sola clave (${JSON.stringify(c)})`);
  const [clave] = claves;
  const v = c[clave];
  const tipo = (t) => {
    if (typeof t !== 'string' || !TIPO.test(t)) throw new Error(`${donde}: tipo de registro inválido ${JSON.stringify(t)} (va en MAYÚSCULAS)`);
    return t;
  };
  switch (clave) {
    case 'registro':
    case 'nuevo':
    case 'editado':
      return { op: clave, tipo: tipo(v) };
    case 'proporcion':
      if (!v || typeof v.min !== 'number' || v.min < 0 || v.min > 100) throw new Error(`${donde}: "proporcion" necesita { "tipo", "min" entre 0 y 100 }`);
      return { op: 'proporcion', tipo: tipo(v.tipo), min: v.min / 100 };
    case 'tag':
      return { op: 'tag', valor: String(v).toLowerCase() };
    case 'titulo':
    case 'texto':
      return { op: clave, re: regexPalabra(v) };
    case 'archivo':
      return { op: 'archivo', test: patronArchivo(v) };
    case 'dependencias':
    case 'registros':
      if (v !== true) throw new Error(`${donde}: "${clave}" solo admite true (usa "ninguno" para negarlo)`);
      return { op: clave };
    default:
      throw new Error(`${donde}: átomo desconocido "${clave}"`);
  }
}

/**
 * Evaluates a compiled condition.
 * @param {object} ctx  { porTipo:{T:{nuevos,editados}}, pesoTipo(T), totalPonderado, tags[], titulo, desc, archivos[], dependencias }
 */
export function evaluar(n, ctx) {
  switch (n.op) {
    case 'lista':
      return (
        (n.todos || []).every((h) => evaluar(h, ctx)) &&
        (!n.alguno || !n.alguno.length || n.alguno.some((h) => evaluar(h, ctx))) &&
        !(n.ninguno || []).some((h) => evaluar(h, ctx))
      );
    case 'registro': {
      const t = ctx.porTipo[n.tipo];
      return !!t && t.nuevos + t.editados > 0;
    }
    case 'nuevo':
      return (ctx.porTipo[n.tipo]?.nuevos || 0) > 0;
    case 'editado':
      return (ctx.porTipo[n.tipo]?.editados || 0) > 0;
    case 'proporcion': {
      const t = ctx.porTipo[n.tipo];
      return ctx.totalPonderado > 0 && !!t && (ctx.pesoTipo(n.tipo) * (t.nuevos + t.editados)) / ctx.totalPonderado >= n.min;
    }
    case 'tag':
      return ctx.tags.includes(n.valor);
    case 'titulo':
      return n.re.test(ctx.titulo);
    case 'texto':
      return n.re.test(ctx.titulo) || n.re.test(ctx.desc);
    case 'archivo':
      return ctx.archivos.some(n.test);
    case 'dependencias':
      return ctx.dependencias > 0;
    case 'registros':
      return ctx.totalPonderado > 0;
    default:
      throw new Error(`operación desconocida ${n.op}`);
  }
}
