import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  marcaTiempo, planEscritura, diffOrden, fichaConfirmacion, textoModsCfg, kenshiAbierto,
  listarRespaldos, respaldarModsCfg, escribirModsCfg, restaurarRespaldo, infoRespaldo,
} from '../src/aplicar.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ap-'));
const cerrado = () => false;

test('marcaTiempo: AAAAMMDD-HHMMSS en hora local', () => {
  assert.equal(marcaTiempo(new Date(2026, 0, 5, 7, 8, 9)), '20260105-070809');
});

test('planEscritura: las líneas no instaladas se conservan antes de los fijos del final', () => {
  const { lineas, conservados } = planEscritura(['Viejo.mod', 'A.mod', 'KCF.mod'], ['B.mod', 'A.mod', 'KCF.mod'], new Set(['kcf.mod']));
  assert.deepEqual(lineas, ['B.mod', 'A.mod', 'Viejo.mod', 'KCF.mod']);
  assert.deepEqual(conservados, ['Viejo.mod']);
  assert.deepEqual(planEscritura(['X.mod'], ['A.mod']).lineas, ['A.mod', 'X.mod']);
});

test('diffOrden: un intercambio marca al que saltó, no al que quedó en su sitio; activados y sin cambios', () => {
  const detalle = [{ archivo: 'C.mod', motivos: ['sección 1'], seccion: '1' }];
  const d = diffOrden(['A.mod', 'B.mod', 'C.mod'], ['C.mod', 'B.mod', 'A.mod', 'N.mod'].slice(0, 3).concat('N.mod'), detalle, { cambiados: ['c.mod'] });
  // B stays at 2; A and C swapped around it: only one of them can stay, B is kept.
  assert.ok(!d.movidos.some((x) => x.archivo === 'B.mod'));
  assert.equal(d.movidos.length, 2);
  assert.deepEqual(d.activados.map((x) => x.archivo), ['N.mod']);
  assert.equal(d.filas[0].cambiadoDesdeUltimoAnalisis, true);
  assert.deepEqual(d.filas[0].motivos, ['sección 1']);
  // an insertion at the top shifts everyone but moves nobody
  const ins = diffOrden(['A.mod', 'B.mod', 'C.mod'], ['N.mod', 'A.mod', 'B.mod', 'C.mod']);
  assert.deepEqual([ins.movidos.length, ins.activados.length, ins.sinCambios], [0, 1, false]);
  assert.equal(diffOrden(['A.mod'], ['A.mod']).sinCambios, true);
  // swap of two adjacent: the one that really jumped is reported
  const sw = diffOrden(['X.mod', 'S.mod', 'A.mod'], ['A.mod', 'S.mod', 'X.mod']);
  assert.ok(!sw.movidos.some((x) => x.archivo === 'S.mod'), 'S sigue en la posición 2');
});

test('fichaConfirmacion depende del mods.cfg actual y de la propuesta', () => {
  const f = fichaConfirmacion('A.mod\r\n', ['A.mod']);
  assert.match(f, /^[0-9a-f]{10}$/);
  assert.notEqual(f, fichaConfirmacion('A.mod\r\nB.mod\r\n', ['A.mod']));
  assert.notEqual(f, fichaConfirmacion('A.mod\r\n', ['A.mod', 'B.mod']));
});

test('textoModsCfg conserva el fin de línea original (CRLF por defecto)', () => {
  assert.equal(textoModsCfg(['A.mod', 'B.mod'], 'X\r\n'), 'A.mod\r\nB.mod\r\n');
  assert.equal(textoModsCfg(['A.mod'], 'X\nY\n'), 'A.mod\n');
  assert.equal(textoModsCfg(['A.mod']), 'A.mod\r\n');
  assert.equal(textoModsCfg([], 'X\r\n'), '');
});

test('kenshiAbierto: tasklist / ps; si la comprobación falla, responde "abierto" (no escribir)', () => {
  const con = (salida) => ({ plataforma: 'win32', ejecutar: () => salida });
  assert.equal(kenshiAbierto(con('"kenshi_x64.exe","1234","Console","1","2,000,000 K"\r\n')), true);
  assert.equal(kenshiAbierto(con('INFO: No tasks are running which match the specified criteria.\r\n')), false);
  assert.equal(kenshiAbierto(con('INFORMACIÓN: no hay tareas ejecutándose que coincidan.\r\n')), false, 'otro idioma');
  assert.equal(kenshiAbierto({ plataforma: 'linux', ejecutar: (cmd) => (cmd === 'ps' ? 'bash\nkenshi_x64.exe\n' : '') }), true);
  assert.equal(kenshiAbierto({ plataforma: 'win32', ejecutar: () => { throw new Error('sin tasklist'); } }), true);
});

test('respaldos: nombre con fecha, sufijo si coincide el segundo, se conservan los 10 más nuevos', () => {
  const dir = tmp();
  const cfg = path.join(dir, 'mods.cfg');
  fs.writeFileSync(cfg, 'A.mod\r\n');
  const f = new Date(2026, 11, 6, 10, 0, 0);
  assert.equal(path.basename(respaldarModsCfg(cfg, { fecha: f }).respaldo), 'mods.cfg.20261206-100000.bak');
  assert.equal(path.basename(respaldarModsCfg(cfg, { fecha: f }).respaldo), 'mods.cfg.20261206-100000-1.bak');
  for (let s = 1; s <= 12; s++) respaldarModsCfg(cfg, { fecha: new Date(2026, 11, 6, 11, 0, s) });
  const lista = listarRespaldos(cfg).map((x) => path.basename(x));
  assert.equal(lista.length, 10);
  assert.equal(lista[0], 'mods.cfg.20261206-110012.bak', 'el más nuevo primero');
  assert.ok(!lista.includes('mods.cfg.20261206-100000.bak'), 'los viejos se borran');
  assert.deepEqual(respaldarModsCfg(path.join(dir, 'no-existe.cfg')), { respaldo: null, borrados: [] });
});

test('escribirModsCfg: exige el código de la vista previa y Kenshi cerrado; respalda y escribe atómico', () => {
  const dir = tmp();
  const cfg = path.join(dir, 'mods.cfg');
  const original = 'B.mod\r\nA.mod\r\n';
  fs.writeFileSync(cfg, original);
  const lineas = ['A.mod', 'B.mod'];
  const ficha = fichaConfirmacion(original, lineas);

  assert.throws(() => escribirModsCfg(cfg, lineas, { ficha: 'mal', abierto: cerrado }), /código de confirmación no coincide/);
  assert.throws(() => escribirModsCfg(cfg, lineas, { ficha, abierto: () => true }), /Kenshi está abierto/);
  assert.equal(fs.readFileSync(cfg, 'utf8'), original, 'nada escrito');
  assert.equal(listarRespaldos(cfg).length, 0, 'ni respaldo');

  const r = escribirModsCfg(cfg, lineas, { ficha, abierto: cerrado, fecha: new Date(2026, 0, 1, 0, 0, 0) });
  assert.equal(fs.readFileSync(cfg, 'utf8'), 'A.mod\r\nB.mod\r\n');
  assert.equal(fs.readFileSync(r.respaldo, 'utf8'), original);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'sin temporales');

  // the same code can not be reused: mods.cfg changed since the preview
  assert.throws(() => escribirModsCfg(cfg, lineas, { ficha, abierto: cerrado }), /código de confirmación no coincide/);
});

test('restaurarRespaldo: el más nuevo por defecto, respaldando antes el actual; con Kenshi abierto no', () => {
  const dir = tmp();
  const cfg = path.join(dir, 'mods.cfg');
  fs.writeFileSync(cfg, 'Viejo.mod\r\n');
  respaldarModsCfg(cfg, { fecha: new Date(2026, 0, 1, 0, 0, 0) });
  fs.writeFileSync(cfg, 'Nuevo.mod\r\n');
  assert.throws(() => restaurarRespaldo(cfg, { abierto: () => true }), /Kenshi está abierto/);
  const r = restaurarRespaldo(cfg, { abierto: cerrado, fecha: new Date(2026, 0, 2, 0, 0, 0) });
  assert.equal(fs.readFileSync(cfg, 'utf8'), 'Viejo.mod\r\n');
  assert.equal(fs.readFileSync(r.respaldoPrevio, 'utf8'), 'Nuevo.mod\r\n');
  assert.throws(() => restaurarRespaldo(path.join(tmp(), 'mods.cfg'), { abierto: cerrado }), /no hay un respaldo válido/);
  assert.throws(() => restaurarRespaldo(cfg, { respaldo: '../../etc/passwd', abierto: cerrado }), /no hay un respaldo válido/);
});

test('respaldos con motivo: «antes de aplicar» y «antes de restaurar»; los viejos sin motivo siguen valiendo', () => {
  const dir = tmp();
  const cfg = path.join(dir, 'mods.cfg');
  const texto = ['B.mod', 'A.mod', ''].join(String.fromCharCode(13, 10));
  fs.writeFileSync(cfg, texto);
  respaldarModsCfg(cfg, { fecha: new Date(2026, 0, 1, 9, 0, 0) }); // un respaldo antiguo, sin motivo
  const lineas = ['A.mod', 'B.mod'];
  const a = escribirModsCfg(cfg, lineas, { ficha: fichaConfirmacion(fs.readFileSync(cfg, 'utf8'), lineas), abierto: cerrado, fecha: new Date(2026, 0, 1, 10, 0, 0) });
  assert.equal(path.basename(a.respaldo), 'mods.cfg.20260101-100000.aplicar.bak');
  const r = restaurarRespaldo(cfg, { respaldo: path.basename(a.respaldo), abierto: cerrado, fecha: new Date(2026, 0, 1, 11, 30, 5) });
  assert.equal(path.basename(r.respaldoPrevio), 'mods.cfg.20260101-113005.restaurar.bak');
  assert.equal(fs.readFileSync(cfg, 'utf8'), texto);
  assert.deepEqual(listarRespaldos(cfg).map((f) => infoRespaldo(f)), [
    { fecha: '2026-01-01 11:30:05', motivo: 'restaurar' },
    { fecha: '2026-01-01 10:00:00', motivo: 'aplicar' },
    { fecha: '2026-01-01 09:00:00', motivo: null },
  ]);
  assert.equal(path.basename(respaldarModsCfg(cfg, { fecha: new Date(2026, 0, 1, 10, 0, 0), motivo: 'aplicar' }).respaldo), 'mods.cfg.20260101-100000-1.aplicar.bak', 'mismo segundo: sufijo');
  assert.equal(infoRespaldo('mods.cfg.20260101-100000-1.aplicar.bak').motivo, 'aplicar');
  assert.equal(infoRespaldo('mods.cfg.bak'), null);
  assert.throws(() => respaldarModsCfg(cfg, { motivo: 'x' }), /motivo de respaldo no válido/);
});
