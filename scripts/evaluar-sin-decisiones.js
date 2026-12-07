#!/usr/bin/env node
// Classifies the installed active mods WITHOUT the user's decisions (overrides.json) and WITHOUT
// the user's Workshop collection, then compares each section with both references. Only measures:
// it changes no rule and writes nothing but salida/sin-decisiones.json.
//   node scripts/evaluar-sin-decisiones.js [--juego <ruta>] [--workshop <ruta 233860>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { analizarInstalacion } from '../src/analisis.js';
import { rutasPorDefecto } from '../src/rutas.js';
import { dirCachePorDefecto } from '../src/cache.js';
import { leerOverrides, claveOverride } from '../src/overrides.js';
import { leerColeccionesUsuario, rutaColeccionesUsuario } from '../src/colecciones.js';
import { macroDe } from '../src/clasificador.js';

const resumirEvidencia = (d, codigo) => {
  const e = (d.evidencia || []).find((x) => x.seccion === codigo);
  return e ? `${e.total} pts (${e.motivos.join('; ')})` : 'sin evidencia';
};

/**
 * Pure: blind classification rows vs one reference ({ clave: section }).
 * @returns {{ comparados:number, aciertos:number, mismaMacro:number, fallos:object[] }}
 */
export function comparar(detalle, referencia) {
  const r = { comparados: 0, aciertos: 0, mismaMacro: 0, fallos: [] };
  for (const d of detalle) {
    const esperado = referencia[claveOverride(d)];
    if (!esperado) continue;
    r.comparados++;
    if (d.seccion === esperado) { r.aciertos++; continue; }
    const macro = macroDe(d.seccion) === macroDe(esperado);
    if (macro) r.mismaMacro++;
    r.fallos.push({
      archivo: d.archivo, titulo: d.titulo || null, esperado, obtenido: d.seccion, confianza: d.confianza, mismaMacro: macro,
      motivo: `eligió ${d.seccion} por ${resumirEvidencia(d, d.seccion)}; ${esperado}: ${resumirEvidencia(d, esperado)}`,
    });
  }
  return r;
}

async function main() {
  const args = process.argv.slice(2);
  const opcion = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const dirCache = dirCachePorDefecto();
  const rutaOverrides = path.join(dirCache, '..', 'overrides.json');
  const decisiones = Object.fromEntries(Object.entries(leerOverrides(rutaOverrides).mods).filter(([, o]) => o.seccion).map(([k, o]) => [k, o.seccion]));
  const coleccion = Object.fromEntries(Object.entries(leerColeccionesUsuario(rutaColeccionesUsuario(rutaOverrides))?.mods || {}).map(([k, m]) => [k, m.s]));
  // A missing overrides file is "no decisions"; colecciones: null is "no collection".
  const vacio = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ciego-')), 'overrides.json');
  const a = analizarInstalacion(rutasPorDefecto({ juego: opcion('--juego'), workshop: opcion('--workshop') }), { dirCache, rutaOverrides: vacio, colecciones: null });
  const porConfirmar = a.detalle.filter((d) => d.revisar).map((d) => d.archivo);
  const informe = {
    mods: a.detalle.length,
    porConfirmar,
    contraDecisiones: comparar(a.detalle, decisiones),
    contraColeccion: comparar(a.detalle, coleccion),
    colocacion: a.detalle.map((d) => ({ archivo: d.archivo, seccion: d.seccion, confianza: d.confianza, decision: decisiones[claveOverride(d)] || null, coleccion: coleccion[claveOverride(d)] || null })),
  };
  const salida = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'salida', 'sin-decisiones.json');
  fs.writeFileSync(salida, JSON.stringify(informe, null, 1));
  const linea = (n, r) => `${n}: ${r.aciertos}/${r.comparados} aciertos (${r.mismaMacro} fallos en la misma macrosección)`;
  console.log(`${a.detalle.length} mods; ${linea('decisiones', informe.contraDecisiones)}; ${linea('colección', informe.contraColeccion)}; por confirmar ${porConfirmar.length} → ${salida}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
