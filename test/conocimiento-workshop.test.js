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
const DIA = 24 * 3600 * 1000;

/** Fake Steam API: records each call; `limitar` answers 429 that many times first. */
function steamFalso({ detalles = {}, hijos = {}, limitar = 0, mensaje = false } = {}) {
  const llamadas = [];
  const fetch = async (url, { body }) => {
    const metodo = /ISteamRemoteStorage\/(\w+)\//.exec(url)[1];
    const ids = [...body.entries()].filter(([k]) => k.startsWith('publishedfileids')).map(([, v]) => v);
    llamadas.push({ metodo, ids });
    if (limitar > 0) {
      limitar--;
      return mensaje ? { status: 200, ok: true, text: async () => '<html>Has realizado demasiadas solicitudes recientemente</html>' } : { status: 429, ok: false, text: async () => '' };
    }
    const response = metodo === 'GetPublishedFileDetails'
      ? { publishedfiledetails: ids.map((id) => (detalles[id] ? { publishedfileid: id, result: 1, ...detalles[id] } : { publishedfileid: id, result: 9 })) }
      : { collectiondetails: ids.map((id) => ({ publishedfileid: id, result: 1, children: (hijos[id] || []).map((h) => ({ publishedfileid: h, filetype: 0 })) })) };
    return { status: 200, ok: true, text: async () => JSON.stringify({ response }) };
  };
  return { fetch, llamadas };
}
// Only `dormir` goes into the options (an `esperas` key would replace the backoff list).
const sinEspera = () => { const lista = []; return { lista, op: { dormir: async (ms) => { lista.push(ms); } } }; };

test('detallesWorkshop: lotes de 100 por la API, 2 s entre peticiones y caché de una semana', async () => {
  const rutaCache = tmp();
  const ids = Array.from({ length: 150 }, (_, i) => String(1000 + i));
  const s = steamFalso({ detalles: Object.fromEntries(ids.map((id) => [id, { title: `T${id}`, description: 'D', tags: [{ tag: 'Armour' }] }])) });
  const z = sinEspera();
  let reloj = 1_000_000;
  const op = { rutaCache, fetch: s.fetch, dormir: async (ms) => { z.lista.push(ms); reloj += ms; }, ahora: () => reloj, ritmo: { ultimo: 0 } };
  const r = await detallesWorkshop([...ids, '12'], op);
  assert.deepEqual(s.llamadas.map((l) => l.ids.length), [100, 51], 'dos lotes');
  assert.ok(s.llamadas.every((l) => l.metodo === 'GetPublishedFileDetails'));
  assert.deepEqual(z.lista, [2000], 'pausa de 2 s antes de la segunda');
  assert.deepEqual({ ...r['1000'], leido: 0 }, { title: 'T1000', description: 'D', tags: ['Armour'], leido: 0 });
  assert.equal(r['12'].noEncontrado, true);
  reloj += 6 * DIA;
  await detallesWorkshop(ids, op);
  assert.equal(s.llamadas.length, 2, 'en caché y con menos de una semana: no se pide');
  await detallesWorkshop(['1000'], { ...op, forzar: true });
  assert.equal(s.llamadas.length, 3, 'forzar: se pide');
  reloj += 2 * DIA;
  await detallesWorkshop(['1001'], op);
  assert.deepEqual(s.llamadas.at(-1).ids, ['1001'], 'más de una semana: se vuelve a pedir');
});

test('detallesWorkshop: Required items con GetCollectionDetails y sus títulos en lote, sin volver a pedir detalles', async () => {
  const rutaCache = tmp();
  fs.writeFileSync(rutaCache, JSON.stringify({ 1: { title: 'Ouro', description: '', tags: [], leido: Date.now() } }));
  const s = steamFalso({ detalles: { 1: { title: 'Ouro' }, 9: { title: 'OuroTech Robots' } }, hijos: { 1: ['9'] } });
  const r = await detallesWorkshop(['1'], { rutaCache, fetch: s.fetch, requeridos: true, ...sinEspera().op, ritmo: { ultimo: 0 } });
  assert.deepEqual(s.llamadas.map((l) => [l.metodo, l.ids]), [['GetCollectionDetails', ['1']], ['GetPublishedFileDetails', ['9']]]);
  assert.deepEqual(r['1'].requeridos, [{ id: '9', titulo: 'OuroTech Robots' }]);
  await detallesWorkshop(['1'], { rutaCache, fetch: s.fetch, requeridos: true, ...sinEspera().op, ritmo: { ultimo: 0 } });
  assert.equal(s.llamadas.length, 2, 'todo en caché');
});

test('detallesWorkshop: una respuesta sin datos fiables deja los requisitos «no verificados» y no se guarda como lista vacía', async () => {
  const rutaCache = tmp();
  fs.writeFileSync(rutaCache, JSON.stringify({ 1: { title: 'A', description: '', tags: [], leido: Date.now() } }));
  let llamadas = 0;
  const fetch = async (url) => {
    llamadas++;
    const response = url.includes('GetCollectionDetails') ? { collectiondetails: [{ publishedfileid: '1', result: 9 }] } : { publishedfiledetails: [{ publishedfileid: '1', result: 1, title: 'A' }] };
    return { status: 200, ok: true, text: async () => JSON.stringify({ response }) };
  };
  const op = { rutaCache, fetch, requeridos: true, ...sinEspera().op, ritmo: { ultimo: 0 } };
  const r = await detallesWorkshop(['1'], op);
  assert.equal(r['1'].requeridos, undefined, 'no verificado');
  assert.ok(r['1'].requeridosIntento);
  await detallesWorkshop(['1'], op);
  assert.equal(llamadas, 1, 'el intento cuenta como caché una semana');
  await detallesWorkshop(['1'], { ...op, forzar: true });
  assert.equal(llamadas, 3, 'forzar vuelve a pedir detalles y requisitos');
});

test('detallesWorkshop: con 429 espera 30 s, 1 min, 2 min; luego para, avisa y no insiste en 30 min', async () => {
  for (const mensaje of [false, true]) {
    const rutaCache = tmp();
    const s = steamFalso({ limitar: 99, mensaje });
    const z = sinEspera();
    const informe = {};
    await detallesWorkshop(['5'], { rutaCache, fetch: s.fetch, dormir: z.op.dormir, informe, ritmo: { ultimo: 0 } });
    assert.equal(s.llamadas.length, 4, 'un intento y 3 reintentos');
    assert.deepEqual(z.lista.filter((ms) => ms >= 30000), [30000, 60000, 120000]);
    assert.equal(informe.limitado, true);
    const otra = {};
    await detallesWorkshop(['5'], { rutaCache, fetch: s.fetch, dormir: z.op.dormir, informe: otra, ritmo: { ultimo: 0 } });
    assert.equal(s.llamadas.length, 4, 'durante la pausa no se llama a Steam');
    assert.equal(otra.limitado, true);
  }
  const recupera = steamFalso({ limitar: 1, detalles: { 5: { title: 'ok' } } });
  const r = await detallesWorkshop(['5'], { rutaCache: tmp(), fetch: recupera.fetch, ...sinEspera().op, ritmo: { ultimo: 0 } });
  assert.equal(r['5'].title, 'ok', 'tras una espera, el reintento funciona');
});

test('detallesWorkshop: sin internet devuelve la caché, no guarda intentos y espera 30 min para reintentar', async () => {
  const rutaCache = tmp();
  fs.writeFileSync(rutaCache, JSON.stringify({ 5: { title: 'viejo', description: '', tags: [] } }));
  let t = 1_000_000;
  let llamadas = 0;
  const op = { rutaCache, fetch: async () => { llamadas++; throw new Error('offline'); }, ritmo: { ultimo: 0 }, ahora: () => t, requeridos: true };
  const informe = {};
  const r = await detallesWorkshop(['5', '6'], { ...op, informe });
  assert.equal(r['5'].title, 'viejo');
  assert.equal(r['6'], undefined);
  assert.equal(informe.sinRed, true);
  assert.equal(llamadas, 1, 'no sigue con los requisitos tras el fallo');
  const guardado = JSON.parse(fs.readFileSync(rutaCache, 'utf8'));
  assert.deepEqual(guardado['5'], { title: 'viejo', description: '', tags: [] }, 'el mod no queda marcado');
  assert.equal(guardado['6'], undefined);
  t += 29 * 60_000;
  await detallesWorkshop(['6'], op);
  assert.equal(llamadas, 1, 'respeta la pausa de 30 min');
  t += 2 * 60_000;
  await detallesWorkshop(['6'], op);
  assert.equal(llamadas, 2, 'pasada la pausa vuelve a intentarlo');
  const sinRed = await detallesWorkshop(['6'], { rutaCache, red: false, fetch: () => assert.fail('no debe usar la red') });
  assert.equal(sinRed['6'], undefined);
});

test('detallesWorkshop: un 429, timeout o respuesta rota en los requisitos no cuenta como intento de una semana', async () => {
  const fallos = {
    limite: async () => ({ status: 429, ok: false, text: async () => '' }),
    timeout: async () => { throw new DOMException('timeout', 'TimeoutError'); },
    http: async () => ({ status: 503, ok: false, text: async () => '' }),
    rota: async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ response: {} }) }),
  };
  for (const [nombre, falla] of Object.entries(fallos)) {
    const rutaCache = tmp();
    let t = 1_000_000;
    fs.writeFileSync(rutaCache, JSON.stringify({ 1: { title: 'A', description: '', tags: [], leido: t } }));
    let bien = false;
    const fetch = (url, o) => (bien ? steamFalso({ hijos: { 1: ['2'] }, detalles: { 2: { title: 'B' } } }).fetch(url, o) : falla(url, o));
    const op = { rutaCache, fetch, requeridos: true, ...sinEspera().op, ritmo: { ultimo: 0 }, ahora: () => t };
    await detallesWorkshop(['1'], op);
    const c = JSON.parse(fs.readFileSync(rutaCache, 'utf8'));
    assert.equal(c['1'].requeridosIntento, undefined, `${nombre}: no se guarda como intento`);
    assert.equal(c['1'].requeridos, undefined, `${nombre}: no es lista vacía`);
    assert.ok(c._meta.limitadoHasta || c._meta.sinRedHasta, `${nombre}: pausa`);
    bien = true;
    t += 31 * 60_000;
    const r = await detallesWorkshop(['1'], op);
    assert.deepEqual(r['1'].requeridos, [{ id: '2', titulo: 'B' }], `${nombre}: reintenta tras 30 min`);
  }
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
  assert.deepEqual(r.avisos.filter((a) => a.requerido).map((a) => [a.nivel, a.tipo, a.requerido.id]), [['critico', 'requisito-workshop', '5'], ['critico', 'requisito-workshop', '7']]);
  assert.deepEqual(r.avisos.find((a) => a.tipo === 'requisitos-no-verificados').mods, ['Base.mod'], 'sin datos no es «sin requisitos»');
  assert.match(r.avisos[0].texto, /no está instalado/);
  assert.match(r.avisos[1].texto, /no activo/);
  assert.deepEqual(r.checklist, [{ tipo: 'importar-partida', mods: ['Ouro.mod'] }]);
  const vacio = revisarWorkshop(activos, instalados, {});
  assert.deepEqual([vacio.avisos.map((a) => [a.nivel, a.tipo, a.mods]), vacio.checklist], [[['info', 'requisitos-no-verificados', ['Ouro.mod', 'Base.mod']]], []]);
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

test('colecciones del usuario: desde el inventario solo lo decidido (ordenado/manual); desde steam-collections, la sección', async () => {
  const { desdeInventario, desdeColecciones } = await import('../src/colecciones.js');
  const inv = {
    colecciones: { 3741333183: { etiqueta: 'A', nombre: 'mods actuales' }, 3726810180: { etiqueta: 'B', nombre: 'mods de todo un poco' } },
    mods: [
      { id: '1', separador: '7.1', estado: 'manual', colecciones: 'AB' },
      { id: '2', separador: '5.2', estado: 'sugerido', colecciones: 'A' },
      { id: '3', separador: 'TRAD', estado: 'ordenado', colecciones: 'B' },
      { id: '4', separador: '10', estado: 'ordenado', colecciones: 'B' },
    ],
  };
  assert.deepEqual(desdeInventario(inv).mods, { 1: { s: '7.1', f: 'mods actuales' }, 4: { s: '10', f: 'mods de todo un poco' } });
  const col = { colecciones: [{ id: '9', titulo: 'Mía', mods: [{ id: '1', seccion: '8.2' }, { id: '2', seccion: null }] }] };
  assert.deepEqual(desdeColecciones(col), { version: 1, fuentes: [{ id: '9', nombre: 'Mía' }], mods: { 1: { s: '8.2', f: 'Mía' } } });
});
