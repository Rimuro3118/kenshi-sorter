import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leerModBuffer, leerArchivoMod, clasificarOrigenes, origenDe, ErrorFormato, MAX_TEXTO } from '../src/parser.js';
import { escribirMod, registros } from './helpers/generador-mod.js';

const completo = {
  tipo: 'WEAPON',
  nombre: 'Espada',
  stringID: '10-Prueba.mod',
  flags: -2147483647,
  bool: { 'is unique': true },
  float: { weight: 2.5 },
  int: { value: 300 },
  vec3: { offset: [1, 2, 3] },
  quat: { rot: [1, 0, 0, 0] },
  string: { description: 'filo' },
  file: { mesh: 'items/espada.mesh' },
  refs: { 'material': [['5-gamedata.base', 2, 0, 0]] },
  instancias: [{ id: 'i1', ref: '5-gamedata.base', estados: ['a', 'b'] }],
};

for (const version of [16, 17]) {
  test(`v${version}: cabecera, registros, todos los tipos de campo y fin exacto`, () => {
    const buf = escribirMod({
      version,
      versionMod: 3,
      autor: 'Autor',
      descripcion: 'Descripción con acentos ñ',
      dependencias: ['gamedata.base', 'Padre.mod'],
      referencias: ['rebirth.mod'],
      ultimoId: 77,
      registros: [completo],
    });
    const d = leerModBuffer(buf);
    assert.equal(d.version, version);
    assert.equal(d.ultimoId, 77);
    assert.deepEqual(
      { ...d.cabecera, extraV17: undefined },
      { versionMod: 3, autor: 'Autor', descripcion: 'Descripción con acentos ñ', dependencias: ['gamedata.base', 'Padre.mod'], referencias: ['rebirth.mod'], extraV17: undefined },
    );
    assert.equal(d.bytesSobrantes, 0, 'una lectura correcta termina justo al final del archivo');
    const r = d.registros[0];
    assert.deepEqual([r.tipo, r.tipoNum, r.nombre, r.stringID, r.origen, r.flags, r.instancias], ['WEAPON', 2, 'Espada', '10-Prueba.mod', 'prueba.mod', -2147483647, 1]);
    assert.deepEqual(r.campos, [
      ['bool', 'is unique', true],
      ['float', 'weight', 2.5],
      ['int', 'value', 300],
      ['vec3', 'offset', [1, 2, 3]],
      ['quat', 'rot', [1, 0, 0, 0]],
      ['string', 'description', 'filo'],
      ['file', 'mesh', 'items/espada.mesh'],
    ]);
    assert.deepEqual(r.referencias, [['material', '5-gamedata.base', 2, 0, 0]]);
  });
}

test('v17: las dependencias de cabecera se leen (antes se saltaban) y el tramo extra queda en bruto', () => {
  const d = leerModBuffer(escribirMod({ version: 17, dependencias: ['A.mod'], extraV17: Buffer.from('f8890000000000000000', 'hex') }));
  assert.deepEqual(d.cabecera.dependencias, ['A.mod']);
  assert.deepEqual(d.cabecera.extraV17, { hex: 'f8890000000000000000', primerEntero: 35320 });
});

test('v17: admite el tramo extra de 9 bytes (forma de Dialogue.mod) y vacío', () => {
  for (const hex of ['010000000000000000', '']) {
    const d = leerModBuffer(escribirMod({ version: 17, extraV17: Buffer.from(hex, 'hex'), registros: registros('RACE', 'x.mod', 2) }));
    assert.equal(d.registros.length, 2);
    assert.equal(d.cabecera.extraV17.hex, hex);
    assert.equal(d.bytesSobrantes, 0);
  }
});

test('modo sin campos (archivos base): conserva tipo, origen y referencias', () => {
  const d = leerModBuffer(escribirMod({ registros: [completo] }), { campos: false });
  assert.equal(d.registros[0].campos, undefined);
  assert.deepEqual(d.registros[0].referencias, [['material', '5-gamedata.base']]);
  assert.equal(d.bytesSobrantes, 0);
});

test('textos largos se guardan como huella: iguales => misma huella, distintos => distinta', () => {
  const largo = 'x'.repeat(MAX_TEXTO + 1);
  const leer = (t) => leerModBuffer(escribirMod({ registros: [{ tipo: 'DIALOGUE_LINE', string: { text: t } }] })).registros[0].campos[0][2];
  assert.match(leer(largo), /^sha256:[0-9a-f]{16}:513$/);
  assert.equal(leer(largo), leer(largo));
  assert.notEqual(leer(largo), leer(`${largo}y`));
  assert.equal(leer('corto'), 'corto');
});

test('mod con 0 registros (solo assets)', () => {
  const d = leerModBuffer(escribirMod({ version: 17 }));
  assert.equal(d.registros.length, 0);
  assert.equal(clasificarOrigenes(d, 'Texturas.mod').total, 0);
});

test('errores de formato: versión, truncado, cantidades imposibles, headerLen corto', () => {
  assert.throws(() => leerModBuffer(Buffer.from([15, 0, 0, 0])), /versión de archivo no soportada: 15/);
  const bueno = escribirMod({ registros: [completo] });
  assert.throws(() => leerModBuffer(bueno.subarray(0, bueno.length - 3)), (e) => e instanceof ErrorFormato && /fin de archivo/.test(e.message));
  // A v16 file with 0 records ends with the record count: make it absurd.
  const malo = escribirMod({});
  malo.writeInt32LE(-5, malo.length - 4);
  assert.throws(() => leerModBuffer(malo), /cantidad imposible de registros: -5/);
  const v17 = escribirMod({ version: 17, autor: 'abcdef' });
  v17.writeInt32LE(8, 4); // headerLen shorter than the fields it contains
  assert.throws(() => leerModBuffer(v17), ErrorFormato);
});

test('leerArchivoMod nunca lanza: archivo inexistente o dañado => ok:false con mensaje', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-parser-'));
  assert.match(leerArchivoMod(path.join(dir, 'no.mod')).error, /no se pudo leer no\.mod: ENOENT/);
  fs.writeFileSync(path.join(dir, 'roto.mod'), Buffer.from([16, 0, 0, 0, 1]));
  const r = leerArchivoMod(path.join(dir, 'roto.mod'));
  assert.equal(r.ok, false);
  assert.match(r.error, /^roto\.mod: fin de archivo/);
  fs.writeFileSync(path.join(dir, 'bien.mod'), escribirMod({}));
  assert.equal(leerArchivoMod(path.join(dir, 'bien.mod')).ok, true);
});

test('origenDe', () => {
  assert.equal(origenDe('123-gamedata.base'), 'gamedata.base');
  assert.equal(origenDe('7-Ark Haircuts.mod'), 'ark haircuts.mod');
  assert.equal(origenDe('45-a-b.mod'), 'a-b.mod');
  assert.equal(origenDe('sinorigen'), '');
  assert.equal(origenDe(''), '');
});

test('clasificarOrigenes: nuevos, ediciones a vanilla (incl. Ark Haircuts), a otros mods y referencias', () => {
  const base = new Set(['gamedata.base', 'ark haircuts.mod']);
  const d = leerModBuffer(escribirMod({
    registros: [
      ...registros('ARMOUR', 'Samurai.mod', 3),
      ...registros('HEAD', 'Ark Haircuts.mod', 2),
      ...registros('RACE', 'gamedata.base', 1),
      ...registros('RACE', 'Otro Mod.mod', 2),
      { tipo: 'VENDOR_LIST', stringID: '9-samurai.mod', refs: { items: [['1-Samurai.mod'], ['8-gamedata.base'], ['3-Pelo.mod'], ['4-Pelo.mod'], ['2-ark haircuts.mod'], ['1-Otro Mod.mod']] } },
    ],
  }));
  const c = clasificarOrigenes(d, 'Samurai.mod', base);
  assert.equal(c.total, 9);
  assert.equal(c.nuevos, 4, 'el nombre propio no distingue mayúsculas');
  assert.equal(c.edicionesVanilla, 3, 'Ark Haircuts es contenido base: edición a vanilla, no dependencia');
  assert.deepEqual(c.edicionesOtros, { 'otro mod.mod': 2 });
  assert.deepEqual(c.porTipo.HEAD, { nuevos: 0, vanilla: 2, otros: 0 });
  assert.deepEqual(c.referenciasExternas, { 'pelo.mod': 2 }, 'objetos propios y del juego base no cuentan');
  assert.equal(c.referenciasVanilla, 2, 'también la de un objeto vanilla que el propio mod edita');
  assert.deepEqual(c.referenciasAEditados, { 'otro mod.mod': 1 }, 'objeto de otro mod que este archivo también trae');
});
