import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { huellaArchivo, compararHuellas, sha256 } from '../src/huella.js';
import { CacheMods } from '../src/cache.js';
import { obtenerBase, conjuntoBase, BASE_MINIMA } from '../src/base.js';
import { aJsonEstable, escribirJsonAtomico } from '../src/json.js';
import { listarMods } from '../src/rutas.js';
import { FORMATO_PARSER } from '../src/parser.js';
import { escribirMod, registros } from './helpers/generador-mod.js';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `ks-${p}-`));
const tocar = (ruta, ms) => fs.utimesSync(ruta, ms / 1000, ms / 1000);

test('huella: SHA-256 + tamaño + fecha; reutiliza el hash si tamaño y fecha no cambian', () => {
  const dir = tmp('huella');
  const ruta = path.join(dir, 'a.mod');
  fs.writeFileSync(ruta, 'uno');
  tocar(ruta, 1_700_000_000_000);
  const h = huellaArchivo(ruta);
  assert.deepEqual(h, { sha256: sha256(Buffer.from('uno')), tamano: 3, mtimeMs: 1_700_000_000_000 });
  assert.equal(huellaArchivo(ruta, { ...h, sha256: 'reutilizado' }).sha256, 'reutilizado');
  fs.writeFileSync(ruta, 'dos');
  tocar(ruta, 1_700_000_000_000);
  assert.equal(huellaArchivo(ruta, h).sha256, h.sha256, 'mismo tamaño y fecha: se confía en el índice');
  tocar(ruta, 1_700_000_001_000);
  assert.equal(huellaArchivo(ruta, h).sha256, sha256(Buffer.from('dos')), 'fecha distinta: se vuelve a calcular');
});

test('compararHuellas: nuevos, cambiados, quitados e iguales', () => {
  const a = { 'A.mod': { sha256: '1' }, 'B.mod': { sha256: '2' }, 'C.mod': { sha256: '3' } };
  const b = { 'A.mod': { sha256: '1' }, 'B.mod': { sha256: '9' }, 'D.mod': { sha256: '4' } };
  assert.deepEqual(compararHuellas(a, b), { nuevos: ['D.mod'], cambiados: ['B.mod'], quitados: ['C.mod'], iguales: ['A.mod'] });
});

test('caché: fallo, acierto, archivo modificado, entrada corrupta y cambio de formato', () => {
  const dir = tmp('cache');
  const ruta = path.join(dir, 'Mod.mod');
  fs.writeFileSync(ruta, escribirMod({ registros: registros('RACE', 'Mod.mod', 2) }));
  tocar(ruta, 1_700_000_000_000);
  const dirCache = path.join(dir, 'cache');

  let c = new CacheMods(dirCache);
  let r = c.leer(ruta);
  assert.equal(r.ok, true);
  assert.equal(r.desdeCache, false);
  c.guardar();

  c = new CacheMods(dirCache);
  r = c.leer(ruta);
  assert.equal(r.desdeCache, true);
  assert.equal(r.datos.registros.length, 2);

  fs.writeFileSync(ruta, escribirMod({ registros: registros('RACE', 'Mod.mod', 3) }));
  tocar(ruta, 1_700_000_005_000);
  r = c.leer(ruta);
  assert.equal(r.desdeCache, false, 'archivo cambiado => se vuelve a leer');
  assert.equal(r.datos.registros.length, 3);

  const entrada = c.rutaEntrada(r.huella.sha256, {});
  fs.writeFileSync(entrada, '{ roto');
  assert.equal(c.leer(ruta).desdeCache, false, 'entrada corrupta => se ignora y se reescribe');
  assert.equal(c.leer(ruta).desdeCache, true);

  fs.writeFileSync(entrada, JSON.stringify({ formato: FORMATO_PARSER - 1 }));
  assert.equal(c.leer(ruta).desdeCache, false, 'formato viejo => se ignora');

  assert.equal(c.leer(ruta, { campos: false }).desdeCache, false, 'la variante sin campos tiene su propia entrada');
  c.guardar();
  const indice = JSON.parse(fs.readFileSync(path.join(dirCache, 'indice.json'), 'utf8'));
  assert.deepEqual(Object.keys(indice), [path.resolve(ruta).toLowerCase()]);
  assert.deepEqual(fs.readdirSync(path.join(dirCache, 'mods')).filter((f) => f.endsWith('.tmp')), []);
});

test('caché: un archivo dañado devuelve error sin romper ni ensuciar la caché', () => {
  const dir = tmp('cache2');
  const ruta = path.join(dir, 'Roto.mod');
  fs.writeFileSync(ruta, Buffer.from([16, 0, 0, 0]));
  const c = new CacheMods(path.join(dir, 'cache'));
  const r = c.leer(ruta);
  assert.equal(r.ok, false);
  assert.match(r.error, /^Roto\.mod:/);
  assert.equal(fs.existsSync(path.join(dir, 'cache', 'mods')), false);
});

test('JSON estable: claves ordenadas, 2 espacios, salto final; escritura atómica', () => {
  assert.equal(aJsonEstable({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }), '{\n  "a": {\n    "c": [\n      3,\n      {\n        "y": 2,\n        "z": 1\n      }\n    ],\n    "d": 2\n  },\n  "b": 1\n}\n');
  const dir = tmp('json');
  escribirJsonAtomico(path.join(dir, 'x', 'a.json'), { b: 1, a: 2 });
  assert.equal(fs.readFileSync(path.join(dir, 'x', 'a.json'), 'utf8'), '{\n  "a": 2,\n  "b": 1\n}\n');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'x')), ['a.json']);
});

function juegoFalso() {
  const juego = tmp('juego');
  fs.mkdirSync(path.join(juego, 'data'));
  fs.writeFileSync(path.join(juego, 'data', 'gamedata.base'), escribirMod({ registros: [...registros('RACE', 'gamedata.base', 2), ...registros('HEAD', 'Ark Haircuts.mod', 2), ...registros('ITEM', 'gamedata.quack')] }));
  fs.writeFileSync(path.join(juego, 'data', 'Dialogue.mod'), escribirMod({ version: 17, registros: registros('DIALOGUE', 'Dialogue (11) (2).mod') }));
  fs.writeFileSync(path.join(juego, 'data', 'leeme.txt'), 'no es base');
  return juego;
}

test('base.json: se genera desde Kenshi/data con archivos y orígenes internos; solo se regenera si cambian', () => {
  const juego = juegoFalso();
  const ruta = path.join(juego, 'out', 'base.json');
  const b = obtenerBase(juego, { ruta });
  assert.equal(b.regenerado, true);
  assert.deepEqual(b.archivos.map((a) => a.nombre), ['Dialogue.mod', 'gamedata.base']);
  assert.deepEqual(b.origenes, ['ark haircuts.mod', 'dialogue (11) (2).mod', 'dialogue.mod', 'gamedata.base', 'gamedata.quack', 'newwworld.mod', 'rebirth.mod']);
  assert.deepEqual(b.errores, []);
  assert.equal(obtenerBase(juego, { ruta }).regenerado, false);

  const gd = path.join(juego, 'data', 'gamedata.base');
  tocar(gd, Date.now() + 10_000);
  assert.equal(obtenerBase(juego, { ruta }).regenerado, true, 'parche del juego => se regenera');
  assert.equal(conjuntoBase(b).has('ark haircuts.mod'), true);
});

test('base.json: con caché da lo mismo; sin carpeta data queda la base mínima; un archivo dañado se informa', () => {
  const juego = juegoFalso();
  const conCache = obtenerBase(juego, { cache: new CacheMods(path.join(juego, 'cache')) });
  assert.deepEqual(conCache.origenes, obtenerBase(juego).origenes);
  assert.deepEqual(obtenerBase(tmp('vacio')).origenes, [...BASE_MINIMA].sort());
  fs.writeFileSync(path.join(juego, 'data', 'roto.mod'), Buffer.from([17, 0, 0, 0]));
  const b = obtenerBase(juego);
  assert.equal(b.errores.length, 1);
  assert.ok(b.origenes.includes('roto.mod'), 'el archivo sigue siendo base aunque no se pueda leer');
});

test('listarMods: mods locales y de Workshop, ordenados, sin duplicados (gana la copia local)', () => {
  const juego = tmp('rutas');
  const ws = tmp('ws');
  for (const [dir, f] of [[path.join(juego, 'mods', 'Nexus'), 'b.mod'], [path.join(ws, '123'), 'A.mod'], [path.join(ws, '456'), 'B.mod'], [path.join(ws, '456'), 'leeme.txt']]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  const r = listarMods({ juego, workshop: ws });
  assert.deepEqual(r.map((m) => [m.archivo, m.origen, m.workshopId]), [['A.mod', 'workshop', '123'], ['b.mod', 'local', null]]);
});
