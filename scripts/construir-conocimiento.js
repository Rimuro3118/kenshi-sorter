#!/usr/bin/env node
// Builds data/conocimiento.json from the guide data exported by mi-sistema:
//   node scripts/construir-conocimiento.js <colecciones.json> <ordenes.json> [--excluir id,id] [--salida ruta]
import fs from 'node:fs';
import { construirConocimiento } from '../src/conocimiento.js';

const args = process.argv.slice(2);
const opcion = (n) => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const excluir = new Set((opcion('--excluir') || '').split(',').filter(Boolean));
const salida = opcion('--salida') || new URL('../data/conocimiento.json', import.meta.url);
const [rutaCol, rutaOrd] = args;
if (!rutaCol || !rutaOrd) {
  console.error('Uso: node scripts/construir-conocimiento.js <colecciones.json> <ordenes.json> [--excluir id,id] [--salida ruta]');
  process.exit(1);
}
const leer = (r) => JSON.parse(fs.readFileSync(r, 'utf8'));
const datos = construirConocimiento(leer(rutaCol), leer(rutaOrd), excluir);
fs.writeFileSync(salida, JSON.stringify(datos) + '\n');
console.log(JSON.stringify({ fuentes: datos.fuentes.length, porId: Object.keys(datos.porId).length, porArchivo: Object.keys(datos.porArchivo).length }));
