#!/usr/bin/env node
// Evaluates the classifier + sorter against guides that already have the answer (port of BEEP's
// tools/sorter/evaluar.js):  node scripts/evaluar.js <colecciones.json> [--coleccion id] [--sin-red]
// Every ordered collection is classified from Steam data alone (title, description, tags; guide
// knowledge OFF) and compared: section / aisle hit rate, confusions, and pairwise order agreement.
// Writes salida/evaluacion.json and prints one summary line.
import fs from 'node:fs';
import path from 'node:path';
import { cargarReglas, clasificar, macroDe } from '../src/clasificador.js';
import { construirEntradas } from '../src/entradas.js';
import { ordenar } from '../src/ordenador.js';
import { coleccionOrdenada } from '../src/conocimiento.js';
import { detallesWorkshop } from '../src/workshop.js';
import { dirCachePorDefecto } from '../src/cache.js';

const args = process.argv.slice(2);
const iCol = args.indexOf('--coleccion');
const soloCol = iCol >= 0 ? args[iCol + 1] : null;
const ruta = args.find((a, i) => !a.startsWith('--') && (iCol < 0 || i !== iCol + 1));
if (!ruta) {
  console.error('Uso: node scripts/evaluar.js <colecciones.json> [--coleccion id] [--sin-red]');
  process.exit(1);
}
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

/** Fraction of pairs ordered the same way in both rankings. */
function acuerdo(ordenA, ordenB) {
  const rb = new Map(ordenB.map((x, i) => [x, i]));
  const comunes = ordenA.filter((x) => rb.has(x));
  let iguales = 0;
  let total = 0;
  for (let i = 0; i < comunes.length; i++) for (let j = i + 1; j < comunes.length; j++) {
    total++;
    if (rb.get(comunes[i]) < rb.get(comunes[j])) iguales++;
  }
  return total ? Math.round((iguales / total) * 1000) / 1000 : null;
}

/** Order the sorter proposes for ids with the given sections, starting from a neutral order. */
function ordenCon(ids, seccionDe) {
  const leidos = ids.map((id) => ({ archivo: `${id}.mod`, workshopId: id, estado: 'ilegible' }));
  const secciones = Object.fromEntries(ids.map((id) => [`${id}.mod`, { seccion: seccionDe(id), confianza: 'alta' }]));
  return ordenar(construirEntradas(leidos, leidos.map((l) => l.archivo), new Set(), { secciones })).orden.map((f) => f.replace(/\.mod$/, ''));
}

const { reglas } = cargarReglas();
const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
const colecciones = datos.colecciones.filter((col) => (!soloCol || col.id === soloCol) && coleccionOrdenada(col));
const steam = await detallesWorkshop(colecciones.flatMap((col) => col.mods.map((m) => m.id)), {
  rutaCache: path.join(dirCachePorDefecto(), '..', 'workshop.json'), red: !args.includes('--sin-red'),
});

const informe = { colecciones: [] };
for (const col of colecciones) {
  const mods = col.mods.filter((m) => m.seccion);
  const filas = mods.map((m) => {
    const st = steam[m.id] || {};
    const sn = { archivo: `${m.id}.mod`, workshopId: m.id, titulo: st.title || m.titulo, descripcion: st.description || '', tags: st.tags || [], archivos: [], dependencias: [], registros: { total: 0, porTipo: {} } };
    return { m, r: clasificar(sn, reglas) };
  });
  const porMacro = {};
  const confusion = {};
  let exactos = 0, pasillo = 0, seguros = 0, segurosBien = 0;
  for (const { m, r } of filas) {
    const real = macroDe(m.seccion);
    const bien = r.seccion != null && macroDe(r.seccion) === real;
    exactos += r.seccion === m.seccion;
    pasillo += bien;
    if (!r.revisar) { seguros++; segurosBien += bien; }
    const pm = (porMacro[real] ||= { total: 0, bien: 0 });
    pm.total++;
    pm.bien += bien;
    if (!bien) { const k = `${real}→${r.seccion == null ? '?' : macroDe(r.seccion)}`; confusion[k] = (confusion[k] || 0) + 1; }
  }
  const neutro = mods.map((m) => m.id).sort();
  const real = mods.map((m) => m.id);
  const porId = new Map(filas.map(({ m, r }) => [m.id, r.seccion]));
  const seccionReal = new Map(mods.map((m) => [m.id, m.seccion]));
  informe.colecciones.push({
    id: col.id,
    titulo: col.titulo,
    mods: filas.length,
    aciertoSeccionExacta: pct(exactos, filas.length),
    aciertoPasillo: pct(pasillo, filas.length),
    marcadosRevisar: pct(filas.length - seguros, filas.length),
    aciertoPasilloSinRevisar: pct(segurosBien, seguros),
    porPasillo: Object.fromEntries(Object.entries(porMacro).sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, { ...v, acierto: pct(v.bien, v.total) }])),
    confusiones: Object.entries(confusion).sort((a, b) => b[1] - a[1]).slice(0, 15),
    acuerdoOrden: { propuesto: acuerdo(ordenCon(neutro, (id) => porId.get(id)), real), ordenNeutro: acuerdo(neutro, real), techoConSeccionesReales: acuerdo(ordenCon(neutro, (id) => seccionReal.get(id)), real) },
    errores: filas.filter(({ m, r }) => r.seccion == null || macroDe(r.seccion) !== macroDe(m.seccion))
      .map(({ m, r }) => ({ id: m.id, titulo: m.titulo, real: m.seccion, propuesto: r.seccion, puntos: r.puntos, revisar: r.revisar, motivos: r.motivos.slice(0, 3).map((x) => `${x.codigo} ${x.fuente} +${x.puntos} (${x.detalle})`) })),
  });
}
const salida = new URL('../salida/evaluacion.json', import.meta.url);
fs.mkdirSync(new URL('../salida/', import.meta.url), { recursive: true });
fs.writeFileSync(salida, JSON.stringify(informe, null, 2) + '\n');
console.log(JSON.stringify(informe.colecciones.map(({ errores, porPasillo, confusiones, ...resto }) => resto)));
