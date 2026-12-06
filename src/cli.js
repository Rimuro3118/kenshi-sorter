#!/usr/bin/env node
/**
 * Command line. Only "aplicar" and "restaurar" write mods.cfg, and only with explicit confirmation.
 *
 *   npm start -- base      [--juego <ruta Kenshi>]
 *       Generates / refreshes base.json from <Kenshi>/data and prints a summary line.
 *   npm start -- leer      [--juego <ruta>] [--workshop <ruta 233860>] [--salida <json>] [ruta.mod ...]
 *       Reads .mod files through the cache and writes a report with header, origins and health.
 *   npm start -- ordenar   [--todos] [--sin-guias] [--overrides <json>] [--salida <json>]
 *       Classifies and sorts; writes the full report (JSON) and prints one summary line.
 *   npm run preview -- [--todos] [--sin-guias] [--json]
 *       Mandatory preview: the differences with the current mods.cfg and the reason for every move,
 *       plus the confirmation code needed by "aplicar". Writes nothing but the report.
 *   npm start -- aplicar --confirmar <código>
 *       Writes mods.cfg if the code matches the preview (same mods.cfg, same proposal) and Kenshi is
 *       closed. Makes a backup mods.cfg.AAAAMMDD-HHMMSS.bak first (keeps the 10 newest).
 *   npm start -- confirmar "<mod>" [--seccion <código>]
 *       Confirms the suggested section of a mod (or sets another one): writes overrides.json.
 *   npm start -- despues "<mod>" "<otro mod>"
 *       The first mod loads after the second (overrides.json "despuesDe"). Hard requirements win.
 *   npm start -- conflictos [--nivel rojo|ambar|verde]
 *       Field conflicts of the proposed order (same field, different values) and who wins. Writes
 *       informe-conflictos.json. Based on merge assumptions not verified yet (src/conflictos.js).
 *   npm start -- respaldos
 *   npm start -- restaurar [<archivo.bak>] [--si]
 *       Lists backups / restores one (the newest by default); without --si it only shows what it would do.
 *
 * Common options: --juego, --workshop, --cache <carpeta> (default %LOCALAPPDATA%\kenshi-sorter\cache)
 */
import fs from 'node:fs';
import path from 'node:path';
import { rutasPorDefecto, listarMods } from './rutas.js';
import { CacheMods, dirCachePorDefecto } from './cache.js';
import { obtenerBase, conjuntoBase } from './base.js';
import { clasificarOrigenes } from './parser.js';
import { escribirJsonAtomico, leerJson } from './json.js';
import { leerMods } from './lectura.js';
import { analizarInstalacion } from './analisis.js';
import { cargarReglas, clasificar, buscarConocido } from './clasificador.js';
import { construirSenales, leerInfo, listarArchivosMod } from './senales.js';
import { leerOverrides, guardarOverrides, ponerOverride, claveOverride, ponerDespues } from './overrides.js';
import { escribirModsCfg, listarRespaldos, restaurarRespaldo, kenshiAbierto } from './aplicar.js';

const args = process.argv.slice(2);
const comando = args[0];
const opcion = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const CON_VALOR = new Set(['--juego', '--workshop', '--cache', '--salida', '--overrides', '--confirmar', '--seccion']);
const sueltos = args.slice(1).filter((a, i, l) => !a.startsWith('--') && !(i > 0 && CON_VALOR.has(l[i - 1])));

const rutas = () => rutasPorDefecto({ juego: opcion('--juego'), workshop: opcion('--workshop') });
const dirCache = () => opcion('--cache') || dirCachePorDefecto();
const rutaOverrides = () => opcion('--overrides') || path.join(dirCache(), '..', 'overrides.json');
const rutaInforme = () => opcion('--salida') || path.join(dirCache(), '..', 'informe-orden.json');
const rutaConflictos = () => path.join(path.dirname(rutaInforme()), 'informe-conflictos.json');

function preparar() {
  const r = rutas();
  const dir = dirCache();
  const cache = new CacheMods(dir);
  const base = r.juego
    ? obtenerBase(r.juego, { ruta: path.join(dir, '..', 'base.json'), cache })
    : { origenes: [], archivos: [], errores: ['Kenshi no encontrado: usa --juego <ruta>'], regenerado: false };
  return { rutas: r, dirCache: dir, cache, base };
}

function cmdBase() {
  const { rutas: r, base } = preparar();
  console.log(JSON.stringify({ juego: r.juego, archivos: base.archivos.map((a) => a.nombre), origenes: base.origenes.length, regenerado: base.regenerado, errores: base.errores }));
}

function cmdLeer() {
  const t0 = performance.now();
  const { rutas: r, dirCache: dir, cache, base } = preparar();
  const msBase = Math.round(performance.now() - t0);
  const setBase = conjuntoBase(base);
  const objetivos = sueltos.length
    ? sueltos.map((x) => ({ archivo: path.basename(x), ruta: x, origen: 'argumento', workshopId: null }))
    : listarMods(r);

  const lectura = leerMods(objetivos, { cache });
  const quitarBase = (lista) => lista.filter((x) => !setBase.has(x.toLowerCase()));
  const mods = lectura.mods.map((m) => {
    const comun = { archivo: m.archivo, ruta: m.ruta, origen: m.origen, workshopId: m.workshopId, estado: m.estado, huella: m.huella };
    if (m.estado !== 'ok') return { ...comun, error: m.error };
    const d = m.datos;
    return {
      ...comun,
      desdeCache: m.desdeCache,
      version: d.version,
      codificacion: d.codificacion,
      cabecera: {
        versionMod: d.cabecera.versionMod,
        autor: d.cabecera.autor,
        dependencias: d.cabecera.dependencias,
        referencias: d.cabecera.referencias,
        dependenciasDeMods: quitarBase(d.cabecera.dependencias),
        referenciasDeMods: quitarBase(d.cabecera.referencias),
        extraV17: d.cabecera.extraV17,
      },
      registros: clasificarOrigenes(d, m.archivo, setBase),
      bytesSobrantes: d.bytesSobrantes,
    };
  });

  const salida = opcion('--salida') || path.join(dir, '..', 'informe-lectura.json');
  escribirJsonAtomico(salida, { base: { origenes: base.origenes.length, archivos: base.archivos.length }, mods, avisos: lectura.avisos });
  console.log(JSON.stringify({
    salida,
    mods: mods.length,
    leidosCompletos: mods.filter((m) => m.estado === 'ok' && m.bytesSobrantes === 0).length,
    ilegibles: mods.filter((m) => m.estado === 'ilegible').map((m) => m.error),
    conBytesSobrantes: mods.filter((m) => m.bytesSobrantes).map((m) => m.archivo),
    windows1252: mods.filter((m) => m.codificacion === 'windows-1252').map((m) => m.archivo),
    desdeCache: mods.filter((m) => m.desdeCache).length,
    ms: { base: msBase, mods: lectura.ms },
    base: { origenes: base.origenes.length, regenerado: base.regenerado },
  }));
}

/** Runs the analysis and saves the report (with fingerprints, to detect changes next time). */
function analizarYGuardar() {
  const salida = rutaInforme();
  const anterior = leerJson(salida, null);
  const a = analizarInstalacion(rutas(), {
    dirCache: dirCache(),
    todos: args.includes('--todos'),
    usarGuias: !args.includes('--sin-guias'),
    rutaOverrides: rutaOverrides(),
    huellasAnteriores: anterior?.huellas || null,
  });
  // Keep the previous fingerprints when this run is a subset, so "changed since" stays meaningful.
  escribirJsonAtomico(salida, {
    ordenActual: a.ordenActual, orden: a.orden, lineas: a.lineas, detalle: a.detalle, avisos: a.avisos,
    descartadas: a.descartadas, diff: a.diff, ficha: a.ficha, escribible: a.escribible,
    huellas: { ...(anterior?.huellas || {}), ...a.huellas }, cambios: a.cambios,
    conflictos: a.conflictos && { propuesto: a.conflictos.propuesto.resumen, actual: a.conflictos.actual, detalle: rutaConflictos() },
  });
  if (a.conflictos) escribirJsonAtomico(rutaConflictos(), a.conflictos);
  return { a, salida };
}

function cmdOrdenar() {
  const { a, salida } = analizarYGuardar();
  const conf = (k) => a.detalle.filter((d) => d.confianza === k).length;
  console.log(JSON.stringify({
    salida,
    mods: a.orden.length,
    porConfianza: { alta: conf('alta'), media: conf('media'), baja: conf('baja'), ninguna: conf('ninguna') },
    movidos: a.diff.movidos.length,
    avisos: a.avisos.filter((x) => x.nivel !== 'info').map((x) => `${x.nivel}: ${x.texto}`),
    ms: a.ms,
  }));
}

function cmdPreview() {
  const { a, salida } = analizarYGuardar();
  if (args.includes('--json')) {
    console.log(JSON.stringify({ salida, ficha: a.ficha, escribible: a.escribible, movidos: a.diff.movidos, activados: a.diff.activados, sinCambios: a.diff.sinCambios }));
    return;
  }
  const l = [];
  const mod = (d) => `${d.archivo}${d.cambiadoDesdeUltimoAnalisis ? '  [cambió desde el último análisis]' : ''}`;
  l.push(`Vista previa de mods.cfg (${a.lineas.length} líneas) — informe completo: ${salida}`);
  if (a.diff.sinCambios) l.push('', 'El orden propuesto es igual al actual: no hay nada que escribir.');
  if (a.diff.movidos.length) {
    l.push('', `Se mueven ${a.diff.movidos.length}:`);
    for (const d of a.diff.movidos) l.push(`  ${String(d.antes).padStart(3)} → ${String(d.despues).padEnd(3)} ${mod(d)}`, `        ${d.motivos.join('; ')}`);
  }
  if (a.diff.activados.length) {
    l.push('', `Mods instalados que no estaban en mods.cfg y se activarían (${a.diff.activados.length}):`);
    for (const d of a.diff.activados) l.push(`        → ${String(d.despues).padEnd(3)} ${mod(d)} (${d.motivos.join('; ')})`);
  }
  const quietos = a.detalle.filter((d) => d.seccionSugerida);
  if (quietos.length) {
    l.push('', `Confianza baja: no se mueven hasta que confirmes la sección (${quietos.length}):`);
    for (const d of quietos) {
      const ops = (d.opciones || []).map((o) => `${o.seccion} (${o.puntos} pts)`).join(' frente a ');
      l.push(`  ${d.archivo}: sugerida ${d.seccionSugerida}; ${ops}`, `        npm start -- confirmar "${d.archivo}"`);
    }
  }
  if (a.cambios?.cambiados.length) l.push('', `Cambiaron desde el último análisis: ${a.cambios.cambiados.join(', ')}`);
  if (a.conflictos) {
    const p = a.conflictos.propuesto.resumen;
    const c = a.conflictos.actual;
    const estado = a.conflictos.propuesto.supuestos.verificado ? 'verificados' : 'NO verificados';
    l.push('', `Conflictos por campo (supuestos de fusión ${estado}; gana el último en cargar):`);
    l.push(`  rojo ${p.rojo} · ámbar ${p.ambar} · verde ${p.verde}   (con el orden actual: rojo ${c.rojo} · ámbar ${c.ambar} · verde ${c.verde})`);
    l.push(`  fuera del semáforo: intencionales ${p.intencionales} (parches o traducciones de su requisito) · probablemente intencionales ${p.probablementeIntencionales} (el que gana trae editados objetos del otro)`);
    l.push(`  listas compartidas ${p.listasCompartidas} (se asumen sumadas)`);
    for (const x of a.conflictos.propuesto.pares.slice(0, 5)) l.push(`  [${x.nivel}] ${x.a} y ${x.b}: ${x.campos} campos, gana ${x.gana}`);
    l.push(`  Detalle: npm start -- conflictos   (${rutaConflictos()})`);
  }
  const graves = a.avisos.filter((x) => x.nivel !== 'info');
  if (graves.length) {
    l.push('', 'Avisos:');
    for (const x of graves) l.push(`  [${x.nivel}] ${x.texto}`);
  }
  l.push('');
  if (!a.escribible) l.push('Con --todos la propuesta no se puede escribir (activaría mods). Quita --todos para aplicar.');
  else if (!a.diff.sinCambios) l.push(`Para escribir este orden (con respaldo): npm start -- aplicar --confirmar ${a.ficha}`);
  console.log(l.join('\n'));
}

function cmdAplicar() {
  const ficha = opcion('--confirmar');
  if (!ficha) throw new Error('falta --confirmar <código>: ejecuta primero "npm run preview" y revisa los cambios');
  if (args.includes('--todos')) throw new Error('aplicar no admite --todos (activaría mods que no están en mods.cfg)');
  const { a } = analizarYGuardar();
  if (a.diff.sinCambios) {
    console.log(JSON.stringify({ escrito: false, motivo: 'el orden ya es el propuesto' }));
    return;
  }
  const r = escribirModsCfg(a.rutaCfg, a.lineas, { ficha });
  console.log(JSON.stringify({ escrito: true, mods_cfg: a.rutaCfg, lineas: r.lineas, movidos: a.diff.movidos.length, respaldo: r.respaldo, respaldosBorrados: r.borrados }));
}

function cmdConfirmar() {
  const nombre = sueltos[0];
  if (!nombre) throw new Error('uso: npm start -- confirmar "<mod>" [--seccion <código>]');
  const r = rutas();
  const k = nombre.toLowerCase().replace(/\.mod$/, '');
  const m = listarMods(r).find((x) => x.archivo.toLowerCase().replace(/\.mod$/, '') === k || x.workshopId === nombre);
  if (!m) throw new Error(`no encuentro el mod instalado "${nombre}" (usa el nombre del archivo .mod o el id de Workshop)`);
  const { reglas, conocimiento } = cargarReglas();
  let seccion = opcion('--seccion');
  const datos = { ...m };
  const info = leerInfo(m.ruta);
  if (!seccion) {
    const cache = new CacheMods(dirCache());
    const base = obtenerBase(r.juego, { ruta: path.join(dirCache(), '..', 'base.json'), cache });
    const leido = leerMods([m], { cache }).mods[0];
    const sn = construirSenales(leido, conjuntoBase(base), { info, archivos: listarArchivosMod(m.ruta) });
    const c = clasificar(sn, reglas, { conocido: buscarConocido(sn, conocimiento) });
    seccion = c.seccion;
    if (!seccion) throw new Error(`${m.archivo} no tiene sección sugerida (sin evidencia): indica una con --seccion <código>`);
  }
  if (!reglas.indice.has(seccion)) throw new Error(`la sección ${seccion} no existe en secciones.json`);
  const ruta = rutaOverrides();
  const clave = claveOverride({ workshopId: datos.workshopId || info?.workshopId, archivo: m.archivo });
  const previo = leerOverrides(ruta).mods[clave] || null;
  guardarOverrides(ruta, ponerOverride(leerOverrides(ruta), clave, { seccion }));
  const nombreSeccion = reglas.secciones[reglas.indice.get(seccion)].nombre;
  console.log(JSON.stringify({ mod: m.archivo, clave, seccion, nombre: nombreSeccion, antes: previo?.seccion ?? null, overrides: ruta }));
}

function buscarInstalado(r, nombre) {
  const k = String(nombre || '').toLowerCase().replace(/.mod$/, '');
  const m = listarMods(r).find((x) => x.archivo.toLowerCase().replace(/.mod$/, '') === k || x.workshopId === nombre);
  if (!m) throw new Error(`no encuentro el mod instalado "${nombre}" (usa el nombre del archivo .mod o el id de Workshop)`);
  return m;
}

function cmdDespues() {
  if (sueltos.length !== 2) throw new Error('uso: npm start -- despues "<mod>" "<otro mod>"');
  const r = rutas();
  const m = buscarInstalado(r, sueltos[0]);
  const otro = buscarInstalado(r, sueltos[1]);
  if (m.archivo === otro.archivo) throw new Error('los dos nombres son el mismo mod');
  const ruta = rutaOverrides();
  const clave = claveOverride({ workshopId: m.workshopId || leerInfo(m.ruta)?.workshopId, archivo: m.archivo });
  const guardado = guardarOverrides(ruta, ponerDespues(leerOverrides(ruta), clave, otro.archivo));
  console.log(JSON.stringify({ mod: m.archivo, clave, despuesDe: guardado.mods[clave].despuesDe, overrides: ruta }));
}

function cmdRespaldos() {
  const r = rutas();
  const lista = listarRespaldos(path.join(r.juego, 'data', 'mods.cfg'));
  console.log(JSON.stringify({ respaldos: lista.map((f) => ({ archivo: path.basename(f), lineas: fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).length })) }));
}

function cmdRestaurar() {
  const r = rutas();
  const rutaCfg = path.join(r.juego, 'data', 'mods.cfg');
  const lista = listarRespaldos(rutaCfg);
  const elegido = sueltos[0] ? path.resolve(path.dirname(rutaCfg), sueltos[0]) : lista[0];
  if (!elegido) throw new Error('no hay respaldos');
  if (!args.includes('--si')) {
    console.log(JSON.stringify({ restauraria: path.basename(elegido), kenshiAbierto: kenshiAbierto(), nota: 'añade --si para restaurar (el mods.cfg actual se respalda antes)' }));
    return;
  }
  console.log(JSON.stringify(restaurarRespaldo(rutaCfg, { respaldo: elegido })));
}

function cmdConflictos() {
  const { a } = analizarYGuardar();
  if (!a.conflictos) throw new Error('no se analizaron los conflictos');
  const c = a.conflictos.propuesto;
  const filtro = opcion('--nivel');
  const lista = c.conflictos.filter((x) => (filtro ? x.nivel === filtro && !x.intencional : !x.intencional));
  console.log(JSON.stringify({
    detalle: rutaConflictos(),
    supuestos: c.supuestos,
    resumen: c.resumen,
    pares: c.pares.slice(0, 20).map((x) => `[${x.nivel}] ${x.a} y ${x.b}: ${x.campos} campos, gana ${x.gana}`),
    ejemplos: lista.slice(0, 15).map((x) => `[${x.nivel}] ${x.tipo} ${x.objeto} · ${x.campo}: ${x.valores.map((v) => `${v.mod}=${String(v.valor).slice(0, 40)}${v.repiteVanilla ? ' (vanilla)' : ''}`).join(' | ')} → gana ${x.gana}${x.verificado ? '' : ' (no verificado)'}`),
  }));
}

const comandos = { conflictos: cmdConflictos, base: cmdBase, leer: cmdLeer, ordenar: cmdOrdenar, preview: cmdPreview, aplicar: cmdAplicar, confirmar: cmdConfirmar, despues: cmdDespues, respaldos: cmdRespaldos, restaurar: cmdRestaurar };
if (!comandos[comando]) {
  console.error(`Uso: npm start -- <${Object.keys(comandos).join('|')}> [opciones]  (detalle en src/cli.js)`);
  process.exit(2);
}
try {
  comandos[comando]();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
