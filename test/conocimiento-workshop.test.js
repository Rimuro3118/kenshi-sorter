import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { construirConocimiento, coleccionOrdenada } from '../src/conocimiento.js';
import { detallesWorkshop } from '../src/workshop.js';

const seps = (total) => [1, 2, 3, 4, 5].map((c, i) => ({ codigo: String(c), pos: Math.round((i * total) / 5) }));

test('construirConocimiento: votos por id y por archivo, posición media y colecciones excluidas', () => {
  const colecciones = { colecciones: [
    { id: 'A', titulo: 'Guía A', total: 10, separadores: seps(10), mods: [{ id: '1', seccion: '7.1' }, { id: '2', seccion: '10' }] },
    { id: 'B', titulo: 'Alfabética', total: 10, separadores: [{ codigo: '1', pos: 0 }], mods: [{ id: '1', seccion: '3' }] },
    { id: 'C', titulo: 'Excluida', total: 10, separadores: seps(10), mods: [{ id: '1', seccion: '3' }] },
  ] };
  const ordenes = { ordenes: [{ id: 'A/9', titulo: 'cfg', mods: [{ titulo: 'Foo', seccion: '8.2' }] }] };
  const k = construirConocimiento(colecciones, ordenes, new Set(['C']));
  assert.deepEqual(k.porId['1'], { f: ['A'], s: { '7.1': 1 }, p: 0 });
  assert.deepEqual(k.porId['2'], { f: ['A'], s: { 10: 1 }, p: 1 });
  assert.deepEqual(k.porArchivo['foo.mod'], { f: ['A/9'], s: { '8.2': 1 }, p: 0 });
  assert.equal(k.fuentes.length, 2);
  assert.equal(coleccionOrdenada(colecciones.colecciones[1]), false);
});

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ws-')), 'workshop.json');
const respuesta = (detalles) => async () => ({ ok: true, json: async () => ({ response: { publishedfiledetails: detalles } }) });

test('detallesWorkshop: guarda en caché y no vuelve a pedir lo que ya tiene', async () => {
  const rutaCache = tmp();
  let llamadas = 0;
  const f = async (...a) => { llamadas++; return respuesta([{ publishedfileid: '11', result: 1, title: 'T', description: 'D', tags: [{ tag: 'Armour' }] }, { publishedfileid: '12', result: 9 }])(...a); };
  const r = await detallesWorkshop(['11', '12'], { rutaCache, fetch: f });
  assert.deepEqual(r['11'], { title: 'T', description: 'D', tags: ['Armour'] });
  assert.equal(r['12'].noEncontrado, true);
  await detallesWorkshop(['11'], { rutaCache, fetch: f });
  assert.equal(llamadas, 1);
});

test('detallesWorkshop: sin internet devuelve la caché y no la ensucia', async () => {
  const rutaCache = tmp();
  fs.writeFileSync(rutaCache, JSON.stringify({ 5: { title: 'viejo', description: '', tags: [] } }));
  const r = await detallesWorkshop(['5', '6'], { rutaCache, fetch: async () => { throw new Error('offline'); } });
  assert.equal(r['5'].title, 'viejo');
  assert.equal(r['6'], undefined);
  const sinRed = await detallesWorkshop(['6'], { rutaCache, red: false, fetch: () => assert.fail('no debe usar la red') });
  assert.equal(sinRed['6'], undefined);
});
