/**
 * Classifier input ("signals") of one mod: records by type, title, tags, description and the files
 * of its folder. Everything comes from disk: works offline (Steam tags are in the mod's .info).
 */
import fs from 'node:fs';
import path from 'node:path';
import { clasificarOrigenes } from './parser.js';

/** Extensions that say nothing about the content. */
const ARCHIVOS_NEUTROS = new Set(['.mod', '.img', '.info', '.txt', '.md', '.png', '.jpg']);

const desescapar = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Parses a Kenshi .info file (XML written by the game's uploader). Pure; never throws. */
export function parsearInfo(xml) {
  const texto = String(xml || '');
  const campo = (n) => {
    const m = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(texto);
    return m ? desescapar(m[1].trim()) : null;
  };
  const bloqueTags = /<tags>([\s\S]*?)<\/tags>/.exec(texto);
  const tags = bloqueTags ? [...bloqueTags[1].matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => desescapar(m[1].trim())).filter(Boolean) : [];
  const id = campo('id');
  return { workshopId: id && /^\d+$/.test(id) && id !== '0' ? id : null, titulo: campo('title'), tags };
}

/** Reads the .info next to a .mod ("_Name.info" or "Name.info"). Missing => null. */
export function leerInfo(rutaMod) {
  const dir = path.dirname(rutaMod);
  const nombre = path.basename(rutaMod, path.extname(rutaMod));
  for (const f of [`_${nombre}.info`, `${nombre}.info`]) {
    try {
      return parsearInfo(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      // try the next name
    }
  }
  return null;
}

/**
 * Files of the mod folder, relative, lowercase, "/" separators, without neutral extensions.
 * Mods that live directly in <Kenshi>/data (no own folder) get an empty list.
 */
export function listarArchivosMod(rutaMod, { maximo = 5000 } = {}) {
  const raiz = path.dirname(rutaMod);
  if (path.basename(raiz).toLowerCase() === 'data') return [];
  const out = [];
  const recorrer = (d) => {
    let entradas;
    try {
      entradas = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      if (out.length >= maximo) return;
      const completo = path.join(d, e.name);
      if (e.isDirectory()) recorrer(completo);
      else if (!ARCHIVOS_NEUTROS.has(path.extname(e.name).toLowerCase())) out.push(path.relative(raiz, completo).split(path.sep).join('/').toLowerCase());
    }
  };
  recorrer(raiz);
  return out.sort();
}

/**
 * Builds the signals of a read mod (pure).
 * @param {{ archivo:string, workshopId?:string|null, estado:string, datos?:object }} leido  from leerMods
 * @param {Set<string>} base
 * @param {{ info?: {workshopId,titulo,tags}|null, archivos?: string[], workshop?: {description,tags}|null,
 *           instalados?: Set<string> }} [extra]  instalados: lowercase file names, to spot merged-in content
 *   workshop: cached Workshop details (description replaces the shorter .mod header one; tags add)
 */
export function construirSenales(leido, base, extra = {}) {
  const info = extra.info || {};
  const porTipo = {};
  let total = 0;
  let dependencias = [];
  let descripcion = '';
  // Records that edit someone else's object carry only the fields they change, so their field and
  // list names say what the mod does ("vendor money" on squads). New records carry every field.
  const editados = [];
  if (leido.estado === 'ok' && leido.datos) {
    dependencias = leido.datos.cabecera.dependencias;
    // Records from a mod that is neither installed, base nor a declared requirement were merged in
    // by the author (e.g. Arachnids carries "leviathan armour.mod"): they are this mod's own content.
    const deps = new Set(dependencias.map((d) => d.toLowerCase()));
    const fusionados = new Set(extra.instalados ? leido.datos.registros.map((r) => r.origen)
      .filter((x) => x && x !== leido.archivo.toLowerCase() && !base.has(x) && !extra.instalados.has(x) && !deps.has(x)) : []);
    const o = clasificarOrigenes(leido.datos, leido.archivo, base, fusionados);
    for (const [t, v] of Object.entries(o.porTipo)) porTipo[t] = { nuevos: v.nuevos, editados: v.vanilla + v.otros };
    total = o.total;
    descripcion = leido.datos.cabecera.descripcion || '';
    const propio = leido.archivo.toLowerCase();
    for (const r of leido.datos.registros) {
      if (!r.origen || r.origen === propio || fusionados.has(r.origen)) continue;
      editados.push({ tipo: r.tipo, campos: [...new Set((r.campos || []).map((c) => c[1]))], refs: [...new Set((r.referencias || []).map((x) => x[0]))] });
    }
  }
  if (extra.workshop?.description) descripcion = extra.workshop.description;
  return {
    archivo: leido.archivo,
    workshopId: leido.workshopId || info.workshopId || null,
    titulo: info.titulo || leido.archivo.replace(/\.mod$/i, ''),
    descripcion,
    tags: [...new Set([...(info.tags || []), ...(extra.workshop?.tags || [])])],
    archivos: extra.archivos || [],
    dependencias,
    registros: { total, porTipo },
    editados,
  };
}
