import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analizarConflictos, indiceVanilla, nivelDe, camposTocados, SUPUESTOS_FUSION } from '../src/conflictos.js';
import { leerModBuffer, leerArchivoMod, TIPOS } from '../src/parser.js';
import { cargarReglas } from '../src/clasificador.js';
import { escribirMod } from './helpers/generador-mod.js';

const FLAG = 0x80000001 | 0;
const mod = (archivo, registros, dependencias = []) => ({ archivo, dependencias, datos: leerModBuffer(escribirMod({ dependencias, registros })) });
const pan = (extra) => ({ tipo: 'ITEM', idNum: 0, nombre: 'Bread', stringID: '1946-gamedata.base', flags: FLAG, ...extra });
const CFG = cargarReglas().reglas.r.conflictos;
const con = (sup) => ({ ...SUPUESTOS_FUSION, ...sup });

test('mismo campo con valores distintos: conflicto, gana el último, con sus supuestos y "no verificado"', () => {
  const a = mod('A.mod', [pan({ int: { value: 1111 } })]);
  const b = mod('B.mod', [pan({ int: { value: 2222 } })]);
  let r = analizarConflictos([a, b], { cfg: CFG });
  assert.equal(r.conflictos.length, 1);
  const c = r.conflictos[0];
  assert.deepEqual([c.nivel, c.tipo, c.objeto, c.campo, c.gana, c.verificado], ['verde', 'ITEM', 'Bread', 'value', 'B.mod', false]);
  assert.deepEqual(c.supuestos, ['gana-el-ultimo']);
  assert.deepEqual(r.pares, [{ a: 'A.mod', b: 'B.mod', gana: 'B.mod', campos: 1, nivel: 'verde' }]);
  r = analizarConflictos([b, a], { cfg: CFG });
  assert.equal(r.conflictos[0].gana, 'A.mod', 'al invertir el orden gana el otro');
  r = analizarConflictos([a, b], { cfg: CFG, supuestos: con({ ganaElUltimo: false }) });
  assert.equal(r.conflictos[0].gana, 'A.mod', 'supuesto ajustable: gana el primero');
  assert.equal(r.supuestos.verificado, false);
});

test('campos distintos, valores iguales o entradas de lista distintas no chocan; las listas compartidas se cuentan', () => {
  const a = mod('A.mod', [pan({ string: { description: 'A' }, int: { value: 5 }, refs: { ingredients: [['1913-gamedata.base', 100, 100, 0]] } })]);
  const b = mod('B.mod', [pan({ int: { 'inventory footprint width': 1, value: 5 }, refs: { ingredients: [['1965-gamedata.base', 100, 100, 0]] } })]);
  const r = analizarConflictos([a, b], { cfg: CFG });
  assert.deepEqual(r.conflictos, []);
  assert.equal(r.resumen.listasCompartidas, 1, 'la lista de ingredientes la tocan los dos (se asume sumada)');
  // the same list compared as a whole (assumption off): it collides
  const r2 = analizarConflictos([a, b], { cfg: CFG, supuestos: con({ listasSumadas: false }) });
  assert.deepEqual(r2.conflictos.map((c) => c.campo), ['ingredients']);
  assert.ok(r2.conflictos[0].supuestos.includes('listas-sumadas'));
});

test('misma entrada de lista con cantidades distintas sí choca, con el nombre del objeto referido', () => {
  const a = mod('A.mod', [{ tipo: 'VENDOR_LIST', nombre: 'Tienda', stringID: '5-gamedata.base', flags: FLAG, refs: { items: [['9-gamedata.base', 100, 0, 0]] } }]);
  const b = mod('B.mod', [{ tipo: 'VENDOR_LIST', nombre: 'Tienda', stringID: '5-gamedata.base', flags: FLAG, refs: { items: [['9-gamedata.base', 10, 0, 0]] } }]);
  const r = analizarConflictos([a, b], { cfg: CFG, nombreDe: (id) => (id === '9-gamedata.base' ? 'Espada' : undefined) });
  assert.equal(r.conflictos[0].campo, 'items → Espada (9-gamedata.base)');
  assert.deepEqual(r.conflictos[0].supuestos, ['gana-el-ultimo', 'listas-sumadas']);
});

test('caso 3: un mod que repite el valor vanilla cuenta como conflicto (supuesto conservador) y se marca', () => {
  const base = indiceVanilla(leerModBuffer(escribirMod({ registros: [{ tipo: 'ITEM', nombre: 'Bread', stringID: '1946-gamedata.base', float: { 'weight kg': 0.1 }, int: { value: 300 } }] })).registros);
  const a = mod('A.mod', [pan({ float: { 'weight kg': 5 } })]);
  const b = mod('B.mod', [pan({ float: { 'weight kg': 0.1 } })]);
  let r = analizarConflictos([a, b], { cfg: CFG, vanilla: base.vanilla });
  const c = r.conflictos[0];
  assert.equal(c.gana, 'B.mod');
  assert.deepEqual(c.valores.map((v) => v.repiteVanilla), [false, true]);
  assert.ok(c.supuestos.includes('repite-vanilla'));
  assert.equal(c.vanilla, String(leerModBuffer(escribirMod({ registros: [{ float: { x: 0.1 } }] })).registros[0].campos[0][2]));
  assert.equal(r.resumen.conRepiteVanilla, 1);
  r = analizarConflictos([a, b], { cfg: CFG, vanilla: base.vanilla, supuestos: con({ contarRepiteVanilla: false }) });
  assert.deepEqual(r.conflictos, [], 'si el supuesto se desactiva, ese caso deja de contar');
});

test('intencional: el que gana declara al otro como requisito (parche o traducción); va aparte del semáforo', () => {
  const padre = mod('Faccion.mod', [{ tipo: 'TOWN', nombre: 'Nido', stringID: '1-Faccion.mod', string: { 'unexplored name': 'Nest' } }]);
  const trad = mod('Faccion ES.mod', [{ tipo: 'TOWN', nombre: 'Nido', stringID: '1-Faccion.mod', flags: FLAG, string: { 'unexplored name': 'Nido' } }], ['Faccion.mod']);
  const r = analizarConflictos([padre, trad], { cfg: CFG });
  assert.deepEqual([r.resumen.rojo, r.resumen.intencionales], [0, 1]);
  assert.equal(r.conflictos[0].intencional, true);
  assert.equal(r.conflictos[0].nivel, 'rojo', 'conserva su nivel para mostrarlo');
  assert.deepEqual(r.pares, []);
});

test('instancias: la misma instancia colocada distinto por dos mods choca', () => {
  const inst = (pos) => ({ tipo: 'TOWN', nombre: 'Hub', stringID: '7-gamedata.base', flags: FLAG, instancias: [{ id: 'casa1', ref: '3-gamedata.base', pos }] });
  const r = analizarConflictos([mod('A.mod', [inst([1, 2, 3])]), mod('B.mod', [inst([9, 9, 9])])], { cfg: CFG });
  assert.deepEqual(r.conflictos.map((c) => [c.nivel, c.campo]), [['rojo', 'casa1']]);
  assert.equal(analizarConflictos([mod('A.mod', [inst([1, 2, 3])]), mod('B.mod', [inst([1, 2, 3])])], { cfg: CFG }).conflictos.length, 0);
});

test('nombre del objeto: dos mods que lo renombran distinto chocan', () => {
  const r = analizarConflictos([mod('A.mod', [pan({ nombre: 'Pan A' })]), mod('B.mod', [pan({ nombre: 'Pan B' })])], { cfg: CFG });
  assert.deepEqual(r.conflictos.map((c) => c.campo), ['(nombre)']);
});

test('WORLD_EVENT_STATE (tipo 110) existe en el parser y es rojo; tipos sin nombre van a ámbar', () => {
  assert.equal(TIPOS[110], 'WORLD_EVENT_STATE');
  assert.equal(nivelDe('WORLD_EVENT_STATE', CFG), 'rojo');
  assert.equal(nivelDe('LIMB_REPLACEMENT', CFG), 'verde');
  assert.equal(nivelDe('TYPE_109', CFG), 'ambar');
  const tipos = new Set(Object.values(TIPOS));
  for (const n of ['verde', 'ambar', 'rojo']) for (const t of CFG[n]) assert.ok(tipos.has(t), `${t} (${n}) no existe en la tabla del parser`);
  const r = leerModBuffer(escribirMod({ registros: [{ tipo: 110, nombre: 'Player is enemy of X', instancias: [{ id: 'i', ref: 'r' }] }] })).registros[0];
  assert.equal(r.tipo, 'WORLD_EVENT_STATE');
  assert.equal(r.listaInstancias.length, 1);
  assert.deepEqual(camposTocados({ registros: [r] }).size, 2, '(nombre) + la instancia');
});

test('los mods de prueba de fusión dan exactamente los conflictos previstos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-fus-'));
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/generar-pruebas-fusion.js', import.meta.url)), dir]);
  const leer = (l) => ({ archivo: `KS Prueba Fusion ${l}.mod`, dependencias: ['gamedata.base'], datos: leerArchivoMod(path.join(dir, `KS Prueba Fusion ${l}`, `KS Prueba Fusion ${l}.mod`)).datos });
  const base = indiceVanilla(leerModBuffer(escribirMod({ registros: [{ tipo: 'ITEM', nombre: 'Bread', stringID: '1946-gamedata.base', float: { 'weight kg': 0.1 }, int: { value: 300, 'inventory footprint width': 3 } }] })).registros);
  const r = analizarConflictos([leer('A'), leer('B')], { cfg: CFG, vanilla: base.vanilla });
  assert.deepEqual(r.conflictos.map((c) => [c.campo, c.gana, c.supuestos.join(',')]), [
    ['value', 'KS Prueba Fusion B.mod', 'gana-el-ultimo'],
    ['weight kg', 'KS Prueba Fusion B.mod', 'gana-el-ultimo,repite-vanilla'],
  ]);
  assert.equal(r.resumen.listasCompartidas, 1);
});

test('probablemente intencional: el que gana trae editados objetos del que pierde (sin declararlo)', () => {
  const base = mod('Tiendas.mod', [
    { tipo: 'ITEM', nombre: 'Plano', stringID: '1-Tiendas.mod' },
    { tipo: 'SQUAD_TEMPLATE', nombre: 'Tienda', stringID: '9-gamedata.base', flags: FLAG, int: { 'vendors fill total amount': 100 } },
  ]);
  const encima = mod('Tiendas+.mod', [
    { tipo: 'ITEM', nombre: 'Plano', stringID: '1-Tiendas.mod', flags: FLAG, int: { value: 5 } },
    { tipo: 'SQUAD_TEMPLATE', nombre: 'Tienda', stringID: '9-gamedata.base', flags: FLAG, int: { 'vendors fill total amount': 300 } },
  ]);
  const otro = mod('Dinero.mod', [{ tipo: 'SQUAD_TEMPLATE', nombre: 'Tienda', stringID: '9-gamedata.base', flags: FLAG, int: { 'vendors fill total amount': 1 } }]);
  let r = analizarConflictos([base, encima], { cfg: CFG });
  assert.deepEqual([r.resumen.ambar, r.resumen.probablementeIntencionales], [0, 1]);
  assert.equal(r.conflictos[0].probablementeIntencional, true);
  assert.deepEqual(r.pares, []);
  // a third mod with no relation keeps the conflict real
  r = analizarConflictos([base, otro, encima], { cfg: CFG });
  assert.deepEqual([r.resumen.ambar, r.resumen.probablementeIntencionales], [1, 0]);
  // if the loser is the one carrying the other's objects, it is not "probable"
  r = analizarConflictos([encima, base], { cfg: CFG });
  assert.deepEqual([r.resumen.ambar, r.resumen.probablementeIntencionales], [1, 0]);
});

test('pares: dos mods que coinciden en un campo no cuentan como par en él', () => {
  const r = analizarConflictos([mod('A.mod', [pan({ int: { value: 1 } })]), mod('B.mod', [pan({ int: { value: 1 } })]), mod('C.mod', [pan({ int: { value: 2 } })])], { cfg: CFG });
  assert.deepEqual(r.pares.map((p) => `${p.a}-${p.b}`), ['A.mod-C.mod', 'B.mod-C.mod']);
});
