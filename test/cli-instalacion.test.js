// End-to-end with a fake Kenshi install (temporary folder, synthetic .mod files): preview ->
// aplicar with the code -> confirmar -> respaldos -> restaurar. Never touches a real install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { escribirMod, registros } from './helpers/generador-mod.js';
import { analizarInstalacion } from '../src/analisis.js';
import { kenshiAbierto } from '../src/aplicar.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

function instalacion({ conflicto = false } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-inst-'));
  const juego = path.join(raiz, 'Kenshi');
  const workshop = path.join(raiz, 'workshop');
  fs.mkdirSync(path.join(juego, 'data'), { recursive: true });
  fs.mkdirSync(workshop);
  const mod = (nombre, def, tags = []) => {
    const dir = path.join(juego, 'mods', nombre.replace(/\.mod$/, ''));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, nombre), escribirMod(def));
    if (tags.length) fs.writeFileSync(path.join(dir, `_${nombre.replace(/\.mod$/, '')}.info`), `<ModData><id>0</id><tags>${tags.map((t) => `<string>${t}</string>`).join('')}</tags></ModData>`);
  };
  mod('Armaduras.mod', { registros: registros('ARMOUR', 'Armaduras.mod', 30) }, ['Clothing/Armour']);
  mod('Armaduras patch.mod', { dependencias: ['Armaduras.mod'], registros: registros('ARMOUR', 'Armaduras.mod', 5) });
  mod('Peinados.mod', { registros: registros('HEAD', 'Peinados.mod', 30) });
  // conflicto: Dudoso.mod and Rival.mod set the same base-game field to different values (a real
  // conflict), so Dudoso's low-confidence section has to wait for confirmation.
  const pan = (valor) => ({ tipo: 'ITEM', nombre: 'Bread', stringID: '1946-gamedata.base', int: { value: valor } });
  mod('Dudoso.mod', { registros: [...registros('ARMOUR', 'Dudoso.mod', 5), ...registros('TOWN', 'Dudoso.mod', 5), ...(conflicto ? [pan(1)] : [])] });
  if (conflicto) mod('Rival.mod', { registros: [...registros('HEAD', 'Rival.mod', 30), pan(2)] });
  fs.writeFileSync(path.join(juego, 'data', 'mods.cfg'), `Armaduras patch.mod\r\nDudoso.mod\r\nArmaduras.mod\r\nNoInstalado.mod\r\nPeinados.mod\r\n${conflicto ? 'Rival.mod\r\n' : ''}`);
  const cache = path.join(raiz, 'datos', 'cache');
  const base = ['--juego', juego, '--workshop', workshop, '--cache', cache];
  const cli = (...a) => execFileSync(process.execPath, [CLI, ...a, ...base], { encoding: 'utf8' });
  return { juego, workshop, cache, cli, cfg: path.join(juego, 'data', 'mods.cfg'), overrides: path.join(raiz, 'datos', 'overrides.json') };
}

test('analizarInstalacion: baja confianza sin conflictos reales se coloca sola, marcada automática', () => {
  const x = instalacion();
  const a = analizarInstalacion({ juego: x.juego, workshop: x.workshop }, { dirCache: x.cache, rutaOverrides: x.overrides });
  const dudoso = a.detalle.find((d) => d.archivo === 'Dudoso.mod');
  assert.equal(dudoso.confianza, 'baja');
  assert.deepEqual([dudoso.automatico, dudoso.porConfirmar, dudoso.seccionSugerida], [true, false, null]);
  assert.equal(dudoso.seccion, '8.2', 'empate: la sección de más abajo');
  assert.deepEqual(a.lineas, ['Peinados.mod', 'Armaduras.mod', 'Armaduras patch.mod', 'Dudoso.mod', 'NoInstalado.mod']);
  assert.match(dudoso.explicacion, / → /);
});

test('analizarInstalacion: baja confianza con conflicto real no se mueve, parche pegado, línea no instalada conservada', () => {
  const x = instalacion({ conflicto: true });
  const a = analizarInstalacion({ juego: x.juego, workshop: x.workshop }, { dirCache: x.cache, rutaOverrides: x.overrides });
  assert.deepEqual(a.lineas, ['Peinados.mod', 'Dudoso.mod', 'Rival.mod', 'Armaduras.mod', 'Armaduras patch.mod', 'NoInstalado.mod']);
  const dudoso = a.detalle.find((d) => d.archivo === 'Dudoso.mod');
  assert.equal(dudoso.confianza, 'baja');
  assert.deepEqual([dudoso.automatico, dudoso.porConfirmar], [false, true]);
  assert.ok(dudoso.seccionSugerida, 'sugerida, sin aplicar');
  assert.equal(dudoso.fijoEnPosicion, 2, 'se queda en su posición de mods.cfg');
  assert.equal(dudoso.opciones.length, 2, 'las dos primeras opciones');
  assert.ok(dudoso.evidencia.length >= 2, 'evidencia por sección');
  assert.equal(a.escribible, true);
});

test('CLI: preview -> aplicar con el código -> confirmar -> restaurar', { skip: kenshiAbierto() && 'Kenshi está abierto: no se prueba la escritura' }, () => {
  const x = instalacion({ conflicto: true });
  const original = fs.readFileSync(x.cfg, 'utf8');
  const vista = x.cli('preview');
  assert.match(vista, /Se mueven/);
  assert.match(vista, /Confianza baja: no se mueven hasta que confirmes la sección \(1\)/);
  const ficha = /aplicar --confirmar ([0-9a-f]{10})/.exec(vista)[1];
  assert.equal(fs.readFileSync(x.cfg, 'utf8'), original, 'la vista previa no escribe');

  assert.throws(() => x.cli('aplicar'), /falta --confirmar/);
  assert.throws(() => x.cli('aplicar', '--confirmar', '0000000000'), /no coincide/);
  const r = JSON.parse(x.cli('aplicar', '--confirmar', ficha));
  assert.equal(r.escrito, true);
  assert.equal(fs.readFileSync(x.cfg, 'utf8'), 'Peinados.mod\r\nDudoso.mod\r\nRival.mod\r\nArmaduras.mod\r\nArmaduras patch.mod\r\nNoInstalado.mod\r\n');
  assert.equal(fs.readFileSync(r.respaldo, 'utf8'), original);

  // confirm the suggestion of the low-confidence mod: it becomes an override and can move
  const c = JSON.parse(x.cli('confirmar', 'Dudoso'));
  assert.equal(c.clave, 'dudoso.mod');
  assert.deepEqual(JSON.parse(fs.readFileSync(x.overrides, 'utf8')).mods['dudoso.mod'], { seccion: c.seccion });
  assert.doesNotMatch(x.cli('preview'), /Confianza baja/);
  assert.throws(() => x.cli('confirmar', 'Dudoso', '--seccion', '99'), /no existe/);

  assert.equal(JSON.parse(x.cli('respaldos')).respaldos.length, 1);
  assert.match(x.cli('restaurar'), /añade --si/);
  x.cli('restaurar', '--si');
  assert.equal(fs.readFileSync(x.cfg, 'utf8'), original);
  assert.equal(JSON.parse(x.cli('respaldos')).respaldos.length, 2, 'restaurar respalda antes el actual');
});

test('CLI: aplicar rechaza --todos', () => {
  const x = instalacion();
  assert.throws(() => x.cli('aplicar', '--confirmar', 'x', '--todos'), /no admite --todos/);
});
