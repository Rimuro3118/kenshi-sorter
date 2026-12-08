import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordenar, tipoHermano, compararSecciones } from '../src/ordenador.js';

// m('A.mod', '7.1', 0, {...}) -> mod in section 7.1, currently at position 0
const m = (archivo, seccion, posActual, extra = {}) => ({ archivo, seccion, posActual, confianza: 'media', ...extra });
const orden = (mods, op) => ordenar(mods, op).orden;
const tipos = (r) => r.avisos.map((a) => a.tipo);

test('compararSecciones: macro, sub y numérico', () => {
  assert.ok(compararSecciones('7', '7.1') < 0);
  assert.ok(compararSecciones('7.1', '7.3') < 0);
  assert.ok(compararSecciones('9', '10') < 0, 'numérico, no alfabético');
  assert.ok(compararSecciones('3.2', '7') < 0);
  assert.equal(compararSecciones('7.1', '7.1'), 0);
});

test('orden de secciones con un mod en cada una: 1, 1.1, 2 … 9.8, 10, 10.1, 11, 12 (no 2, 11, 12 antes que 1.1)', () => {
  const codigos = ['1', '1.1', '1.2', '1.3', '1.4', '2', '3', '3.1', '4', '5', '5.1', '6', '6.2', '6.2.1', '7', '7.1', '8', '8.2', '9', '9.1', '9.8', '10', '10.1', '10.2', '11', '12'];
  // entrada al revés y con claves que un objeto JS ordenaría mal ('2', '11', '12' son enteras)
  const mods = [...codigos].reverse().map((s, i) => m(`S${s}.mod`, s, i));
  assert.deepEqual(orden(mods), codigos.map((s) => `S${s}.mod`));
  assert.deepEqual([...codigos].reverse().sort(compararSecciones), codigos);
});

test('tipoHermano: 0 registros, >80 %, zona gris 60–80 % y <60 %', () => {
  assert.equal(tipoHermano({ total: 0, ediciones: 0 }, 'Better Meshes.mod').tipo, 'addon');
  assert.equal(tipoHermano({ total: 0, ediciones: 0 }, 'Reaver_Female Armor Fix.mod').tipo, 'fix', 'guion bajo no tapa la palabra');
  assert.equal(tipoHermano({ total: 10, ediciones: 9 }, 'Cosas.mod').tipo, 'fix');
  assert.equal(tipoHermano({ total: 10, ediciones: 7 }, 'Cosas.mod').tipo, 'addon', 'zona gris sin palabra');
  assert.equal(tipoHermano({ total: 10, ediciones: 7 }, 'Cosas nerf.mod').tipo, 'fix', 'zona gris con palabra');
  assert.equal(tipoHermano({ total: 10, ediciones: 6 }, 'X tweak.mod').tipo, 'fix', '60 % exacto es zona gris');
  assert.equal(tipoHermano({ total: 10, ediciones: 5 }, 'X patch.mod').tipo, 'addon', '<60 %: el nombre no cuenta');
  assert.equal(tipoHermano({ total: 10, ediciones: 9 }, 'Prefix.mod').tipo, 'fix');
  assert.equal(tipoHermano({ total: 0 }, 'Prefixed.mod').tipo, 'addon', 'palabra completa: "Prefixed" no es fix');
});

test('raíces: sección, luego posición en guías, luego posición actual', () => {
  assert.deepEqual(
    orden([m('Econ.mod', '10', 0), m('Armas.mod', '7.3', 1), m('Armad.mod', '7.1', 2), m('UI.mod', '1', 3), m('Razas.mod', '3', 4)]),
    ['UI.mod', 'Razas.mod', 'Armad.mod', 'Armas.mod', 'Econ.mod'],
  );
  assert.deepEqual(orden([m('B.mod', '7.1', 0, { posGuia: 0.9 }), m('A.mod', '7.1', 1, { posGuia: 0.2 }), m('C.mod', '7.1', 2)]), ['A.mod', 'C.mod', 'B.mod']);
  assert.deepEqual(orden([m('X.mod', '8', 0, { anclaje: { posicion: 0.96 } }), m('Y.mod', '8', 1, { posGuia: 0.9 })]), ['Y.mod', 'X.mod'], 'anclaje = posición fija en su sección');
});

test('parche con dos padres: va después de ambos, pegado al más bajo, con sus hijos', () => {
  const r = ordenar([
    m('Raza.mod', '3.1', 0),
    m('Puente.mod', '9', 1, { dependencias: ['Raza.mod', 'Armas.mod'] }),
    m('Nieto.mod', '9', 2, { dependencias: ['Puente.mod'] }),
    m('Medio.mod', '5', 3),
    m('Armas.mod', '7.1', 4),
    m('Final.mod', '10', 5),
  ]);
  assert.deepEqual(r.orden, ['Raza.mod', 'Medio.mod', 'Armas.mod', 'Puente.mod', 'Nieto.mod', 'Final.mod']);
  assert.deepEqual(r.detalle.map((d) => [d.archivo, d.padre, d.nivel]), [
    ['Raza.mod', null, 0], ['Medio.mod', null, 0], ['Armas.mod', null, 0],
    ['Puente.mod', 'Armas.mod', 1], ['Nieto.mod', 'Puente.mod', 2], ['Final.mod', null, 0],
  ]);
  assert.deepEqual(r.avisos, []);
});

test('hermanos: addons antes que fixes, cada uno con su subárbol (en profundidad)', () => {
  const r = ordenar([
    m('Base.mod', '3', 0),
    m('Base Fix.mod', '9', 1, { dependencias: ['Base.mod'], registros: { total: 10, ediciones: 10 } }),
    m('Addon.mod', '9', 2, { dependencias: ['Base.mod'], registros: { total: 10, ediciones: 1 } }),
    m('Addon Extra.mod', '9', 3, { dependencias: ['Addon.mod'] }),
    m('Otro.mod', '7', 4),
  ]);
  assert.deepEqual(r.orden, ['Base.mod', 'Addon.mod', 'Addon Extra.mod', 'Base Fix.mod', 'Otro.mod']);
  assert.equal(r.detalle.find((d) => d.archivo === 'Base Fix.mod').tipoHermano, 'fix');
});

test('la sección del parche no lo separa de su padre (el [9] es solo una vista)', () => {
  assert.deepEqual(orden([m('Base.mod', '3', 0), m('Otro.mod', '7', 1), m('Base patch.mod', '9', 2, { dependencias: ['Base.mod'] })]), ['Base.mod', 'Base patch.mod', 'Otro.mod']);
});

test('padre faltante: aviso crítico y el mod sigue como raíz; dependencias del juego base no cuentan', () => {
  const r = ordenar([m('A.mod', '7', 0, { dependencias: ['gamedata.base', 'rebirth.mod', 'NoEsta.mod'] }), m('B.mod', '1', 1)], { base: new Set(['gamedata.base', 'rebirth.mod']) });
  assert.deepEqual(r.orden, ['B.mod', 'A.mod']);
  assert.deepEqual(r.avisos.map((a) => [a.nivel, a.tipo, a.mods[0]]), [['critico', 'padre-faltante', 'A.mod']]);
});

test('ciclo de requisitos: se rompe la arista que viola el orden de secciones', () => {
  // A (1) needs B (7) and B needs A: "A after B" violates the pyramid (A belongs higher).
  const r = ordenar([m('A.mod', '1', 0, { dependencias: ['B.mod'] }), m('B.mod', '7', 1, { dependencias: ['A.mod'] })]);
  assert.deepEqual(r.orden, ['A.mod', 'B.mod']);
  assert.deepEqual(r.descartadas.map((d) => [d.mod, d.despuesDe]), [['A.mod', 'B.mod']]);
  assert.match(r.avisos[0].texto, /viola el orden de secciones/);
  assert.equal(r.avisos[0].nivel, 'critico');
});

test('ciclo sin violación de secciones: cae la arista del mod con menor confianza; empate => alfabético', () => {
  const ciclo = (ca, cb) => ordenar([m('B.mod', '7', 0, { dependencias: ['A.mod'], confianza: cb }), m('A.mod', '7', 1, { dependencias: ['B.mod'], confianza: ca })]);
  let r = ciclo('alta', 'baja');
  assert.deepEqual(r.descartadas.map((d) => d.mod), ['B.mod'], 'B tiene menor confianza: se ignora su requisito');
  assert.deepEqual(r.orden, ['B.mod', 'A.mod']);
  r = ciclo('media', 'media');
  assert.deepEqual(r.descartadas.map((d) => d.mod), ['A.mod'], 'empate: alfabético');
  assert.deepEqual(r.orden, ['A.mod', 'B.mod']);
  // determinism: same result whatever the input order
  assert.deepEqual(ordenar([m('A.mod', '7', 1, { dependencias: ['B.mod'] }), m('B.mod', '7', 0, { dependencias: ['A.mod'] })]).orden, r.orden);
});

test('override despuesDe / antesDe se respeta; contra un requisito duro se descarta con aviso', () => {
  assert.deepEqual(orden([m('A.mod', '1', 0), m('B.mod', '7', 1, { override: { antesDe: ['A.mod'] } })]), ['B.mod', 'A.mod']);
  assert.deepEqual(orden([m('A.mod', '1', 0, { override: { despuesDe: ['B.mod'] } }), m('B.mod', '7', 1)]), ['B.mod', 'A.mod']);
  const r = ordenar([m('Hijo.mod', '1', 0, { dependencias: ['Padre.mod'], override: { antesDe: ['Padre.mod'] } }), m('Padre.mod', '7', 1)]);
  assert.deepEqual(r.orden, ['Padre.mod', 'Hijo.mod'], 'el requisito manda');
  assert.deepEqual(tipos(r), ['override-descartado']);
});

test('fijar con vecino guardado: se pega bajo él aunque el orden actual haya cambiado', () => {
  // Pinned under "Econ.mod" back then; today mods.cfg has UI.mod above it.
  const r = ordenar([m('UI.mod', '1', 0), m('Fijo.mod', '1', 1, { override: { fijar: true, fijadoBajo: 'Econ.mod' } }), m('Econ.mod', '10', 2)]);
  assert.deepEqual(r.orden, ['UI.mod', 'Econ.mod', 'Fijo.mod']);
  assert.deepEqual(r.avisos, []);
  // saved as first of the list
  assert.deepEqual(orden([m('UI.mod', '1', 0), m('Fijo.mod', '10', 1, { override: { fijar: true, fijadoBajo: null } })]), ['Fijo.mod', 'UI.mod']);
});

test('fijar con vecino que ya no está instalado: aviso y se usa la posición actual', () => {
  const r = ordenar([m('Econ.mod', '10', 0), m('Fijo.mod', '1', 1, { override: { fijar: true, fijadoBajo: 'Borrado.mod' } }), m('UI.mod', '1', 2)]);
  assert.deepEqual(r.orden, ['UI.mod', 'Econ.mod', 'Fijo.mod']);
  assert.deepEqual(r.avisos.map((a) => [a.tipo, a.nivel]), [['fijado-vecino-ausente', 'aviso']]);
});

test('fijar sin vecino guardado (formato antiguo): queda pegado bajo su vecino actual de arriba', () => {
  const r = ordenar([m('Econ.mod', '10', 0), m('Fijo.mod', '1', 1, { override: { fijar: true } }), m('UI.mod', '1', 2)]);
  assert.deepEqual(r.orden, ['UI.mod', 'Econ.mod', 'Fijo.mod']);
  assert.match(r.detalle[2].motivos[0], /fijado por ti bajo Econ\.mod/);
  assert.deepEqual(orden([m('Primero.mod', '10', 0, { override: { fijar: true } }), m('UI.mod', '1', 1)]), ['Primero.mod', 'UI.mod']);
});

test('arista blanda (objetos ajenos editados): se respeta, se descarta si choca, o solo avisa si falta el dueño', () => {
  // respected: Editor goes after Dueno although its section is higher in the pyramid
  let r = ordenar([m('Editor.mod', '1', 0, { duenosEditados: { 'Dueno.mod': 4 } }), m('Dueno.mod', '7', 1)]);
  assert.deepEqual(r.orden, ['Dueno.mod', 'Editor.mod']);
  assert.match(r.detalle[1].motivos.join(' '), /después de Dueno\.mod \(objetos suyos editados\)/);
  // clashes with a hard dependency (Dueno requires Editor): discarded with warning
  r = ordenar([m('Editor.mod', '1', 0, { duenosEditados: { 'Dueno.mod': 4 } }), m('Dueno.mod', '7', 1, { dependencias: ['Editor.mod'] })]);
  assert.deepEqual(r.orden, ['Editor.mod', 'Dueno.mod']);
  assert.deepEqual(tipos(r), ['arista-blanda-descartada']);
  // owner not installed: warning only; base owners (Ark Haircuts) are ignored silently
  r = ordenar([m('Editor.mod', '1', 0, { duenosEditados: { 'aes - alpha.mod': 15, 'ark haircuts.mod': 3 } })], { base: new Set(['ark haircuts.mod']) });
  assert.deepEqual(r.avisos.map((a) => [a.tipo, a.nivel]), [['dueno-no-instalado', 'info']], 'los objetos vienen dentro del propio mod');
});

test('sin clasificar: hereda la sección del clasificado de arriba y conserva su lugar', () => {
  const r = ordenar([
    m('Econ.mod', '10', 0),
    m('Raro.mod', null, 1),
    m('Armas.mod', '7', 2),
    m('Misterio.mod', null, 3),
    m('UI.mod', '1', 4),
  ]);
  assert.deepEqual(r.orden, ['UI.mod', 'Armas.mod', 'Misterio.mod', 'Econ.mod', 'Raro.mod']);
  assert.equal(r.detalle.find((d) => d.archivo === 'Raro.mod').seccionHeredada, 'Econ.mod');
  // nothing classified above: inherits from the first classified below
  assert.deepEqual(orden([m('Arriba.mod', null, 0), m('Armas.mod', '7', 1), m('UI.mod', '1', 2)]), ['UI.mod', 'Arriba.mod', 'Armas.mod']);
});

test('mod nuevo sin clasificar: al final (antes de los fijos del final) y marcado para revisión', () => {
  const r = ordenar([
    m('KCF.mod', null, 2, { fijo: 'ultimo' }),
    m('Nuevo.mod', null, null),
    m('A.mod', '7', 0),
    m('KLOO.mod', null, 1, { fijo: 'primero' }),
    m('Nuevo clasificado.mod', '1', null),
  ]);
  assert.deepEqual(r.orden, ['KLOO.mod', 'Nuevo clasificado.mod', 'A.mod', 'Nuevo.mod', 'KCF.mod']);
  assert.equal(r.detalle.find((d) => d.archivo === 'Nuevo.mod').revisar, true);
  assert.deepEqual(tipos(r), ['nuevo-sin-clasificar']);
});

test('mod con 0 registros (solo assets) bajo su padre: el nombre decide addon o fix', () => {
  const r = ordenar([
    m('Armor.mod', '7', 0),
    m('Armor Fix.mod', '9', 1, { dependencias: ['Armor.mod'], registros: { total: 0, ediciones: 0 } }),
    m('Armor Retexture.mod', '9', 2, { dependencias: ['Armor.mod'], registros: { total: 0, ediciones: 0 } }),
  ]);
  assert.deepEqual(r.orden, ['Armor.mod', 'Armor Retexture.mod', 'Armor Fix.mod']);
});

test('mod en zona gris (60–80 % de ediciones) bajo su padre', () => {
  const r = ordenar([
    m('Base.mod', '3', 0),
    m('Gris tweak.mod', '9', 1, { dependencias: ['Base.mod'], registros: { total: 10, ediciones: 7 } }),
    m('Gris.mod', '9', 2, { dependencias: ['Base.mod'], registros: { total: 10, ediciones: 7 } }),
  ]);
  assert.deepEqual(r.orden, ['Base.mod', 'Gris.mod', 'Gris tweak.mod']);
});

test('determinista: el mismo conjunto en otro orden de entrada da el mismo resultado', () => {
  const mods = [
    m('A.mod', '7', 0), m('B.mod', '7', 1, { dependencias: ['A.mod'] }), m('C.mod', '1', 2),
    m('D.mod', null, 3), m('E.mod', '3', 4, { duenosEditados: { 'A.mod': 2 } }), m('F.mod', '7', 5, { posGuia: 0.1 }),
  ];
  const esperado = ordenar(mods).orden;
  for (let s = 1; s <= 5; s++) {
    const barajado = [...mods].sort((x, y) => ((x.archivo.charCodeAt(0) * s) % 7) - ((y.archivo.charCodeAt(0) * s) % 7));
    assert.deepEqual(ordenar(barajado).orden, esperado);
  }
});

test('nombres repetidos en la entrada => error claro', () => {
  assert.throws(() => ordenar([m('A.mod', '1', 0), m('a.mod', '1', 1)]), /mod repetido en la lista: a\.mod/);
});

test('confianza baja sin padre: se queda en su posición absoluta y los demás se ordenan alrededor', () => {
  const r = ordenar([
    m('Econ.mod', '10', 0), m('Dudoso.mod', null, 1, { seccionSugerida: '1' }), m('Armas.mod', '7', 2), m('UI.mod', '1', 3),
  ]);
  assert.deepEqual(r.orden, ['UI.mod', 'Dudoso.mod', 'Armas.mod', 'Econ.mod']);
  const d = r.detalle[1];
  assert.deepEqual([d.seccionSugerida, d.fijoEnPosicion, d.antes, d.posicion], ['1', 2, 2, 2]);
  assert.equal(d.motivos[0], "confianza baja: se queda en su posición 2 (sugerida 1; confírmala para moverla)");
  assert.deepEqual(r.avisos, []);
  // two of them, at the start and at the end
  assert.deepEqual(
    orden([m('D1.mod', null, 0, { seccionSugerida: '5' }), m('B.mod', '7', 1), m('A.mod', '1', 2), m('D2.mod', null, 3, { seccionSugerida: '2' })]),
    ['D1.mod', 'A.mod', 'B.mod', 'D2.mod'],
  );
});

test('confianza baja con padre (requisito u objetos editados): sigue a su padre', () => {
  let r = ordenar([m('Hijo.mod', null, 0, { seccionSugerida: '1', duenosEditados: { 'Padre.mod': 3 } }), m('Otro.mod', '1', 1), m('Padre.mod', '7', 2)]);
  assert.deepEqual(r.orden, ['Otro.mod', 'Padre.mod', 'Hijo.mod']);
  assert.match(r.detalle[2].motivos[0], /confianza baja: sigue a Padre.mod, cuyos objetos edita/);
  r = ordenar([m('Hijo.mod', null, 0, { seccionSugerida: '1', dependencias: ['Padre.mod'] }), m('Otro.mod', '1', 1), m('Padre.mod', '7', 2)]);
  assert.deepEqual(r.orden, ['Otro.mod', 'Padre.mod', 'Hijo.mod']);
  assert.equal(r.detalle[2].padre, 'Padre.mod');
});

test('confianza baja fijo cuya posición impide un override: queda después, con aviso', () => {
  const r = ordenar([m('Dudoso.mod', null, 0, { seccionSugerida: '1', override: { despuesDe: ['A.mod'] } }), m('B.mod', '1', 1), m('A.mod', '7', 2)]);
  assert.deepEqual(r.orden, ['B.mod', 'A.mod', 'Dudoso.mod']);
  assert.deepEqual(r.avisos.map((a) => a.tipo), ['fijo-desplazado']);
});

test('parche sin padre instalado: alerta crítica; con padre por requisito u objetos editados, no', () => {
  const reg = { registros: { total: 3, ediciones: 3 } };
  let r = ordenar([m('Algo fix.mod', '9.5', 0, { esParche: true, ...reg, duenosEditados: { 'falta.mod': 3 } }), m('A.mod', '1', 1)]);
  assert.deepEqual(r.avisos.filter((a) => a.nivel === 'critico').map((a) => [a.tipo, a.mods[0]]), [['padre-faltante', 'Algo fix.mod']]);
  r = ordenar([m('Animation Patcher.mod', '9.2', 0, { esParche: true }), m('A.mod', '1', 1)]);
  assert.deepEqual(r.avisos, [], 'sin registros es un plugin, no un parche de datos de otro mod');
  r = ordenar([m('Mesh fix.mod', '9.5', 0, { esParche: true, ...reg, dependencias: ['gamedata.base', 'Newwworld.mod'] }), m('A.mod', '1', 1)], { base: new Set(['gamedata.base', 'newwworld.mod']) });
  assert.deepEqual(r.avisos, [], 'solo edita objetos del juego base (y solo lo requiere a él): su padre es el juego');
  r = ordenar([m('Algo fix.mod', '9.5', 0, { esParche: true, ...reg, dependencias: ['Falta.mod'] })]);
  assert.equal(r.avisos.length, 1, 'un solo aviso crítico si ya falta un requisito declarado');
  r = ordenar([m('Algo fix.mod', '9.5', 0, { esParche: true, duenosEditados: { 'A.mod': 3 } }), m('A.mod', '1', 1)]);
  assert.deepEqual(r.avisos, []);
  r = ordenar([m('A fix.mod', '9.5', 0, { esParche: true, dependencias: ['A.mod'] }), m('A.mod', '1', 1)]);
  assert.deepEqual(r.avisos, []);
});

test('separador KLOO: al principio de su sección, con su motivo', () => {
  const r = ordenar([m('Armas.mod', '7', 0), m('[7] ---- organizer.mod', '7', 1, { anclaje: { posicion: -1 }, esSeparador: true })]);
  assert.deepEqual(r.orden, ['[7] ---- organizer.mod', 'Armas.mod']);
  assert.match(r.detalle[0].motivos.join(' '), /separador: al principio de su sección/);
});

test('un mod fijo de confianza baja no separa a un padre de su parche pegado: cede un puesto, sin aviso', () => {
  const r = ordenar([
    m('Padre.mod', '5', 0), m('Dudoso.mod', null, 1, { seccionSugerida: '10' }), m('Traduccion.mod', '7', 2, { dependencias: ['Padre.mod'] }), m('Otro.mod', '8', 3),
  ]);
  assert.deepEqual(r.orden, ['Padre.mod', 'Traduccion.mod', 'Dudoso.mod', 'Otro.mod']);
  assert.deepEqual(r.avisos, []);
  const d = r.detalle.find((x) => x.archivo === 'Dudoso.mod');
  assert.equal(d.seccion, null, 'sin sección heredada en el informe');
  assert.match(d.motivos.join(' '), /cede su puesto para no separar a un mod de su padre o de sus parches pegados/);
});
