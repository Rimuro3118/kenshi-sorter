import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { construirConocimiento, coleccionOrdenada } from '../src/conocimiento.js';
import { detallesWorkshop, pideImportar } from '../src/workshop.js';
import { revisarWorkshop, sinDuplicarRequisitos } from '../src/analisis.js';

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

test('detallesWorkshop: guarda en caché y solo la reescribe si el mod se actualizó', async () => {
  const rutaCache = tmp();
  let version = 100;
  const f = async (...a) => respuesta([{ publishedfileid: '11', result: 1, title: 'T', description: 'D', tags: [{ tag: 'Armour' }], time_updated: version }, { publishedfileid: '12', result: 9 }])(...a);
  const r = await detallesWorkshop(['11', '12'], { rutaCache, fetch: f });
  assert.deepEqual(r['11'], { title: 'T', description: 'D', tags: ['Armour'], actualizado: 100 });
  assert.equal(r['12'].noEncontrado, true);
  const escrito = fs.statSync(rutaCache).mtimeMs;
  fs.writeFileSync(rutaCache, JSON.stringify({ ...r, 11: { ...r['11'], requeridos: [] } }));
  const igual = await detallesWorkshop(['11', '12'], { rutaCache, fetch: f });
  assert.deepEqual(igual['11'].requeridos, [], 'misma versión: se conservan sus Required items');
  version = 200;
  const nuevo = await detallesWorkshop(['11'], { rutaCache, fetch: f });
  assert.equal(nuevo['11'].actualizado, 200);
  assert.equal(nuevo['11'].requeridos, undefined, 'versión nueva: se vuelven a leer');
  assert.ok(escrito);
});

test('detallesWorkshop: lee los Required items de la página, como mucho maxPaginas, y para si Steam limita', async () => {
  const rutaCache = tmp();
  const pagina = '<div id="RequiredItems"><a href="https://steamcommunity.com/sharedfiles/filedetails/?id=2232408867" target="_blank"><div class="requiredItem">OuroTech Robots &amp; Co</div></a></div>';
  const pedidas = [];
  const f = async (url, o) => {
    if (String(url).startsWith('https://api')) return respuesta(['1', '2', '3'].map((id) => ({ publishedfileid: id, result: 1, title: id, time_updated: 1 })))(url, o);
    pedidas.push(url);
    return url.endsWith('=3') ? { status: 429, ok: false } : { status: 200, ok: true, text: async () => (url.endsWith('=1') ? pagina : '<html></html>') };
  };
  const r = await detallesWorkshop(['1', '2', '3'], { rutaCache, fetch: f, requeridos: true, pausaMs: 0, maxPaginas: 1 });
  assert.deepEqual(r['1'].requeridos, [{ id: '2232408867', titulo: 'OuroTech Robots & Co' }]);
  assert.equal(r['2'].requeridos, undefined, 'maxPaginas: el resto en la próxima');
  const r2 = await detallesWorkshop(['1', '2', '3'], { rutaCache, fetch: f, requeridos: true, pausaMs: 0 });
  assert.deepEqual(r2['2'].requeridos, []);
  assert.equal(r2['3'].requeridos, undefined, '429: no se guarda nada');
  assert.equal(pedidas.filter((u) => u.endsWith('=1')).length, 1, 'cada página una vez por versión');
});

test('pideImportar: detecta «importar la partida» y no otros usos de import', () => {
  for (const t of ['(Mod requires import!!)', 'You may need to import your save for the faction to work properly.', '4. Old saves need to be imported.']) assert.equal(pideImportar(t), true, t);
  for (const t of ['Import the item into your inventory', 'I imported models from Blender', '[*] This mod does not need an import', 'Reimport is recommended', '']) assert.equal(pideImportar(t), false, t);
  assert.equal(pideImportar('No new game needed. Mod requires import'), true, 'la negación de otra frase no cuenta');
});

test('revisarWorkshop: requisito del Workshop no instalado o inactivo es crítico; checklist de importar', () => {
  const activos = [{ archivo: 'Ouro.mod', workshopId: '1' }, { archivo: 'Base.mod', workshopId: '9' }];
  const instalados = [...activos, { archivo: 'Inactivo.mod', workshopId: '7' }];
  const workshop = {
    1: { description: 'Mod requires import!!', requeridos: [{ id: '5', titulo: 'Robots' }, { id: '7', titulo: 'Inactivo' }, { id: '9', titulo: 'Base' }] },
    9: { description: 'nada' },
  };
  const r = revisarWorkshop(activos, instalados, workshop);
  assert.deepEqual(r.avisos.map((a) => [a.nivel, a.tipo, a.requerido.id]), [['critico', 'requisito-workshop', '5'], ['critico', 'requisito-workshop', '7']]);
  assert.match(r.avisos[0].texto, /no está instalado/);
  assert.match(r.avisos[1].texto, /no activo/);
  assert.deepEqual(r.checklist, [{ tipo: 'importar-partida', mods: ['Ouro.mod'] }]);
  assert.deepEqual(revisarWorkshop(activos, instalados, {}), { avisos: [], checklist: [] });
  const opcional = revisarWorkshop(activos, instalados, { 1: { requeridos: [{ id: '5', titulo: 'Guardian animation patch (optional)' }] } });
  assert.equal(opcional.avisos[0].nivel, 'aviso', 'un requisito marcado (optional) no es crítico');
});

test('sinDuplicarRequisitos: el requisito del Workshop ya avisado desde la cabecera del .mod no se repite', () => {
  const avisos = [
    { tipo: 'padre-faltante', mods: ['Mist Ghoul Faction.mod'], padre: 'Mist Ghouls.mod' },
    { tipo: 'requisito-workshop', mods: ['Mist Ghoul Faction.mod'], requerido: { id: '1', titulo: 'Mist Ghouls' } },
    { tipo: 'requisito-workshop', mods: ['Mist Ghoul Faction.mod'], requerido: { id: '2', titulo: 'Hives Expanded' } },
    { tipo: 'padre-faltante', mods: ['Suit sexy.mod'], padre: 'external_muscle_suit.mod' },
    { tipo: 'requisito-workshop', mods: ['Suit sexy.mod'], requerido: { id: '3', titulo: 'External Muscle Suit' } },
  ];
  assert.deepEqual(sinDuplicarRequisitos(avisos).map((a) => a.requerido?.id ?? a.padre), ['Mist Ghouls.mod', '2', 'external_muscle_suit.mod']);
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
