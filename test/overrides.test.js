import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leerOverrides, guardarOverrides, ponerOverride, fijarMod, overridePara, claveOverride } from '../src/overrides.js';

test('overrides.json: leer vacío, guardar limpio y ordenado, quitar', () => {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ov-')), 'overrides.json');
  assert.deepEqual(leerOverrides(ruta), { version: 1, mods: {} });
  fs.writeFileSync(ruta, '{ roto');
  assert.deepEqual(leerOverrides(ruta), { version: 1, mods: {} }, 'archivo dañado = sin overrides');
  let d = ponerOverride(leerOverrides(ruta), 'b.mod', { seccion: '7.1', antesDe: [], nota: '' });
  d = ponerOverride(d, '123', { despuesDe: ['X.mod'] });
  guardarOverrides(ruta, d);
  assert.equal(fs.readFileSync(ruta, 'utf8'), '{\n  "mods": {\n    "123": {\n      "despuesDe": [\n        "X.mod"\n      ]\n    },\n    "b.mod": {\n      "seccion": "7.1"\n    }\n  },\n  "version": 1\n}\n');
  guardarOverrides(ruta, ponerOverride(leerOverrides(ruta), '123', null));
  assert.deepEqual(Object.keys(leerOverrides(ruta).mods), ['b.mod']);
});

test('fijarMod guarda el vecino de arriba en ese momento (null si era el primero)', () => {
  const orden = ['A.mod', 'B.mod', 'C.mod'];
  let d = fijarMod({ mods: {} }, 'c.mod', 'C.mod', orden);
  assert.deepEqual(d.mods['c.mod'], { fijar: true, fijadoBajo: 'B.mod' });
  d = fijarMod(d, 'a.mod', 'a.mod', orden);
  assert.deepEqual(d.mods['a.mod'], { fijar: true, fijadoBajo: null });
  assert.throws(() => fijarMod(d, 'z', 'Z.mod', orden), /no está en el orden actual/);
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ov2-')), 'o.json');
  guardarOverrides(ruta, d);
  assert.deepEqual(leerOverrides(ruta).mods['a.mod'], { fijar: true, fijadoBajo: null }, 'el null se conserva al guardar');
});

test('clave y búsqueda: id de Workshop primero, luego nombre de archivo', () => {
  assert.equal(claveOverride({ workshopId: '55', archivo: 'A.mod' }), '55');
  assert.equal(claveOverride({ archivo: 'A.mod' }), 'a.mod');
  const d = { mods: { 55: { seccion: '1' }, 'b.mod': { seccion: '2' } } };
  assert.deepEqual(overridePara(d, { workshopId: '55', archivo: 'X.mod' }), { seccion: '1' });
  assert.deepEqual(overridePara(d, { workshopId: '99', archivo: 'B.mod' }), { seccion: '2' });
  assert.equal(overridePara(d, { archivo: 'C.mod' }), null);
});

test('ponerDespues: añade sin duplicar y quita el antesDe contrario', async () => {
  const { ponerDespues } = await import('../src/overrides.js');
  let d = { version: 1, mods: { m: { antesDe: ['X.mod', 'Y.mod'] } } };
  d = ponerDespues(d, 'm', 'X.mod');
  d = ponerDespues(d, 'm', 'x.mod');
  assert.deepEqual(d.mods.m, { antesDe: ['Y.mod'], despuesDe: ['x.mod'] });
});
