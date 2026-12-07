/**
 * mods.cfg reading and the bridge from read mods to the sorter's input.
 */
import fs from 'node:fs';
import path from 'node:path';
import { clasificarOrigenes } from './parser.js';
import { overridePara } from './overrides.js';

/** Parses the text of mods.cfg: one file name per line (CRLF or LF), blanks ignored. Pure. */
export function parsearModsCfg(texto) {
  return String(texto || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Reads <Kenshi>/data/mods.cfg. Missing file => empty list. */
export function leerModsCfg(gamePath) {
  try {
    return parsearModsCfg(fs.readFileSync(path.join(gamePath, 'data', 'mods.cfg'), 'utf8'));
  } catch {
    return [];
  }
}

/**
 * Builds the sorter's input from read mods.
 * @param {object[]} leidos  result of leerMods(...).mods (estado 'ok' | 'ilegible')
 * @param {string[]} ordenActual  mods.cfg lines
 * @param {Set<string>} base  base-game origins
 * @param {{ secciones?: Record<string, {seccion:string|null, confianza?:any, posGuia?:number|null,
 *           anclaje?:object|null, fijo?:string|null, titulo?:string, workshopId?:string|null}>,
 *           overrides?: { mods: Record<string, object> }, conConflicto?: Set<string>|null }} [extra]
 *           classifier output (keyed by lowercase file name), the contents of overrides.json and the
 *           lowercase files with real (not intentional) field conflicts, all optional
 */
export function construirEntradas(leidos, ordenActual, base, extra = {}) {
  const pos = new Map(ordenActual.map((f, i) => [f.toLowerCase(), i]));
  return leidos.map((m) => {
    const clave = m.archivo.toLowerCase();
    const c = (extra.secciones || {})[clave] || {};
    // Low confidence moves a mod on its own ("colocado automáticamente") unless it has real field
    // conflicts (not intentional): there the order changes the game, so it waits for the user's
    // confirmation. Without conflict information (null) every low-confidence mod waits.
    const baja = c.confianza === 'baja' && !c.override;
    const quieto = baja && (!extra.conConflicto || extra.conConflicto.has(clave));
    const entrada = {
      archivo: m.archivo,
      seccion: quieto ? null : c.seccion ?? null,
      seccionSugerida: quieto ? c.seccion : null,
      automatico: baja && !quieto && c.seccion != null,
      esParche: !!c.esParche,
      esSeparador: !!c.esSeparador,
      confianza: c.confianza ?? 0,
      posActual: pos.has(clave) ? pos.get(clave) : null,
      posGuia: c.posGuia ?? null,
      anclaje: c.anclaje ?? null,
      fijo: c.fijo ?? null,
      titulo: c.titulo ?? '',
      override: overridePara(extra.overrides, { workshopId: m.workshopId || c.workshopId, archivo: m.archivo }),
      dependencias: [],
      duenosEditados: {},
      registros: { total: 0, ediciones: 0 },
    };
    if (m.estado !== 'ok') return entrada; // unreadable: no evidence, it keeps its place
    const o = clasificarOrigenes(m.datos, m.archivo, base);
    entrada.dependencias = m.datos.cabecera.dependencias;
    entrada.duenosEditados = o.edicionesOtros;
    entrada.registros = { total: o.total, ediciones: o.edicionesVanilla + Object.values(o.edicionesOtros).reduce((a, b) => a + b, 0) };
    return entrada;
  });
}
