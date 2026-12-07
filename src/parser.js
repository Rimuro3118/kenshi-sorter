/**
 * Reader for Kenshi .mod / .base files, versions 16 and 17. Pure functions over a Buffer,
 * plus one I/O wrapper (leerArchivoMod).
 *
 * CONFIRMED layout (checked against the installed Workshop mods and the base game files):
 *   int32 fileVersion (16 | 17)
 *   v17 only: int32 headerLen — the header below is exactly headerLen bytes long
 *   header: int32 modVersion, str author, str description, str dependencies (comma-separated),
 *           str references (comma-separated), [v17: extra bytes, see leerExtraCabeceraV17]
 *   int32 lastId, int32 recordCount, then each record:
 *     int32 legacyId, int32 type, int32 idNumber, str name, str stringID, int32 flags,
 *     bool / float / int / vec3 / quat / string / file properties (count + key/value pairs),
 *     reference sections (count; name + count; refId + 3 int32 each),
 *     instances (count; str id, str ref, 7 float32, int32 n + n str states)
 *   A correct parse ends exactly at the end of the file (bytesSobrantes === 0).
 * "str" = int32 length + bytes. Everything is little-endian.
 *
 * NOT CONFIRMED parts are isolated in the functions marked "NO CONFIRMADO" below; they return
 * the raw data and nothing else depends on their meaning.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Bump when the output shape changes: invalidates every cache entry. */
export const FORMATO_PARSER = 3; // 3: types 110-112, instance list

/** Long strings are stored as a fingerprint: equal text => equal fingerprint, so conflicts still compare. */
export const MAX_TEXTO = 512;

// Kenshi item-type enum (community FCS tools). Unknown numbers fall back to TYPE_<n>.
export const TIPOS = {
  0: 'BUILDING', 1: 'CHARACTER', 2: 'WEAPON', 3: 'ARMOUR', 4: 'ITEM',
  5: 'ANIMAL_ANIMATION', 6: 'ATTACHMENT', 7: 'RACE', 9: 'NATURE', 10: 'FACTION',
  13: 'TOWN', 16: 'LOCATIONAL_DAMAGE', 17: 'COMBAT_TECHNIQUE', 18: 'DIALOGUE',
  19: 'DIALOGUE_LINE', 21: 'RESEARCH', 22: 'AI_TASK', 24: 'ANIMATION', 25: 'STATS',
  26: 'PERSONALITY', 27: 'CONSTANTS', 28: 'BIOMES', 29: 'BUILDING_PART',
  30: 'INSTANCE_COLLECTION', 31: 'DIALOG_ACTION', 32: 'TEMPORARY_INFO', 33: 'MOD_FILENAME',
  34: 'PLATOON', 35: 'GAMESTATE_BUILDING', 36: 'GAMESTATE_CHARACTER', 37: 'GAMESTATE_FACTION',
  38: 'GAMESTATE_TOWN_INSTANCE_LIST', 39: 'STATE', 40: 'SAVED_STATE', 41: 'INVENTORY_STATE',
  42: 'INVENTORY_ITEM_STATE', 43: 'REPEATABLE_BUILDING_PART_SLOT', 44: 'MATERIAL_SPEC',
  45: 'MATERIAL_SPECS_COLLECTION', 46: 'CONTAINER', 47: 'MATERIAL_SPECS_CLOTHING',
  49: 'VENDOR_LIST', 50: 'MATERIAL_SPECS_WEAPON', 51: 'WEAPON_MANUFACTURER', 52: 'SQUAD_TEMPLATE',
  53: 'ROAD', 55: 'COLOR_DATA', 56: 'CAMERA', 57: 'MEDICAL_STATE', 59: 'FOLIAGE_LAYER',
  60: 'FOLIAGE_MESH', 61: 'GRASS', 62: 'BUILDING_FUNCTIONALITY', 63: 'DAY_SCHEDULE',
  64: 'NEW_GAME_STARTOFF', 66: 'CHARACTER_APPEARANCE', 67: 'GAMESTATE_AI', 68: 'WILDLIFE_BIRDS',
  69: 'MAP_FEATURES', 70: 'DIPLOMATIC_ASSAULTS', 71: 'SINGLE_DIPLOMATIC_ASSAULT', 72: 'AI_PACKAGE',
  73: 'DIALOGUE_PACKAGE', 74: 'GUN_DATA', 76: 'ANIMAL_CHARACTER', 77: 'UNIQUE_SQUAD_TEMPLATE',
  78: 'FACTION_TEMPLATE', 80: 'WEATHER', 81: 'SEASON', 82: 'EFFECT', 83: 'ITEM_PLACEMENT_GROUP',
  84: 'WORD_SWAPS', 86: 'NEST_ITEM', 87: 'CHARACTER_PHYSICS_ATTACHMENT', 88: 'LIGHT', 89: 'HEAD',
  92: 'FOLIAGE_BUILDING', 93: 'FACTION_CAMPAIGN', 94: 'GAMESTATE_TOWN', 95: 'BIOME_GROUP',
  96: 'EFFECT_FOG_VOLUME', 97: 'FARM_DATA', 98: 'FARM_PART', 99: 'ENVIRONMENT_RESOURCES',
  100: 'RACE_GROUP', 101: 'ARTIFACTS', 102: 'MAP_ITEM', 103: 'BUILDINGS_SWAP', 104: 'ITEMS_CULTURE',
  105: 'ANIMATION_EVENT', 107: 'CROSSBOW',
  // 110-112 are not in older type lists. Deduced from the base game data (phase 5):
  //   110: records like "Player is enemy of Shek Kingdom", field "player involvement", lists "NPC is".
  //   111 (NO CONFIRMADO): "Human Left Arm Stump"... with HP, weight, ingredients: limb replacements.
  //   112 (NO CONFIRMADO): "base animations" with "male animation" / "female animation" files.
  //   109 stays unnamed ("Auto Mine", "Battery Bank", "Campfire": needs power, emitter...).
  110: 'WORLD_EVENT_STATE', 111: 'LIMB_REPLACEMENT', 112: 'ANIMATION_FILE',
};

export class ErrorFormato extends Error {
  constructor(mensaje, offset) {
    super(`${mensaje} (byte ${offset})`);
    this.name = 'ErrorFormato';
    this.offset = offset;
  }
}

// ---------------------------------------------------------------------------------------------
// NO CONFIRMADO — isolated readings. Callers keep the raw values; nothing interprets them.
// ---------------------------------------------------------------------------------------------

/**
 * NO CONFIRMADO: bytes between the references string and the end of a v17 header.
 * Observed: 9 or 10 bytes; the first int32 varies per mod (1, 2, 5, 9, 1623, 35320) and the rest
 * were zeros in every file checked. Meaning unknown (possibly a save counter). Kept raw.
 */
export function leerExtraCabeceraV17(bytes) {
  return {
    hex: Buffer.from(bytes).toString('hex'),
    primerEntero: bytes.length >= 4 ? Buffer.from(bytes).readInt32LE(0) : null,
  };
}

/**
 * NO CONFIRMADO: the record flags int32. Community tools mask it with 0x7FFFFFFF and use bits for
 * "changed / new / deleted" states, but the exact bits are not verified. Returned raw.
 */
export function leerFlags(valor) {
  return valor;
}

/**
 * NO CONFIRMADO: the three int32 that follow each reference id. In shop lists the first one
 * behaves like a quantity; the meaning of the other two is unknown. Returned raw as [a, b, c].
 */
export function leerDatosReferencia(a, b, c) {
  return [a, b, c];
}

/**
 * NO CONFIRMADO: text encoding. The FCS is assumed to write UTF-8, but older tools may have written
 * Windows-1252 (accents of translations: "ñ", "é" as single bytes). Strategy, per FILE:
 *   1. decode every string as strict UTF-8;
 *   2. if any string is not valid UTF-8, re-read the whole file as Windows-1252 and say so
 *      (`codificacion: 'windows-1252'`). Pure-ASCII strings are identical in both encodings.
 */
const UTF8_ESTRICTO = new TextDecoder('utf-8', { fatal: true });
const WINDOWS_1252 = new TextDecoder('windows-1252');
export const CODIFICACIONES = ['utf-8', 'windows-1252'];

export class TextoNoUtf8 extends Error {}

export function decodificarTexto(buffer, inicio, fin, codificacion = 'utf-8') {
  let ascii = true;
  for (let i = inicio; i < fin; i++) {
    if (buffer[i] >= 0x80) {
      ascii = false;
      break;
    }
  }
  if (ascii) return buffer.toString('latin1', inicio, fin);
  const trozo = buffer.subarray(inicio, fin);
  if (codificacion === 'windows-1252') return WINDOWS_1252.decode(trozo);
  try {
    return UTF8_ESTRICTO.decode(trozo);
  } catch {
    throw new TextoNoUtf8(`texto no UTF-8 en el byte ${inicio}`);
  }
}

// ---------------------------------------------------------------------------------------------

/** Origin file of a stringID "<n>-<file>" (lowercase), or '' when it has no origin part. */
export function origenDe(stringID) {
  const m = /^\d+-(.+)$/.exec(String(stringID || ''));
  return m ? m[1].trim().toLowerCase() : '';
}

/** Comma-separated header list -> clean array (keeps the original case). */
export function listaCabecera(texto) {
  return String(texto || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function huellaTexto(s) {
  return `sha256:${crypto.createHash('sha256').update(s).digest('hex').slice(0, 16)}:${s.length}`;
}

/**
 * Parses a .mod / .base buffer. Text is read as UTF-8; if the file has any string that is not valid
 * UTF-8, the whole file is read again as Windows-1252 (see decodificarTexto).
 * @param {Buffer} buffer
 * @param {{ campos?: boolean }} [opciones] campos:false skips storing properties (faster, for base files)
 * @returns {{ formato:number, version:number, codificacion:'utf-8'|'windows-1252', cabecera:object,
 *             ultimoId:number, registros:object[], bytesSobrantes:number }}
 * @throws {ErrorFormato} when the data does not follow the format
 */
export function leerModBuffer(buffer, opciones = {}) {
  try {
    return leerConCodificacion(buffer, opciones, 'utf-8');
  } catch (err) {
    if (!(err instanceof TextoNoUtf8)) throw err;
    return leerConCodificacion(buffer, opciones, 'windows-1252');
  }
}

function leerConCodificacion(buffer, opciones, codificacion) {
  const guardarCampos = opciones.campos !== false;
  let o = 0;
  const necesita = (n) => {
    if (n < 0 || o + n > buffer.length) throw new ErrorFormato(`fin de archivo inesperado (faltan ${n} bytes)`, o);
  };
  const i32 = () => { necesita(4); const v = buffer.readInt32LE(o); o += 4; return v; };
  const f32 = () => { necesita(4); const v = buffer.readFloatLE(o); o += 4; return v; };
  const bool = () => { necesita(1); const v = buffer[o] !== 0; o += 1; return v; };
  const cuenta = (que) => {
    const n = i32();
    if (n < 0 || n > buffer.length) throw new ErrorFormato(`cantidad imposible de ${que}: ${n}`, o - 4);
    return n;
  };
  const texto = () => {
    const n = i32();
    if (n <= 0) return '';
    necesita(n);
    const s = decodificarTexto(buffer, o, o + n, codificacion);
    o += n;
    return s;
  };

  const version = i32();
  if (version !== 16 && version !== 17) throw new ErrorFormato(`versión de archivo no soportada: ${version}`, 0);

  let finCabecera = null;
  if (version === 17) {
    const largo = i32();
    necesita(largo);
    finCabecera = o + largo;
  }
  const cabecera = {
    versionMod: i32(),
    autor: texto(),
    descripcion: texto(),
    dependencias: listaCabecera(texto()),
    referencias: listaCabecera(texto()),
    extraV17: null,
  };
  if (finCabecera !== null) {
    if (o > finCabecera) throw new ErrorFormato('la cabecera v17 es más larga que headerLen', o);
    cabecera.extraV17 = leerExtraCabeceraV17(buffer.subarray(o, finCabecera));
    o = finCabecera;
  }

  const ultimoId = i32();
  const total = cuenta('registros');
  const registros = [];

  for (let i = 0; i < total; i++) {
    i32(); // legacy id
    const tipoNum = i32();
    const idNum = i32();
    const nombre = texto();
    const stringID = texto();
    const flags = leerFlags(i32());
    const campos = [];
    const add = (clase, clave, valor) => {
      if (guardarCampos) campos.push([clase, clave, valor]);
    };

    for (let n = cuenta('bool'); n > 0; n--) add('bool', texto(), bool());
    for (let n = cuenta('float'); n > 0; n--) add('float', texto(), f32());
    for (let n = cuenta('int'); n > 0; n--) add('int', texto(), i32());
    for (let n = cuenta('vec3'); n > 0; n--) { const k = texto(); add('vec3', k, [f32(), f32(), f32()]); }
    for (let n = cuenta('quat'); n > 0; n--) { const k = texto(); add('quat', k, [f32(), f32(), f32(), f32()]); }
    for (let n = cuenta('string'); n > 0; n--) {
      const k = texto();
      const v = texto();
      add('string', k, v.length > MAX_TEXTO ? huellaTexto(v) : v);
    }
    for (let n = cuenta('file'); n > 0; n--) { const k = texto(); add('file', k, texto()); }

    const referencias = [];
    for (let s = cuenta('secciones de referencias'); s > 0; s--) {
      const seccion = texto();
      for (let r = cuenta('referencias'); r > 0; r--) {
        const refId = texto();
        referencias.push([seccion, refId, ...leerDatosReferencia(i32(), i32(), i32())]);
      }
    }

    // Instances (e.g. buildings placed in a town). With campos: [id, target, fingerprint of
    // position + rotation + states], enough to compare two mods placing the same instance.
    let instancias = 0;
    const listaInstancias = [];
    for (let n = cuenta('instancias'); n > 0; n--) {
      const idInst = texto();
      const destino = texto();
      necesita(28);
      const pos = buffer.subarray(o, o + 28);
      o += 28; // position (3 float32) + rotation (4 float32)
      const estados = [];
      for (let st = cuenta('estados'); st > 0; st--) estados.push(texto());
      if (guardarCampos) listaInstancias.push([idInst, destino, crypto.createHash('sha256').update(pos).update(estados.join('|')).digest('hex').slice(0, 12)]);
      instancias++;
    }

    registros.push({
      tipo: TIPOS[tipoNum] || `TYPE_${tipoNum}`,
      tipoNum,
      idNum,
      nombre,
      stringID,
      origen: origenDe(stringID),
      flags,
      ...(guardarCampos ? { campos, referencias, listaInstancias } : { referencias: referencias.map((r) => [r[0], r[1]]) }),
      instancias,
    });
  }

  return { formato: FORMATO_PARSER, version, codificacion, cabecera, ultimoId, registros, bytesSobrantes: buffer.length - o };
}

/** I/O wrapper. Returns { ok:true, datos } or { ok:false, error } — never throws for a bad file. */
export function leerArchivoMod(ruta, opciones) {
  let buffer;
  try {
    buffer = fs.readFileSync(ruta);
  } catch (err) {
    return { ok: false, error: `no se pudo leer ${path.basename(ruta)}: ${err.code || err.message}` };
  }
  try {
    return { ok: true, datos: leerModBuffer(buffer, opciones) };
  } catch (err) {
    return { ok: false, error: `${path.basename(ruta)}: ${err.message}` };
  }
}

/**
 * Splits a parsed mod's records and references by origin.
 * @param {object} datos  result of leerModBuffer
 * @param {string} archivo  this mod's file name (e.g. "Stolzy.mod")
 * @param {Set<string>} base  origin files of the base game (lowercase), see base.js
 * @returns {{ total:number, nuevos:number, edicionesVanilla:number, edicionesOtros:Record<string,number>,
 *             sinOrigen:number, porTipo:Record<string,{nuevos:number, vanilla:number, otros:number}>,
 *             referenciasExternas:Record<string,number>, referenciasAEditados:Record<string,number>,
 *             referenciasVanilla:number }}
 */
export function clasificarOrigenes(datos, archivo, base = new Set(), propiosExtra = new Set()) {
  const propio = String(archivo).toLowerCase();
  const out = {
    total: 0, nuevos: 0, edicionesVanilla: 0, edicionesOtros: {}, sinOrigen: 0, porTipo: {},
    referenciasExternas: {}, referenciasAEditados: {}, referenciasVanilla: 0,
  };
  const presentes = new Set(); // every stringID this file carries

  for (const r of datos.registros) {
    out.total++;
    presentes.add(r.stringID.toLowerCase());
    const t = (out.porTipo[r.tipo] ||= { nuevos: 0, vanilla: 0, otros: 0 });
    if (!r.origen) {
      out.sinOrigen++;
      t.nuevos++; // no origin part: treated as the mod's own record
    } else if (r.origen === propio || propiosExtra.has(r.origen)) {
      out.nuevos++;
      t.nuevos++;
    } else if (base.has(r.origen)) {
      out.edicionesVanilla++;
      t.vanilla++;
    } else {
      out.edicionesOtros[r.origen] = (out.edicionesOtros[r.origen] || 0) + 1;
      t.otros++;
    }
  }

  // References: to objects this mod creates -> internal; to base objects -> vanilla; to another mod's
  // object that this file also carries (edited copy) -> referenciasAEditados, kept apart because
  // whether Kenshi needs the other mod for it is NOT CONFIRMED; otherwise -> external.
  for (const r of datos.registros) {
    for (const ref of r.referencias) {
      const id = String(ref[1]);
      const o = origenDe(id);
      if (!o || o === propio) continue;
      if (base.has(o)) out.referenciasVanilla++;
      else if (presentes.has(id.toLowerCase())) out.referenciasAEditados[o] = (out.referenciasAEditados[o] || 0) + 1;
      else out.referenciasExternas[o] = (out.referenciasExternas[o] || 0) + 1;
    }
  }
  return out;
}
