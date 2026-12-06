import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leerModBuffer } from '../src/parser.js';
import { leerMods } from '../src/lectura.js';
import { CacheMods } from '../src/cache.js';
import { escribirMod, registros } from './helpers/generador-mod.js';

// Builds a .mod whose texts are raw bytes (to write Windows-1252 text the generator would not).
function modConTextoCrudo(bytesNombre) {
  const marca = 'MARCA_DEL_NOMBRE';
  const buf = escribirMod({ registros: [{ tipo: 'ITEM', nombre: marca, stringID: '1-Trad.mod' }] });
  const i = buf.indexOf(Buffer.from(marca));
  const largo = Buffer.alloc(4);
  largo.writeInt32LE(bytesNombre.length);
  return Buffer.concat([buf.subarray(0, i - 4), largo, bytesNombre, buf.subarray(i + marca.length)]);
}

test('codificación: UTF-8 válido se lee como UTF-8', () => {
  const d = leerModBuffer(modConTextoCrudo(Buffer.from('Espada de acero añejo', 'utf8')));
  assert.equal(d.codificacion, 'utf-8');
  assert.equal(d.registros[0].nombre, 'Espada de acero añejo');
});

test('codificación: texto Windows-1252 (traducción vieja) se relee entero como Windows-1252 y se indica', () => {
  // "Cañón" in Windows-1252: ñ = 0xF1, ó = 0xF3 (invalid as UTF-8)
  const d = leerModBuffer(modConTextoCrudo(Buffer.from([0x43, 0x61, 0xf1, 0xf3, 0x6e])));
  assert.equal(d.codificacion, 'windows-1252');
  assert.equal(d.registros[0].nombre, 'Cañón');
  assert.equal(d.bytesSobrantes, 0);
});

test('codificación: solo ASCII => utf-8 (idéntico en ambas)', () => {
  assert.equal(leerModBuffer(escribirMod({ registros: registros('RACE', 'x.mod', 2) })).codificacion, 'utf-8');
});

test('lote: un .mod cortado a la mitad queda "ilegible" con aviso y el resto se lee', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-lote-'));
  const completo = escribirMod({ version: 17, registros: registros('ARMOUR', 'Roto.mod', 20, { float: { weight: 3 } }) });
  const archivos = {
    'Antes.mod': escribirMod({ registros: registros('RACE', 'Antes.mod', 2) }),
    'Roto.mod': completo.subarray(0, Math.floor(completo.length / 2)),
    'Despues.mod': escribirMod({ version: 17, registros: registros('WEAPON', 'Despues.mod', 3) }),
    'Trad.mod': modConTextoCrudo(Buffer.from([0x43, 0x61, 0xf1, 0xf3, 0x6e])),
  };
  const lista = Object.entries(archivos).map(([archivo, b]) => {
    fs.writeFileSync(path.join(dir, archivo), b);
    return { archivo, ruta: path.join(dir, archivo) };
  });
  lista.push({ archivo: 'NoExiste.mod', ruta: path.join(dir, 'NoExiste.mod') });

  for (const opciones of [{}, { cache: new CacheMods(path.join(dir, 'cache')) }]) {
    const r = leerMods(lista, opciones);
    assert.deepEqual(r.mods.map((m) => [m.archivo, m.estado]), [
      ['Antes.mod', 'ok'],
      ['Roto.mod', 'ilegible'],
      ['Despues.mod', 'ok'],
      ['Trad.mod', 'ok'],
      ['NoExiste.mod', 'ilegible'],
    ]);
    assert.match(r.mods[1].error, /fin de archivo inesperado/);
    assert.equal(r.mods[2].datos.registros.length, 3, 'el mod de después se lee entero');
    assert.deepEqual(r.avisos.map((a) => [a.tipo, a.mods[0], a.nivel]), [
      ['ilegible', 'Roto.mod', 'aviso'],
      ['codificacion', 'Trad.mod', 'info'],
      ['ilegible', 'NoExiste.mod', 'aviso'],
    ]);
    assert.equal(typeof r.ms, 'number');
  }
});
