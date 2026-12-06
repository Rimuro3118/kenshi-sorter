/**
 * Synthetic .mod writer for tests (v16 / v17). Produces the exact layout src/parser.js reads, so
 * fixtures are generated instead of shipping third-party binaries in the repository.
 *
 * escribirMod({
 *   version: 16 | 17, versionMod, autor, descripcion, dependencias: [], referencias: [],
 *   extraV17: Buffer (default: int32 1 + 6 zero bytes, the shape observed in real files),
 *   ultimoId,
 *   registros: [{ tipo: 'RACE' | number, idNum, nombre, stringID, flags,
 *                 bool: {}, float: {}, int: {}, vec3: {k:[x,y,z]}, quat: {k:[w,x,y,z]},
 *                 string: {}, file: {}, refs: { seccion: [[refId, a, b, c], ...] },
 *                 instancias: [{ id, ref, estados: [] }] }]
 * }) -> Buffer
 */
import { TIPOS } from '../../src/parser.js';

const NUM_TIPO = Object.fromEntries(Object.entries(TIPOS).map(([n, t]) => [t, Number(n)]));

class Escritor {
  constructor() {
    this.partes = [];
  }
  i32(v) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    this.partes.push(b);
  }
  f32(v) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    this.partes.push(b);
  }
  bool(v) {
    this.partes.push(Buffer.from([v ? 1 : 0]));
  }
  texto(s) {
    const b = Buffer.from(String(s ?? ''), 'utf8');
    this.i32(b.length);
    this.partes.push(b);
  }
  bytes(b) {
    this.partes.push(Buffer.from(b));
  }
  buffer() {
    return Buffer.concat(this.partes);
  }
}

function escribirRegistro(w, r, i) {
  w.i32(0); // legacy id
  w.i32(typeof r.tipo === 'number' ? r.tipo : NUM_TIPO[r.tipo] ?? 4);
  w.i32(r.idNum ?? i + 1);
  w.texto(r.nombre ?? `registro ${i}`);
  w.texto(r.stringID ?? `${i + 1}-test.mod`);
  w.i32(r.flags ?? 0);
  const pares = (obj) => Object.entries(obj || {});
  w.i32(pares(r.bool).length);
  for (const [k, v] of pares(r.bool)) { w.texto(k); w.bool(v); }
  w.i32(pares(r.float).length);
  for (const [k, v] of pares(r.float)) { w.texto(k); w.f32(v); }
  w.i32(pares(r.int).length);
  for (const [k, v] of pares(r.int)) { w.texto(k); w.i32(v); }
  w.i32(pares(r.vec3).length);
  for (const [k, v] of pares(r.vec3)) { w.texto(k); v.forEach((x) => w.f32(x)); }
  w.i32(pares(r.quat).length);
  for (const [k, v] of pares(r.quat)) { w.texto(k); v.forEach((x) => w.f32(x)); }
  w.i32(pares(r.string).length);
  for (const [k, v] of pares(r.string)) { w.texto(k); w.texto(v); }
  w.i32(pares(r.file).length);
  for (const [k, v] of pares(r.file)) { w.texto(k); w.texto(v); }
  w.i32(pares(r.refs).length);
  for (const [seccion, lista] of pares(r.refs)) {
    w.texto(seccion);
    w.i32(lista.length);
    for (const [id, a = 1, b = 0, c = 0] of lista) { w.texto(id); w.i32(a); w.i32(b); w.i32(c); }
  }
  const inst = r.instancias || [];
  w.i32(inst.length);
  for (const x of inst) {
    w.texto(x.id ?? 'inst');
    w.texto(x.ref ?? '');
    for (let k = 0; k < 7; k++) w.f32((x.pos || [])[k] ?? 0);
    w.i32((x.estados || []).length);
    for (const e of x.estados || []) w.texto(e);
  }
}

export function escribirMod(def = {}) {
  const version = def.version ?? 16;
  const cab = new Escritor();
  cab.i32(def.versionMod ?? 1);
  cab.texto(def.autor ?? 'tester');
  cab.texto(def.descripcion ?? '');
  cab.texto((def.dependencias || []).join(','));
  cab.texto((def.referencias || []).join(','));
  if (version === 17) cab.bytes(def.extraV17 ?? Buffer.from('01000000000000000000', 'hex'));
  const cabecera = cab.buffer();

  const w = new Escritor();
  w.i32(version);
  if (version === 17) w.i32(cabecera.length);
  w.bytes(cabecera);
  const regs = def.registros || [];
  w.i32(def.ultimoId ?? regs.length);
  w.i32(regs.length);
  regs.forEach((r, i) => escribirRegistro(w, r, i));
  return w.buffer();
}

/** n records of a type with the given origin file: "<k>-<origen>". */
export function registros(tipo, origen, n = 1, extra = {}) {
  return Array.from({ length: n }, (_, k) => ({ tipo, nombre: `${tipo} ${k}`, stringID: `${k + 1}-${origen}`, ...extra }));
}
