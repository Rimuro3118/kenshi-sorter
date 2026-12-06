/**
 * Classifier: decides the section of each mod. Ported from BEEP's motor-reglas.js.
 *
 * Precedence (highest first):
 *   1. user override (overrides.json "seccion")
 *   2. anchor (secciones.json "anclajes", by Workshop id or file name): mega-mods
 *   3. evidence points. Weights (secciones.json "pesos"): Workshop guides (conocimiento.json) >
 *      records > Steam tags > folder files > words in title/description, gated and boosted by
 *      the conditions "requiere" and "extra" of each section.
 * A mod whose best section has fewer than confianza.minimoPuntos points is "sin clasificar"
 * (seccion null): the sorter keeps it next to the classified mod above it. Nothing moves without
 * evidence. Hard requirements are not decided here: the sorter glues patches to their parents.
 *
 * All section knowledge lives in data/secciones.json; this file has no section-specific logic.
 */
import fs from 'node:fs';
import { compilarCondicion, evaluar, patronArchivo, regexPalabra } from './condiciones.js';

export const RUTA_SECCIONES = new URL('../data/secciones.json', import.meta.url);
export const RUTA_CONOCIMIENTO = new URL('../data/conocimiento.json', import.meta.url);

export const macroDe = (codigo) => String(codigo).split('.')[0];
const redondear = (n) => Math.round(n * 100) / 100;

/** Loads secciones.json and conocimiento.json (defaults: the package's data/ folder). */
export function cargarReglas({ secciones = RUTA_SECCIONES, conocimiento = RUTA_CONOCIMIENTO } = {}) {
  const leer = (r) => (typeof r === 'object' && !(r instanceof URL) ? r : JSON.parse(fs.readFileSync(r, 'utf8')));
  return { reglas: compilarReglas(leer(secciones)), conocimiento: conocimiento ? leer(conocimiento) : { porId: {}, porArchivo: {} } };
}

/** Validates and pre-compiles secciones.json. Throws with the section code if something is wrong. */
export function compilarReglas(r) {
  if (!r || !Array.isArray(r.secciones) || !r.pesos) throw new Error('secciones.json: faltan "secciones" o "pesos"');
  const codigos = new Set();
  const secciones = r.secciones.map((s, indice) => {
    if (!/^\d+(\.\d+)*$/.test(String(s.codigo))) throw new Error(`secciones.json: código de sección inválido ${JSON.stringify(s.codigo)}`);
    if (codigos.has(s.codigo)) throw new Error(`secciones.json: sección repetida ${s.codigo}`);
    codigos.add(s.codigo);
    const sn = s.senales || {};
    return {
      codigo: s.codigo,
      nombre: s.nombre,
      indice,
      macro: macroDe(s.codigo),
      registros: sn.registros || [],
      registrosNuevos: sn.registrosNuevos || [],
      registrosEditados: sn.registrosEditados || [],
      archivos: (sn.archivos || []).map(patronArchivo),
      tags: (sn.tags || []).map((t) => t.toLowerCase()),
      texto: (sn.texto || []).map((kw) => ({ kw, re: regexPalabra(kw) })),
      requiere: s.requiere ? compilarCondicion(s.requiere, `sección ${s.codigo} (requiere)`) : null,
      extra: (s.extra || []).map((e, k) => ({
        si: compilarCondicion(e.si, `sección ${s.codigo} (extra ${k + 1})`),
        puntos: e.puntos,
        motivo: e.motivo || 'condición',
      })),
    };
  });
  const indice = new Map(secciones.map((s) => [s.codigo, s.indice]));
  for (const a of r.anclajes || []) {
    if (!indice.has(a.seccion)) throw new Error(`secciones.json: el anclaje de ${a.archivo || a.workshopId} apunta a la sección inexistente ${a.seccion}`);
    if (!a.workshopId && !a.archivo) throw new Error('secciones.json: un anclaje necesita "workshopId" o "archivo"');
  }
  const p = r.parches || {};
  return {
    r,
    secciones,
    indice,
    tagsIgnorados: new Set((r.tagsIgnorados || []).map((t) => t.toLowerCase())),
    parcheTexto: [...(p.texto || []), ...(p.menciones || [])].map(regexPalabra),
    parcheExcepciones: (p.excepciones || []).map((e) => new RegExp(e, 'i')),
    anclajes: (r.anclajes || []).map((a) => ({ ...a, archivo: a.archivo ? a.archivo.toLowerCase() : null, workshopId: a.workshopId ? String(a.workshopId) : null })),
    separador: r.separadores ? new RegExp(r.separadores, 'i') : null,
    fijos: (r.fijos || []).map((f) => ({ ...f, re: new RegExp(f.patron, 'i') })),
  };
}

function limpiarTexto(s, max) {
  return String(s || '')
    .replace(/\[\/?[a-z0-9*]+(=[^\]]*)?\]/gi, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .slice(0, max)
    .toLowerCase();
}

function contexto(sn, c) {
  const porTipo = sn.registros.porTipo;
  const pesoTipo = (t) => c.r.registrosPeso?.[t] ?? 1;
  return {
    porTipo,
    pesoTipo,
    // Types can weigh less than 1: thousands of dialogue lines must not outweigh the armours.
    totalPonderado: Object.entries(porTipo).reduce((n, [t, v]) => n + pesoTipo(t) * (v.nuevos + v.editados), 0),
    titulo: limpiarTexto(sn.titulo, 300),
    desc: limpiarTexto(sn.descripcion, 1500),
    tags: sn.tags.map((t) => t.toLowerCase()).filter((t) => !c.tagsIgnorados.has(t)),
    archivos: sn.archivos,
    dependencias: sn.dependencias.length,
  };
}

function puntuar(c, ctx) {
  const { pesos, texto: cfgTexto = {} } = c.r;
  const { porTipo, pesoTipo, totalPonderado: total } = ctx;
  const cuenta = (tipos, campo) =>
    tipos.reduce((n, t) => n + (porTipo[t] ? pesoTipo(t) * (campo ? porTipo[t][campo] : porTipo[t].nuevos + porTipo[t].editados) : 0), 0);
  const puntos = new Map();
  const motivos = [];
  const sumar = (s, fuente, pts, detalle) => {
    if (pts <= 0) return;
    puntos.set(s.codigo, (puntos.get(s.codigo) || 0) + pts);
    motivos.push({ codigo: s.codigo, fuente, puntos: redondear(pts), detalle });
  };
  for (const s of c.secciones) {
    if (s.requiere && !evaluar(s.requiere, ctx)) continue;
    if (total > 0) {
      const n = cuenta(s.registros) + cuenta(s.registrosNuevos, 'nuevos') + cuenta(s.registrosEditados, 'editados');
      if (n) sumar(s, 'registros', pesos.registros * (n / total), `${Math.round((100 * n) / total)} % de los registros`);
    }
    if (s.archivos.length && ctx.archivos.length) {
      const n = ctx.archivos.filter((f) => s.archivos.some((m) => m(f))).length;
      if (n) sumar(s, 'archivos', pesos.archivos * Math.min(1, (2 * n) / ctx.archivos.length), `${n} archivos`);
    }
    if (s.tags.length && ctx.tags.length) {
      const hits = ctx.tags.filter((t) => s.tags.includes(t));
      if (hits.length) sumar(s, 'tags', pesos.tags * (hits.length / ctx.tags.length), hits.join(', '));
    }
    if (s.texto.length) {
      let valor = 0;
      const hits = [];
      for (const { kw, re } of s.texto) {
        if (re.test(ctx.titulo)) {
          valor += cfgTexto.multiplicadorTitulo || 2;
          hits.push(`"${kw}" (título)`);
        } else if (re.test(ctx.desc)) {
          valor += cfgTexto.multiplicadorDescripcion ?? 0.5;
          hits.push(`"${kw}"`);
        }
      }
      if (valor) sumar(s, 'texto', pesos.texto * Math.min(cfgTexto.maxPalabras || 3, valor), hits.slice(0, 4).join(', '));
    }
    for (const e of s.extra) if (evaluar(e.si, ctx)) sumar(s, 'condicion', e.puntos, e.motivo);
  }
  return { puntos, motivos };
}

/** Macro-section first (best shelf + a fraction of the others), then its best sub-section. */
function elegir(puntos, c) {
  const factor = c.r.pasillo?.restoFactor ?? 0.5;
  const estantes = new Map();
  for (const [codigo, pts] of puntos) {
    if (pts <= 0) continue;
    const m = macroDe(codigo);
    if (!estantes.has(m)) estantes.set(m, []);
    estantes.get(m).push(pts);
  }
  const porMacro = new Map();
  for (const [macro, lista] of estantes) {
    const [mejor, ...resto] = lista.sort((x, y) => y - x);
    porMacro.set(macro, mejor + factor * resto.reduce((x, y) => x + y, 0));
  }
  // Ties go to the section lower in the pyramid (it loads later and wins more often in-game).
  const orden = [...porMacro.entries()].sort((a, b) => b[1] - a[1] || (c.indice.get(b[0]) ?? 0) - (c.indice.get(a[0]) ?? 0));
  if (!orden.length) return null;
  // Best sub-section of a macro-section (the macro itself when no sub-section has points).
  const mejorSub = (macro) => {
    const subs = [...puntos.entries()]
      .filter(([codigo, pts]) => macroDe(codigo) === macro && codigo !== macro && pts > 0)
      .sort((a, b) => b[1] - a[1] || c.indice.get(b[0]) - c.indice.get(a[0]));
    return subs.length ? subs[0][0] : macro;
  };
  const [macro, top] = orden[0];
  const segundo = orden[1]?.[1] || 0;
  return {
    seccion: mejorSub(macro),
    puntos: redondear(top),
    ventaja: redondear(top - segundo),
    margen: top > 0 ? redondear((top - segundo) / top) : 0,
    // The first two options (winner and runner-up), with the sub-section each would get.
    opciones: orden.slice(0, 2).map(([m, pts]) => ({ seccion: mejorSub(m), puntos: redondear(pts) })),
    alternativas: orden.slice(0, 3).map(([codigo, pts]) => ({ codigo, puntos: redondear(pts) })),
  };
}

/**
 * Confidence from the winner's advantage over the runner-up (not from the total alone).
 * margen = (1st - 2nd) / 1st, ventaja = 1st - 2nd in points; thresholds in secciones.json "confianza".
 */
export function nivelConfianza({ margen, ventaja }, cfg = {}) {
  const { margenMinimo = 0.2, margenAlto = 0.5, ventajaMinima = 3, ventajaAlta = 10 } = cfg;
  if (margen >= margenAlto && ventaja >= ventajaAlta) return 'alta';
  if (margen >= margenMinimo && ventaja >= ventajaMinima) return 'media';
  return 'baja';
}

/** All evidence grouped by section, highest total first (for the report). */
function agruparEvidencia(motivos) {
  const g = new Map();
  for (const m of motivos) {
    if (!m.codigo || !m.puntos) continue;
    if (!g.has(m.codigo)) g.set(m.codigo, { seccion: m.codigo, total: 0, motivos: [] });
    const e = g.get(m.codigo);
    e.total = redondear(e.total + m.puntos);
    e.motivos.push(`${m.fuente}: ${m.detalle} (+${m.puntos})`);
  }
  return [...g.values()].sort((a, b) => b.total - a.total || (a.seccion < b.seccion ? -1 : 1));
}

/** Guide entry of a mod: by Workshop id, then by file name. */
export function buscarConocido(sn, conocimiento) {
  if (!conocimiento) return null;
  return (sn.workshopId && conocimiento.porId?.[sn.workshopId]) || conocimiento.porArchivo?.[sn.archivo.toLowerCase()] || null;
}

/**
 * Classifies one mod.
 * @param {ReturnType<import('./senales.js').construirSenales>} sn
 * @param {ReturnType<typeof compilarReglas>} c
 * @param {{ conocido?: {s?:Record<string,number>, p?:number}|null, override?: {seccion?:string}|null }} [op]
 * @returns {{ archivo, seccion:string|null, contenido:string|null, esParche, esSeparador, anclaje, fijo,
 *            posGuia, porGuias, override, confianza:'alta'|'media'|'baja'|'ninguna', puntos, margen,
 *            revisar, motivos, alternativas }}
 */
export function clasificar(sn, c, op = {}) {
  const { r } = c;
  const conocido = op.conocido || null;
  const override = op.override || null;
  const archivo = sn.archivo.toLowerCase();
  const nombres = [String(sn.titulo || '').toLowerCase(), archivo.replace(/\.mod$/, '')];
  const salida = {
    archivo: sn.archivo, seccion: null, contenido: null, esParche: false, esSeparador: false, anclaje: null, fijo: null,
    posGuia: conocido?.p ?? null, porGuias: !!conocido, override: false, confianza: 'ninguna', puntos: 0, margen: 0,
    ventaja: 0, revisar: false, motivos: [], opciones: [], alternativas: [], evidencia: [],
  };

  const fijo = c.fijos.find((f) => nombres.some((t) => f.re.test(t)) || f.re.test(archivo));
  if (fijo) return { ...salida, fijo: fijo.posicion, confianza: 'alta', motivos: [{ fuente: 'fijo', puntos: 0, detalle: fijo.fuente || fijo.posicion }] };

  const sep = c.separador && c.separador.exec(nombres[1]);
  if (sep) {
    const codigo = sep[1] && c.indice.has(sep[1]) ? sep[1] : null;
    return {
      ...salida, esSeparador: true, seccion: codigo, anclaje: codigo ? { posicion: -1 } : null, confianza: codigo ? 'alta' : 'ninguna',
      motivos: [{ fuente: 'separador', puntos: 0, detalle: 'separador de orden de carga' }],
    };
  }

  const ctx = contexto(sn, c);
  const { puntos, motivos } = puntuar(c, ctx);
  if (conocido?.s) {
    const votos = Object.values(conocido.s).reduce((a, b) => a + b, 0);
    for (const [codigo, v] of Object.entries(conocido.s)) {
      if (!c.indice.has(codigo)) continue;
      const pts = r.pesos.guia * (v / votos);
      puntos.set(codigo, (puntos.get(codigo) || 0) + pts);
      motivos.push({ codigo, fuente: 'guia', puntos: redondear(pts), detalle: `${v} de ${votos} guías` });
    }
  }

  const anclaje = c.anclajes.find((a) => (a.workshopId && a.workshopId === sn.workshopId) || (a.archivo && a.archivo === archivo));
  const seccionParches = r.parches?.seccion;
  const excepcion = c.parcheExcepciones.some((re) => nombres.some((t) => re.test(t)));
  const esParche = !anclaje && !excepcion && c.parcheTexto.some((re) => nombres.some((t) => re.test(t)));
  const guiaParche = !!conocido?.s && Object.keys(conocido.s).some((k) => macroDe(k) === seccionParches);
  // For patches, what they patch decides the sub-section of the patches aisle.
  const sinParches = new Map([...puntos].filter(([k]) => macroDe(k) !== seccionParches));
  let el = elegir(esParche && !guiaParche ? sinParches : puntos, c);
  const { minimoPuntos = 3 } = r.confianza || {};
  if (el && el.puntos < minimoPuntos) el = { ...el, seccion: null };

  let res = { ...salida, posGuia: conocido?.p ?? null, esParche, motivos, evidencia: agruparEvidencia(motivos) };
  if (el) Object.assign(res, { seccion: el.seccion, puntos: el.puntos, margen: el.margen, ventaja: el.ventaja, opciones: el.opciones, alternativas: el.alternativas });
  if (esParche && r.parches && !guiaParche) {
    const mapa = r.parches.mapa || {};
    const destino = (res.seccion && (mapa[res.seccion] || mapa[macroDe(res.seccion)])) || seccionParches;
    motivos.push({ codigo: destino, fuente: 'parche', puntos: 0, detalle: 'nombre de parche' });
    res = { ...res, contenido: res.seccion, seccion: destino };
  }
  if (res.seccion === null) {
    res.revisar = true;
    res.motivos = [{ fuente: 'sin-clasificar', puntos: res.puntos, detalle: `sin evidencia suficiente (menos de ${minimoPuntos} puntos)` }, ...motivos];
  } else {
    res.confianza = nivelConfianza(res, r.confianza);
    res.revisar = res.confianza === 'baja';
  }

  if (anclaje) {
    res = { ...res, seccion: anclaje.seccion, anclaje: { posicion: anclaje.posicion ?? 1 }, confianza: 'alta', revisar: false };
    res.motivos = [{ codigo: anclaje.seccion, fuente: 'anclaje', puntos: 0, detalle: anclaje.fuente || 'mega-mod anclado' }, ...res.motivos];
  }
  if (override?.seccion && c.indice.has(override.seccion)) {
    res = { ...res, seccion: override.seccion, override: true, confianza: 'alta', revisar: false };
    res.motivos = [{ codigo: override.seccion, fuente: 'override', puntos: 0, detalle: 'elegido por ti' }, ...res.motivos];
  }

  const elegida = (m) => m.codigo && res.seccion && (m.codigo === res.seccion || macroDe(m.codigo) === macroDe(res.seccion) || m.codigo === res.contenido);
  const prioridad = (m) => ({ override: 5, anclaje: 4, 'sin-clasificar': 3, parche: 2 })[m.fuente] ?? (elegida(m) ? 1 : 0);
  res.motivos = [...res.motivos].sort((a, b) => prioridad(b) - prioridad(a) || b.puntos - a.puntos).slice(0, 6);
  return res;
}

/** Classifies a list of signals with guides and overrides. Returns a map lowercase file -> result. */
export function clasificarTodos(lista, { reglas, conocimiento }, { overrides = null, usarGuias = true } = {}) {
  const out = {};
  for (const sn of lista) {
    const mods = overrides?.mods || {};
    const override = (sn.workshopId && mods[sn.workshopId]) || mods[sn.archivo.toLowerCase()] || null;
    out[sn.archivo.toLowerCase()] = { ...clasificar(sn, reglas, { conocido: usarGuias ? buscarConocido(sn, conocimiento) : null, override }), titulo: sn.titulo, workshopId: sn.workshopId };
  }
  return out;
}
