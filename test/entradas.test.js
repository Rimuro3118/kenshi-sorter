import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsearModsCfg, leerModsCfg, construirEntradas } from '../src/entradas.js';
import { leerModBuffer } from '../src/parser.js';
import { ordenar } from '../src/ordenador.js';
import { escribirMod, registros } from './helpers/generador-mod.js';

test('mods.cfg: CRLF o LF, líneas vacías y espacios', () => {
  assert.deepEqual(parsearModsCfg('A.mod\r\n\r\n  B.mod \nC.mod\n'), ['A.mod', 'B.mod', 'C.mod']);
  const juego = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-cfg-'));
  assert.deepEqual(leerModsCfg(juego), [], 'sin archivo => lista vacía');
  fs.mkdirSync(path.join(juego, 'data'));
  fs.writeFileSync(path.join(juego, 'data', 'mods.cfg'), 'X.mod\r\nY.mod');
  assert.deepEqual(leerModsCfg(juego), ['X.mod', 'Y.mod']);
});

test('construirEntradas: requisitos, dueños de objetos editados, % de ediciones, ilegibles y nuevos', () => {
  const base = new Set(['gamedata.base', 'ark haircuts.mod']);
  const leido = (archivo, def) => ({ archivo, estado: 'ok', datos: leerModBuffer(escribirMod(def)) });
  const leidos = [
    leido('Traduccion.mod', {
      dependencias: ['gamedata.base', 'Faccion.mod'],
      registros: [...registros('DIALOGUE', 'Faccion.mod', 6), ...registros('HEAD', 'Ark Haircuts.mod', 2), ...registros('ITEM', 'Traduccion.mod', 2)],
    }),
    leido('Faccion.mod', { registros: registros('FACTION', 'Faccion.mod', 3) }),
    { archivo: 'Roto.mod', estado: 'ilegible', error: 'x' },
  ];
  const e = construirEntradas(leidos, ['Roto.mod', 'Faccion.mod'], base);
  assert.deepEqual(e[0].dependencias, ['gamedata.base', 'Faccion.mod']);
  assert.deepEqual(e[0].duenosEditados, { 'faccion.mod': 6 }, 'Ark Haircuts es base: no es dueño externo');
  assert.deepEqual(e[0].registros, { total: 10, ediciones: 8 });
  assert.equal(e[0].posActual, null, 'no estaba en mods.cfg');
  assert.deepEqual([e[2].posActual, e[2].dependencias], [0, []], 'ilegible: sin evidencia, conserva su lugar');

  const r = ordenar(e, { base });
  assert.deepEqual(r.orden, ['Roto.mod', 'Faccion.mod', 'Traduccion.mod']);
  assert.equal(r.detalle[2].padre, 'Faccion.mod');
  assert.equal(r.detalle[2].tipoHermano, 'addon', '80 % exacto es zona gris y "Traduccion" no tiene palabra de corrección');
});
