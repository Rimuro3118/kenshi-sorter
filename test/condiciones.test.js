import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilarCondicion, evaluar, patronArchivo } from '../src/condiciones.js';

const ctx = (extra = {}) => {
  const porTipo = extra.porTipo || {};
  return {
    porTipo,
    pesoTipo: (t) => (t === 'DIALOGUE_LINE' ? 0.1 : 1),
    totalPonderado: Object.entries(porTipo).reduce((n, [t, v]) => n + (t === 'DIALOGUE_LINE' ? 0.1 : 1) * (v.nuevos + v.editados), 0),
    tags: [], titulo: '', desc: '', archivos: [], dependencias: 0,
    ...extra,
  };
};
const ev = (c, x) => evaluar(compilarCondicion(c), x);

test('átomos de registros: tipo, nuevo, editado y proporción', () => {
  const x = ctx({ porTipo: { RACE: { nuevos: 1, editados: 0 }, ARMOUR: { nuevos: 0, editados: 3 } } });
  assert.equal(ev({ registro: 'RACE' }, x), true);
  assert.equal(ev({ nuevo: 'RACE' }, x), true);
  assert.equal(ev({ editado: 'RACE' }, x), false);
  assert.equal(ev({ editado: 'ARMOUR' }, x), true);
  assert.equal(ev({ nuevo: 'WEAPON' }, x), false);
  assert.equal(ev({ proporcion: { tipo: 'ARMOUR', min: 75 } }, x), true);
  assert.equal(ev({ proporcion: { tipo: 'ARMOUR', min: 76 } }, x), false);
  assert.equal(ev({ registros: true }, x), true);
  assert.equal(ev({ registros: true }, ctx()), false);
});

test('listas todos / alguno / ninguno, anidadas', () => {
  const x = ctx({ porTipo: { RACE: { nuevos: 1, editados: 0 }, HEAD: { nuevos: 2, editados: 0 } } });
  // nuevo:RACE AND (HEAD OR ANIMATION)
  assert.equal(ev({ todos: [{ nuevo: 'RACE' }], alguno: [{ registro: 'HEAD' }, { registro: 'ANIMATION' }] }, x), true);
  assert.equal(ev({ todos: [{ nuevo: 'RACE' }], alguno: [{ registro: 'WEAPON' }, { registro: 'ANIMATION' }] }, x), false);
  // NOT nuevo:RACE
  assert.equal(ev({ ninguno: [{ nuevo: 'RACE' }] }, x), false);
  // (NOT registros) OR DIALOGUE_LINE >= 60 %
  const c = { alguno: [{ ninguno: [{ registros: true }] }, { proporcion: { tipo: 'DIALOGUE_LINE', min: 60 } }] };
  assert.equal(ev(c, ctx()), true, 'sin registros');
  assert.equal(ev(c, ctx({ porTipo: { DIALOGUE_LINE: { nuevos: 100, editados: 0 } } })), true);
  assert.equal(ev(c, ctx({ porTipo: { DIALOGUE_LINE: { nuevos: 100, editados: 0 }, ARMOUR: { nuevos: 10, editados: 0 } } })), false, 'el diálogo pesa 0,1');
  assert.equal(ev({}, x), true, 'condición vacía = verdadera');
  assert.equal(ev({ alguno: [] }, x), true, '"alguno" vacío no bloquea');
});

test('tags, título, texto, archivos y dependencias', () => {
  const x = ctx({ tags: ['clothing/armour'], titulo: 'better armor set', desc: 'adds a ui-free hud', archivos: ['meshes/a.mesh', 'plugin.dll', 'data/zones/x.zone'], dependencias: 2 });
  assert.equal(ev({ tag: 'Clothing/Armour' }, x), true);
  assert.equal(ev({ titulo: 'armor' }, x), true);
  assert.equal(ev({ titulo: 'arm' }, x), false, 'palabra completa');
  assert.equal(ev({ titulo: 'hud' }, x), false, 'el título no mira la descripción');
  assert.equal(ev({ texto: 'hud' }, x), true);
  assert.equal(ev({ archivo: '*.dll' }, x), true);
  assert.equal(ev({ archivo: 'zones/**' }, x), true);
  assert.equal(ev({ archivo: 'meshes' }, x), true);
  assert.equal(ev({ dependencias: true }, x), true);
  assert.equal(patronArchivo('*.ZONE')('a/b.zone'), true);
});

test('errores claros: expresiones de texto, átomos desconocidos y tipos en minúsculas', () => {
  assert.throws(() => compilarCondicion('ANIMATION AND NOT nuevo:RACE', 'sección 2 (requiere)'), /sección 2 \(requiere\): las condiciones no admiten expresiones de texto/);
  assert.throws(() => compilarCondicion({ todos: [{ foo: 1 }] }, 'x'), /x > todos\[0\]: átomo desconocido "foo"/);
  assert.throws(() => compilarCondicion({ registro: 'armour' }), /MAYÚSCULAS/);
  assert.throws(() => compilarCondicion({ todos: { registro: 'A' } }), /"todos" debe ser una lista/);
  assert.throws(() => compilarCondicion({ registro: 'A', nuevo: 'B' }), /una sola clave/);
  assert.throws(() => compilarCondicion({ proporcion: { tipo: 'A', min: 150 } }), /entre 0 y 100/);
  assert.throws(() => compilarCondicion({ registros: false }), /solo admite true/);
});
