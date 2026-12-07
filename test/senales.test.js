import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsearInfo, leerInfo, listarArchivosMod, construirSenales } from '../src/senales.js';
import { leerModBuffer } from '../src/parser.js';
import { cargarReglas, clasificarTodos } from '../src/clasificador.js';
import { construirEntradas } from '../src/entradas.js';
import { ordenar } from '../src/ordenador.js';
import { escribirMod, registros } from './helpers/generador-mod.js';

const INFO = `<?xml version="1.0"?>
<ModData xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <id>1294785581</id>
  <mod>Stolzy</mod>
  <title>Remnant Warden&apos;s Bounty &amp; Mod</title>
  <tags>
    <string>Buildings</string>
    <string>Clothing/Armour</string>
  </tags>
</ModData>`;

test('construirSenales: lo que viene de un mod no instalado, no base y no requerido cuenta como propio (fusionado)', () => {
  const base = new Set(['gamedata.base']);
  const datos = leerModBuffer(escribirMod({
    dependencias: ['Requerido.mod'],
    registros: [...registros('FACTION', 'leviathan armour.mod', 1), ...registros('SQUAD_TEMPLATE', 'leviathan armour.mod', 2),
      ...registros('ARMOUR', 'Requerido.mod', 1), ...registros('ARMOUR', 'Instalado.mod', 1)],
  }));
  const leido = { archivo: 'Arachnids.mod', estado: 'ok', datos };
  const s = construirSenales(leido, base, { instalados: new Set(['arachnids.mod', 'instalado.mod']) });
  assert.deepEqual(s.registros.porTipo, { FACTION: { nuevos: 1, editados: 0 }, SQUAD_TEMPLATE: { nuevos: 2, editados: 0 }, ARMOUR: { nuevos: 0, editados: 2 } });
  assert.deepEqual(s.editados.map((e) => e.tipo), ['ARMOUR', 'ARMOUR']);
  const sin = construirSenales(leido, base);
  assert.equal(sin.registros.porTipo.FACTION.nuevos, 0, 'sin lista de instalados no se supone nada');
});

test('parsearInfo: id, título con entidades y tags; id 0 o ausente = null', () => {
  assert.deepEqual(parsearInfo(INFO), { workshopId: '1294785581', titulo: "Remnant Warden's Bounty & Mod", tags: ['Buildings', 'Clothing/Armour'] });
  assert.deepEqual(parsearInfo('<ModData><id>0</id></ModData>'), { workshopId: null, titulo: null, tags: [] });
  assert.deepEqual(parsearInfo('basura'), { workshopId: null, titulo: null, tags: [] });
});

test('leerInfo y listarArchivosMod: "_Nombre.info", archivos neutros fuera, rutas normalizadas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-sn-'));
  const mod = path.join(dir, 'Stolzy.mod');
  fs.writeFileSync(mod, '');
  fs.writeFileSync(path.join(dir, '_Stolzy.info'), INFO);
  fs.writeFileSync(path.join(dir, '_Stolzy.img'), '');
  fs.mkdirSync(path.join(dir, 'Weapons', 'Meshes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Weapons', 'Meshes', 'Sword.MESH'), '');
  fs.writeFileSync(path.join(dir, 'Captain.bod2'), '');
  fs.writeFileSync(path.join(dir, 'leeme.txt'), '');
  assert.equal(leerInfo(mod).workshopId, '1294785581');
  assert.equal(leerInfo(path.join(dir, 'Otro.mod')), null);
  assert.deepEqual(listarArchivosMod(mod), ['captain.bod2', 'weapons/meshes/sword.mesh']);
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  assert.deepEqual(listarArchivosMod(path.join(data, 'x.mod')), [], 'un mod suelto en data/ no recorre la carpeta del juego');
});

test('construirSenales: nuevos frente a editados (vanilla + otros), descripción, tags; ilegible sin registros', () => {
  const base = new Set(['gamedata.base']);
  const datos = leerModBuffer(escribirMod({
    dependencias: ['Otro.mod'],
    descripcion: 'Armaduras nuevas',
    registros: [...registros('ARMOUR', 'Mio.mod', 3), ...registros('ARMOUR', 'gamedata.base', 2), ...registros('WEAPON', 'Otro.mod', 1)],
  }));
  const s = construirSenales({ archivo: 'Mio.mod', estado: 'ok', datos, workshopId: null }, base, { info: parsearInfo(INFO), archivos: ['a.mesh'] });
  assert.deepEqual(s.registros, { total: 6, porTipo: { ARMOUR: { nuevos: 3, editados: 2 }, WEAPON: { nuevos: 0, editados: 1 } } });
  assert.deepEqual([s.workshopId, s.titulo, s.descripcion, s.tags, s.dependencias, s.archivos], ['1294785581', "Remnant Warden's Bounty & Mod", 'Armaduras nuevas', ['Buildings', 'Clothing/Armour'], ['Otro.mod'], ['a.mesh']]);
  const roto = construirSenales({ archivo: 'Roto.mod', estado: 'ilegible' }, base);
  assert.deepEqual([roto.titulo, roto.registros.total, roto.tags], ['Roto', 0, []]);
});

test('de extremo a extremo: clasificador + ordenador con el secciones.json real', () => {
  const base = new Set(['gamedata.base']);
  const leido = (archivo, def, workshopId = null) => ({ archivo, workshopId, estado: 'ok', datos: leerModBuffer(escribirMod(def)) });
  const leidos = [
    leido('Armaduras.mod', { registros: registros('ARMOUR', 'Armaduras.mod', 20) }),
    leido('Misterio.mod', { registros: [] }),
    leido('UWE.mod', { registros: registros('TOWN', 'UWE.mod', 5) }, '2142406806'),
    leido('Armaduras patch.mod', { dependencias: ['Armaduras.mod'], registros: registros('ARMOUR', 'Armaduras.mod', 5) }),
    leido('Peinados.mod', { registros: registros('HEAD', 'Peinados.mod', 20) }),
  ];
  const cfg = ['UWE.mod', 'Armaduras.mod', 'Misterio.mod', 'Armaduras patch.mod', 'Peinados.mod'];
  const senales = leidos.map((m) => construirSenales(m, base));
  const clasificacion = clasificarTodos(senales, cargarReglas(), { usarGuias: false });
  assert.equal(clasificacion['misterio.mod'].seccion, null, 'sin evidencia: sin clasificar');
  const r = ordenar(construirEntradas(leidos, cfg, base, { secciones: clasificacion }), { base });
  assert.deepEqual(r.orden, ['Peinados.mod', 'Armaduras.mod', 'Armaduras patch.mod', 'Misterio.mod', 'UWE.mod']);
  const d = Object.fromEntries(r.detalle.map((x) => [x.archivo, x]));
  assert.equal(d['Misterio.mod'].seccionHeredada, 'Armaduras.mod', 'conserva su lugar junto al de arriba');
  assert.equal(d['Armaduras patch.mod'].padre, 'Armaduras.mod');
  assert.match(d['UWE.mod'].motivos.join(' '), /mega-mod anclado/);
});
