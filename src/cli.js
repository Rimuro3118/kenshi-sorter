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
  const { rutas, dirCache, cache, base } = preparar();
  const setBase = conjuntoBase(base);
  const objetivos = sueltos.length
    ? sueltos.map((r) => ({ archivo: path.basename(r), ruta: r, origen: 'argumento', workshopId: null }))
    : listarMods(rutas);

  const mods = objetivos.map((m) => {
    const r = cache.leer(m.ruta);
    if (!r.ok) return { archivo: m.archivo, ruta: m.ruta, error: r.error, huella: r.huella || null };
    const d = r.datos;
    const quitarBase = (lista) => lista.filter((x) => !setBase.has(x.toLowerCase()));
    return {
      archivo: m.archivo,
      ruta: m.ruta,
      origen: m.origen,
      workshopId: m.workshopId,
      huella: r.huella,
      desdeCache: r.desdeCache,
      version: d.version,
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
  cache.guardar();

  const salida = opcion('--salida') || path.join(dirCache, '..', 'informe-lectura.json');
  escribirJsonAtomico(salida, { base: { origenes: base.origenes.length, archivos: base.archivos.length }, mods });
  const errores = mods.filter((m) => m.error);
  console.log(JSON.stringify({
    salida,
    mods: mods.length,
    errores: errores.map((m) => m.error),
    conBytesSobrantes: mods.filter((m) => m.bytesSobrantes).map((m) => m.archivo),
    desdeCache: mods.filter((m) => m.desdeCache).length,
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
