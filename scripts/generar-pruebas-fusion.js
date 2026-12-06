#!/usr/bin/env node
/**
 * Phase 5: generates two minimal .mod files to verify, in the FCS or in the game, how Kenshi merges
 * two mods that edit the same vanilla object (Bread, 1946-gamedata.base).
 *
 *   node scripts/generar-pruebas-fusion.js [carpeta destino]   (default: salida/pruebas-fusion)
 *
 * Each mod is written like a real v16 edit: record id 0, the vanilla stringID, flags 0x80000001 and
 * only the fields it changes (the layout observed in installed Workshop mods).
 *
 *   case  field / list                    vanilla                 A                 B
 *   1     int value                       300                     1111              2222
 *   2     string description              "Horrible, dry ..."     "PRUEBA A ..."    (untouched)
 *   2b    int inventory footprint width   3                       (untouched)       1
 *   3     float weight kg                 0.1                     5                 0.1 (restates vanilla)
 *   4     ingredients (reference list)    Water, Strawflour       + Wheatstraw      + Hemp
 *   5     int stackable                   (Stackable Items: 25)   (untouched)       (untouched)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escribirMod } from '../test/helpers/generador-mod.js';
import { leerModBuffer } from '../src/parser.js';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const destino = path.resolve(process.argv[2] || path.join(RAIZ, 'salida', 'pruebas-fusion'));

const PAN = '1946-gamedata.base';
const FLAG_EDICION = 0x80000001 | 0; // signed int32, as in real v16 edits
const cabecera = (letra) => ({
  version: 16,
  versionMod: 1,
  autor: 'kenshi-sorter',
  descripcion: `Prueba de fusión campo por campo (mod ${letra}). Edita solo el Pan (Bread). Bórralo después de la prueba.`,
  dependencias: ['gamedata.base'],
  referencias: [],
  ultimoId: 0,
});

const mods = {
  'KS Prueba Fusion A': {
    ...cabecera('A'),
    registros: [{
      tipo: 'ITEM', idNum: 0, nombre: 'Bread', stringID: PAN, flags: FLAG_EDICION,
      int: { value: 1111 },
      float: { 'weight kg': 5 },
      string: { description: 'PRUEBA A: esta descripción viene del mod A.' },
      refs: { ingredients: [['1913-gamedata.base', 100, 100, 0]] }, // + Wheatstraw
    }],
  },
  'KS Prueba Fusion B': {
    ...cabecera('B'),
    registros: [{
      tipo: 'ITEM', idNum: 0, nombre: 'Bread', stringID: PAN, flags: FLAG_EDICION,
      int: { value: 2222, 'inventory footprint width': 1 },
      float: { 'weight kg': 0.1 }, // restates the vanilla value
      refs: { ingredients: [['1965-gamedata.base', 100, 100, 0]] }, // + Hemp
    }],
  },
};

const resumen = [];
for (const [nombre, def] of Object.entries(mods)) {
  const buf = escribirMod(def);
  const leido = leerModBuffer(buf, { campos: true }); // self-check with the real parser
  if (leido.bytesSobrantes !== 0 || leido.registros.length !== 1 || leido.registros[0].stringID !== PAN) throw new Error(`${nombre}: el archivo generado no se relee bien`);
  const dir = path.join(destino, nombre);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${nombre}.mod`), buf);
  resumen.push({ mod: `${nombre}.mod`, bytes: buf.length, campos: leido.registros[0].campos.length, referencias: leido.registros[0].referencias.length });
}
console.log(JSON.stringify({ destino, mods: resumen }));
