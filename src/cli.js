#!/usr/bin/env node
/**
 * Command line. Read-only: it never writes mods.cfg.
 *
 *   npm start -- base   [--juego <ruta Kenshi>]
 *       Generates / refreshes base.json from <Kenshi>/data and prints a summary line.
 *   npm start -- leer   [--juego <ruta>] [--workshop <ruta 233860>] [--salida <archivo.json>] [ruta.mod ...]
 *       Reads the given .mod files (or every installed mod) through the cache and writes a report
 *       with header, record origins and parse health. Prints one summary line.
 *   npm start -- ordenar [--juego <ruta>] [--workshop <ruta>] [--todos] [--sin-guias]
 *                        [--overrides <overrides.json>] [--salida <archivo.json>]
 *       Classifies and proposes an order for the mods in mods.cfg (--todos: also installed mods
 *       not in mods.cfg) and writes the report with the section and the reason for every position.
 *       Never writes mods.cfg. overrides.json default: next to the cache folder.
 *
 * Common options: --cache <carpeta> (default: %LOCALAPPDATA%\kenshi-sorter\cache)
 */
import path from 'node:path';
import { rutasPorDefecto, listarMods } from './rutas.js';
import { CacheMods, dirCachePorDefecto } from './cache.js';
import { obtenerBase, conjuntoBase } from './base.js';
import { clasificarOrigenes } from './parser.js';
import { escribirJsonAtomico } from './json.js';
import { leerMods } from './lectura.js';
import { leerModsCfg, construirEntradas } from './entradas.js';
import { ordenar } from './ordenador.js';
import { cargarReglas, clasificarTodos } from './clasificador.js';
import { construirSenales, leerInfo, listarArchivosMod } from './senales.js';
import { leerOverrides } from './overrides.js';

const args = process.argv.slice(2);
const comando = args[0];
const opcion = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const sueltos = args.slice(1).filter((a, i, l) => !a.startsWith('--') && !(i > 0 && l[i - 1].startsWith('--')));

function preparar() {
  const rutas = rutasPorDefecto({ juego: opcion('--juego'), workshop: opcion('--workshop') });
  const dirCache = opcion('--cache') || dirCachePorDefecto();
  const cache = new CacheMods(dirCache);
  const base = rutas.juego
    ? obtenerBase(rutas.juego, { ruta: path.join(dirCache, '..', 'base.json'), cache })
    : { origenes: [], archivos: [], errores: ['Kenshi no encontrado: usa --juego <ruta>'], regenerado: false };
  return { rutas, dirCache, cache, base };
}

function cmdBase() {
  const { rutas, base } = preparar();
  console.log(JSON.stringify({
    juego: rutas.juego,
    archivos: base.archivos.map((a) => a.nombre),
    origenes: base.origenes.length,
    regenerado: base.regenerado,
    errores: base.errores,
  }));
}

function cmdLeer() {
  const t0 = performance.now();
  const { rutas, dirCache, cache, base } = preparar();
  const msBase = Math.round(performance.now() - t0);
  const setBase = conjuntoBase(base);
  const objetivos = sueltos.length
    ? sueltos.map((r) => ({ archivo: path.basename(r), ruta: r, origen: 'argumento', workshopId: null }))
    : listarMods(rutas);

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

  const salida = opcion('--salida') || path.join(dirCache, '..', 'informe-lectura.json');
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

function cmdOrdenar() {
  const { rutas, dirCache, cache, base } = preparar();
  const setBase = conjuntoBase(base);
  const cfg = leerModsCfg(rutas.juego);
  const instalados = listarMods(rutas);
  const porNombre = new Map(instalados.map((m) => [m.archivo.toLowerCase(), m]));
  const avisosExtra = [];
  const objetivos = [];
  for (const f of cfg) {
    const m = porNombre.get(f.toLowerCase());
    if (m) objetivos.push(m);
    else avisosExtra.push({ nivel: 'aviso', tipo: 'en-cfg-no-instalado', mods: [f], texto: `${f} está en mods.cfg pero no está instalado; se omite.` });
  }
  if (args.includes('--todos')) for (const m of instalados) if (!objetivos.includes(m)) objetivos.push(m);

  const lectura = leerMods(objetivos, { cache });
  // Current positions count only the mods that are present, so a missing line is not a "move".
  const cfgPresentes = cfg.filter((f) => porNombre.has(f.toLowerCase()));
  const overrides = leerOverrides(opcion('--overrides') || path.join(dirCache, '..', 'overrides.json'));
  const senales = lectura.mods.map((m) => construirSenales(m, setBase, { info: leerInfo(m.ruta), archivos: listarArchivosMod(m.ruta) }));
  const clasificacion = clasificarTodos(senales, cargarReglas(), { overrides, usarGuias: !args.includes('--sin-guias') });
  const entradas = construirEntradas(lectura.mods, cfgPresentes, setBase, { secciones: clasificacion, overrides });
  const r = ordenar(entradas, { base: setBase });
  const avisos = [...avisosExtra, ...lectura.avisos, ...r.avisos];

  const salida = opcion('--salida') || path.join(dirCache, '..', 'informe-orden.json');
  const detalle = r.detalle.map((d) => {
    const c = clasificacion[d.archivo.toLowerCase()];
    return { ...d, titulo: c.titulo, confianza: c.confianza, puntos: c.puntos, porGuias: c.porGuias, esParche: c.esParche, contenido: c.contenido, clasificacion: c.motivos, alternativas: c.alternativas };
  });
  escribirJsonAtomico(salida, { ordenActual: cfgPresentes, orden: r.orden, detalle, avisos, descartadas: r.descartadas });
  console.log(JSON.stringify({
    salida,
    mods: r.orden.length,
    clasificados: r.detalle.filter((d) => d.seccion != null && !d.seccionHeredada).length,
    porConfianza: Object.fromEntries(['alta', 'media', 'baja', 'ninguna'].map((k) => [k, Object.values(clasificacion).filter((c) => c.confianza === k).length])),
    movidos: r.detalle.filter((d) => d.antes !== d.posicion).map((d) => `${d.archivo}: ${d.antes ?? 'nuevo'} → ${d.posicion} (${d.motivos.join('; ')})`),
    avisos: avisos.map((a) => `${a.nivel}: ${a.texto}`),
  }));
}

const comandos = { base: cmdBase, leer: cmdLeer, ordenar: cmdOrdenar };
if (!comandos[comando]) {
  console.error('Uso: npm start -- <base|leer|ordenar> [--juego <ruta>] [--workshop <ruta>] [--cache <carpeta>] [--salida <json>] [ruta.mod ...]');
  process.exit(2);
}
try {
  comandos[comando]();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
