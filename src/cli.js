#!/usr/bin/env node
/**
 * Command line (phase 1). Read-only: it never writes mods.cfg.
 *
 *   npm start -- base   [--juego <ruta Kenshi>]
 *       Generates / refreshes base.json from <Kenshi>/data and prints a summary line.
 *   npm start -- leer   [--juego <ruta>] [--workshop <ruta 233860>] [--salida <archivo.json>] [ruta.mod ...]
 *       Reads the given .mod files (or every installed mod) through the cache and writes a report
 *       with header, record origins and parse health. Prints one summary line.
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

const comandos = { base: cmdBase, leer: cmdLeer };
if (!comandos[comando]) {
  console.error('Uso: npm start -- <base|leer> [--juego <ruta>] [--workshop <ruta>] [--cache <carpeta>] [--salida <json>] [ruta.mod ...]');
  process.exit(2);
}
try {
  comandos[comando]();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
