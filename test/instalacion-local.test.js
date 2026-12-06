// LOCAL ONLY: reads the real Kenshi install of this computer (read-only). Skipped when Kenshi is not
// found (CI, other machines). Real mods are never copied into the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { rutasPorDefecto, listarMods } from '../src/rutas.js';
import { leerArchivoMod } from '../src/parser.js';
import { obtenerBase } from '../src/base.js';

const rutas = rutasPorDefecto();
const omitir = rutas.juego ? false : 'Kenshi no está instalado en esta PC';

test('instalación real: cada .mod y .base se lee entero (0 bytes sobrantes)', { skip: omitir }, () => {
  const archivos = [
    ...listarMods(rutas).map((m) => m.ruta),
    ...obtenerBase(rutas.juego).archivos.map((a) => path.join(rutas.juego, 'data', a.nombre)),
  ];
  assert.ok(archivos.length > 0);
  for (const ruta of archivos) {
    const r = leerArchivoMod(ruta, { campos: false });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.datos.bytesSobrantes, 0, `${path.basename(ruta)}: la lectura no terminó al final del archivo`);
  }
});

test('instalación real: base.json incluye Ark Haircuts y los cuatro archivos principales', { skip: omitir }, () => {
  const b = obtenerBase(rutas.juego);
  for (const o of ['ark haircuts.mod', 'gamedata.base', 'newwworld.mod', 'dialogue.mod', 'rebirth.mod']) assert.ok(b.origenes.includes(o), o);
  assert.deepEqual(b.errores, []);
});
