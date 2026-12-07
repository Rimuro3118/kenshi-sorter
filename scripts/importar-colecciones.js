#!/usr/bin/env node
// Uso: node scripts/importar-colecciones.js <colecciones.json | inventario.json> [--salida <ruta>]
// Guarda las secciones de TUS colecciones del Workshop en colecciones-usuario.json (junto a
// overrides.json, en tu carpeta de datos). Acepta la salida de scripts/steam-collections.js o el
// inventario de la skill kenshi-modlist-architect. No usa internet.
import fs from 'node:fs';
import path from 'node:path';
import { desdeColecciones, desdeInventario, rutaColeccionesUsuario } from '../src/colecciones.js';
import { dirCachePorDefecto } from '../src/index.js';
import { escribirJsonAtomico } from '../src/json.js';

const args = process.argv.slice(2);
const iSal = args.indexOf('--salida');
const entrada = args.find((a, i) => !(iSal >= 0 && (i === iSal || i === iSal + 1)) && !a.startsWith('--'));
if (!entrada) {
  console.error('Uso: node scripts/importar-colecciones.js <colecciones.json | inventario.json> [--salida <ruta>]');
  process.exit(1);
}
const json = JSON.parse(fs.readFileSync(entrada, 'utf8'));
const datos = json.colecciones && Array.isArray(json.colecciones) ? desdeColecciones(json) : desdeInventario(json);
const salida = iSal >= 0 ? path.resolve(args[iSal + 1]) : rutaColeccionesUsuario(path.join(dirCachePorDefecto(), '..', 'overrides.json'));
escribirJsonAtomico(salida, datos);
console.log(JSON.stringify({ salida, fuentes: datos.fuentes.map((f) => f.nombre), mods: Object.keys(datos.mods).length }));
