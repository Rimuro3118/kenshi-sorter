/**
 * Classifier: decides the section of each mod. Ported from BEEP's motor-reglas.js.
 *
 * Precedence (highest first):
 *   1. user override (overrides.json "seccion")
 *   2. anchor (secciones.json "anclajes", by Workshop id or file name): mega-mods
 *   3. evidence points. Weights (secciones.json "pesos"): Workshop guides (conocimiento.json),
 *      content signatures ("firmas": the fields and lists a mod edits, the records it creates, the
 *      files it brings), mods similar to the ones the user already placed (overrides), overhaul
 *      breadth, records by type, folder files; then Steam tags and words of the title/description,
 *      which can confirm the content evidence but never outweigh it.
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
      firmas: (s.firmas || []).map((f, k) => compilarFirma(f, `sección ${s.codigo} (firma ${k + 1})`)),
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

/** A name list of a signature: exact names, or globs with "*" ("*price mult*", "*" = any). */
const nombreCoincide = (patron) => {
  const p = String(patron).toLowerCase();
  if (!p.includes('*')) return (x) => x.toLowerCase() === p;
  const partes = p.split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp('^' + partes.join('.*') + '$');
  return (x) => re.test(x.toLowerCase());
};

/**
 * Content signature of a section (secciones.json "firmas"). Exactly one of:
 *   editados: { TYPE: [field or list names] }  records editing someone else's object whose changed
 *             fields or lists include one of the names; points ∝ share of the weighted records
 *   nuevos:   [TYPE...]                         records of these types created by the mod
 *   archivos: [patterns]                        files of the mod folder
 * Optional: requiere (condition), saturar (count that gives full points to nuevos/archivos, def. 1),
 * proporcion { de:[TYPE], frente:[TYPE] } (multiplies by new de / (de + frente)), puntos (def.
 * pesos.firmas). "que" is the plain-language sentence shown to the user; {n} = matches.
 */
function compilarFirma(f, donde) {
  const modos = ['editados', 'nuevos', 'archivos'].filter((k) => f[k]);
  if (modos.length !== 1) throw new Error(`secciones.json: ${donde} necesita exactamente uno de "editados", "nuevos" o "archivos"`);
  if (!f.que || !f.que.includes('{n}')) throw new Error(`secciones.json: ${donde} necesita "que" con {n}`);
  return {
    que: f.que,
    puntos: f.puntos ?? null,
    saturar: f.saturar ?? 1,
    editados: f.editados ? new Map(Object.entries(f.editados).map(([t, nombres]) => [t, nombres.map(nombreCoincide)])) : null,
    nuevos: f.nuevos || null,
    archivos: f.archivos ? f.archivos.map(patronArchivo) : null,
    proporcion: f.proporcion || null,
    requiere: f.requiere ? compilarCondicion(f.requiere, `${donde} (requiere)`) : null,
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
    editados: sn.editados || [],
    nuevosDe: (tipos) => tipos.reduce((n, t) => n + (porTipo[t]?.nuevos || 0), 0),
  };
}

/** Points of one signature for a mod: { n, frac } or null when it does not apply. */
function puntuarFirma(f, ctx) {
  if (f.requiere && !evaluar(f.requiere, ctx)) return null;
  let n = 0;
  let frac = 0;
  if (f.editados) {
    let ponderado = 0;
    for (const r of ctx.editados) {
      const nombres = f.editados.get(r.tipo);
      if (nombres && nombres.some((m) => r.campos.some(m) || r.refs.some(m))) {
        n++;
        ponderado += ctx.pesoTipo(r.tipo);
      }
    }
    frac = ctx.totalPonderado > 0 ? Math.min(1, ponderado / ctx.totalPonderado) : 0;
  } else {
    n = f.nuevos ? ctx.nuevosDe(f.nuevos) : ctx.archivos.filter((a) => f.archivos.some((m) => m(a))).length;
    frac = Math.min(1, n / f.saturar);
  }
  if (!n || !frac) return null;
  if (f.proporcion) {
    const de = ctx.nuevosDe(f.proporcion.de || []);
    const frente = ctx.nuevosDe(f.proporcion.frente || []);
    if (de + frente) frac *= de / (de + frente);
  }
  return { n, frac };
}

/** Evidence of fields and records (or from people) that words can confirm but never outweigh. */
const ESTRUCTURALES = new Set(['registros', 'firma', 'amplitud', 'guia', 'aprendido']);

/** "Crea {n} {animal|animales}" -> "Crea 1 animal" / "Crea 3 animales". */
export const frase = (que, n) => que.replace('{n}', String(n)).replace(/\{([^|{}]*)\|([^|{}]*)\}/g, (_, uno, varios) => (n === 1 ? uno : varios));

/**
 * Overhaul by breadth: many edited objects of many different types (no names involved).
 * secciones.json "overhaul": { seccion, minEditados, minTipos, minPorTipo, puntos }.
 */
function amplitud(ctx, cfg) {
  if (!cfg) return null;
  const porTipo = new Map();
  for (const r of ctx.editados) if (ctx.pesoTipo(r.tipo) >= 1) porTipo.set(r.tipo, (porTipo.get(r.tipo) || 0) + 1);
  const editados = [...porTipo.values()].reduce((a, b) => a + b, 0);
  const tipos = [...porTipo.values()].filter((v) => v >= (cfg.minPorTipo ?? 3)).length;
  return editados >= cfg.minEditados && tipos >= cfg.minTipos ? { editados, tipos } : null;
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
      if (n) sumar(s, 'archivos', pesos.archivos * Math.min(1, (2 * n) / ctx.archivos.length), `${n} ${n === 1 ? 'archivo' : 'archivos'}`);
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
    for (const f of s.firmas) {
      const r = puntuarFirma(f, ctx);
      if (r) sumar(s, 'firma', (f.puntos ?? pesos.firmas ?? 15) * r.frac, frase(f.que, r.n));
    }
  }
  const amp = amplitud(ctx, c.r.overhaul);
  if (amp) {
    const s = c.secciones[c.indice.get(c.r.overhaul.seccion)];
    sumar(s, 'amplitud', c.r.overhaul.puntos, `Edita ${amp.editados} objetos del juego de ${amp.tipos} tipos distintos (overhaul)`);
  }
  return { puntos, motivos };
}

/**
 * Words (title, description, Steam tags) confirm the content evidence but never outweigh it: when
 * the mod has content evidence, each section's word points are capped at its own content points.
 */
function limitarPalabras(puntos, motivos, minimo) {
  const estr = new Map();
  for (const m of motivos) if (m.codigo && ESTRUCTURALES.has(m.fuente)) estr.set(m.codigo, (estr.get(m.codigo) || 0) + m.puntos);
  if (Math.max(0, ...estr.values()) < minimo) return puntos;
  const out = new Map();
  for (const [codigo, pts] of puntos) {
    const e = estr.get(codigo) || 0;
    out.set(codigo, e + Math.min(pts - e, e));
  }
  return out;
}

/**
 * Macro-section of the best single section, then its best sub-section. The sum of a macro-section
 * only breaks ties: a section with more points never loses to several weaker ones of another aisle.
 */
function elegir(puntos, c) {
  const porMacro = new Map(); // macro -> [best, sum]
  for (const [codigo, pts] of puntos) {
    if (pts <= 0) continue;
    const m = macroDe(codigo);
    const [mejor = 0, suma = 0] = porMacro.get(m) || [];
    porMacro.set(m, [Math.max(mejor, pts), suma + pts]);
  }
  // Ties go to the section lower in the pyramid (it loads later and wins more often in-game).
  const orden = [...porMacro.entries()]
    .sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || (c.indice.get(b[0]) ?? 0) - (c.indice.get(a[0]) ?? 0))
    .map(([m, [mejor]]) => [m, mejor]);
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
 * @param {{ conocido?: {s?:Record<string,number>, p?:number}|null, override?: {seccion?:string}|null,
 *           coleccion?: {s:string, f?:string}|null }} [op]
 *   coleccion: the section the user's own Workshop collection gives this mod (beats guides and
 *   content, loses to the user's decision).
 * @returns {{ archivo, seccion:string|null, contenido:string|null, esParche, esSeparador, anclaje, fijo,
 *            posGuia, porGuias, override, confianza:'alta'|'media'|'baja'|'ninguna', puntos, margen,
 *            revisar, motivos, alternativas }}
 */
export function clasificar(sn, c, op = {}) {
  const { r } = c;
  const conocido = op.conocido || null;
  const override = op.override || null;
  const coleccion = op.coleccion || null;
  const archivo = sn.archivo.toLowerCase();
  const nombres = [String(sn.titulo || '').toLowerCase(), archivo.replace(/\.mod$/, '')];
  const salida = {
    archivo: sn.archivo, seccion: null, contenido: null, esParche: false, esSeparador: false, anclaje: null, fijo: null,
    posGuia: conocido?.p ?? null, porGuias: !!conocido, override: false, confianza: 'ninguna', puntos: 0, margen: 0,
    ventaja: 0, revisar: false, motivos: [], opciones: [], alternativas: [], evidencia: [],
  };

  const fijo = c.fijos.find((f) => nombres.some((t) => f.re.test(t)) || f.re.test(archivo));
  if (fijo) {
    const r = { ...salida, fijo: fijo.posicion, confianza: 'alta', motivos: [{ fuente: 'fijo', puntos: 0, detalle: fijo.fuente || fijo.posicion }] };
    return { ...r, explicacion: explicar(r, [], c), sugerencia: null };
  }

  const sep = c.separador && c.separador.exec(nombres[1]);
  if (sep) {
    const codigo = sep[1] && c.indice.has(sep[1]) ? sep[1] : null;
    return {
      ...salida, esSeparador: true, seccion: codigo, anclaje: codigo ? { posicion: -1 } : null, confianza: codigo ? 'alta' : 'ninguna',
      motivos: [{ fuente: 'separador', puntos: 0, detalle: 'separador de orden de carga' }],
      explicacion: 'Separador de orden de carga', sugerencia: null,
    };
  }

  const ctx = contexto(sn, c);
  const p = puntuar(c, ctx);
  const motivos = p.motivos;
  let puntos = p.puntos;
  // Mods the user already placed are examples: a similar mod gets points for the same section.
  const ejemplo = mejorEjemplo(rasgos(sn), op.ejemplos, r.aprendizaje);
  if (ejemplo && c.indice.has(ejemplo.seccion)) {
    const pts = (r.pesos.aprendido ?? 15) * ejemplo.similitud;
    puntos.set(ejemplo.seccion, (puntos.get(ejemplo.seccion) || 0) + pts);
    motivos.push({ codigo: ejemplo.seccion, fuente: 'aprendido', puntos: redondear(pts), detalle: `Se parece a ${ejemplo.titulo} (${Math.round(ejemplo.similitud * 100)} %), que pusiste en ${ejemplo.seccion}` });
  }
  if (conocido?.s) {
    const votos = Object.values(conocido.s).reduce((a, b) => a + b, 0);
    for (const [codigo, v] of Object.entries(conocido.s)) {
      if (!c.indice.has(codigo)) continue;
      const pts = r.pesos.guia * (v / votos);
      puntos.set(codigo, (puntos.get(codigo) || 0) + pts);
      motivos.push({ codigo, fuente: 'guia', puntos: redondear(pts), detalle: `${v} de ${votos} guías` });
    }
  }

  const { minimoPuntos = 3 } = r.confianza || {};
  puntos = limitarPalabras(puntos, motivos, minimoPuntos);

  const anclaje = c.anclajes.find((a) => (a.workshopId && a.workshopId === sn.workshopId) || (a.archivo && a.archivo === archivo));
  const seccionParches = r.parches?.seccion;
  const excepcion = c.parcheExcepciones.some((re) => nombres.some((t) => re.test(t)));
  const esParche = !anclaje && !excepcion && c.parcheTexto.some((re) => nombres.some((t) => re.test(t)));
  const guiaParche = !!conocido?.s && Object.keys(conocido.s).some((k) => macroDe(k) === seccionParches);
  // For patches, what they patch decides the sub-section of the patches aisle.
  const sinParches = new Map([...puntos].filter(([k]) => macroDe(k) !== seccionParches));
  // A patch by name that the guides also put among patches: what it patches supports that choice,
  // it is not a rival, so the confidence compares only patch sections.
  const soloParches = new Map([...puntos].filter(([k]) => macroDe(k) === seccionParches));
  let el = elegir(esParche ? (guiaParche ? soloParches : sinParches) : puntos, c);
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

  // Name anchors are only a fallback: an overhaul already found by its breadth keeps that evidence.
  if (anclaje) {
    res = { ...res, seccion: anclaje.seccion, anclaje: { posicion: anclaje.posicion ?? 1 }, confianza: 'alta', revisar: false };
    res.motivos = [{ codigo: anclaje.seccion, fuente: 'anclaje', puntos: 0, detalle: anclaje.fuente || 'mega-mod anclado' }, ...res.motivos];
  }
  // Weak signal: a new faction that also brings enough research and places looks like a faction
  // expansion (8.2). Only when nothing stronger (guides, the user's collection) placed it; low confidence.
  const ex = r.expansionFaccion;
  const nuevos = (t) => sn.registros?.porTipo?.[t]?.nuevos || 0;
  if (ex && !anclaje && !conocido?.s && !coleccion && res.seccion === ex.desde && c.indice.has(ex.hacia)
    && nuevos('RESEARCH') >= ex.minInvestigaciones && nuevos('TOWN') >= ex.minLugares) {
    const detalle = `Crea una facción con ${nuevos('RESEARCH')} investigaciones y ${nuevos('TOWN')} lugares (señal débil)`;
    res = { ...res, seccion: ex.hacia, confianza: 'baja', revisar: true, expansion: detalle };
    res.motivos = [{ codigo: ex.hacia, fuente: 'expansion', puntos: 0, detalle }, ...res.motivos];
  }
  // The user's own collection beats guides and content (only their decision beats it).
  if (coleccion?.s && c.indice.has(coleccion.s)) {
    const detalle = coleccion.f ? `tu colección «${coleccion.f}»` : 'tu colección';
    res = { ...res, seccion: coleccion.s, contenido: null, confianza: 'alta', revisar: false, expansion: undefined, coleccion: detalle };
    res.motivos = [{ codigo: coleccion.s, fuente: 'coleccion', puntos: 0, detalle }, ...res.motivos];
  }
  // What BEEP would suggest without the user's decision (exported with the decisions).
  res.sugerencia = { seccion: res.seccion, confianza: res.confianza, explicacion: explicar(res, motivos, c) };
  if (override?.seccion && c.indice.has(override.seccion)) {
    res = { ...res, seccion: override.seccion, override: true, confianza: 'alta', revisar: false };
    res.motivos = [{ codigo: override.seccion, fuente: 'override', puntos: 0, detalle: 'elegido por ti' }, ...res.motivos];
  }

  const elegida = (m) => m.codigo && res.seccion && (m.codigo === res.seccion || macroDe(m.codigo) === macroDe(res.seccion) || m.codigo === res.contenido);
  const prioridad = (m) => ({ override: 6, coleccion: 5, anclaje: 4, expansion: 4, 'sin-clasificar': 3, parche: 2 })[m.fuente] ?? (elegida(m) ? 1 : 0);
  res.motivos = [...res.motivos].sort((a, b) => prioridad(b) - prioridad(a) || b.puntos - a.puntos).slice(0, 6);
  res.explicacion = res.override ? `Lo elegiste tú → ${nombreSeccion(c, res.seccion)}` : res.sugerencia.explicacion;
  return res;
}

/** Display name of a section ("Economía (dinero)"). */
export function nombreSeccion(c, codigo) {
  const s = codigo == null ? null : c.secciones[c.indice.get(codigo)];
  return s ? s.nombre : 'sin sección';
}

const ORDEN_FRASE = ['anclaje', 'firma', 'amplitud', 'aprendido', 'guia', 'registros', 'archivos', 'condicion', 'texto', 'tags'];

/** One plain-language sentence: what was detected → where it goes. */
export function explicar(res, motivos, c) {
  if (res.esSeparador) return 'Separador de orden de carga';
  if (res.fijo) return res.fijo === 'primero' ? 'Va siempre al principio' : 'Va siempre al final';
  if (res.seccion == null) return 'Sin pruebas suficientes de lo que hace: conserva su sitio';
  const destino = nombreSeccion(c, res.seccion);
  if (res.coleccion) return `Así está en ${res.coleccion} → ${destino}`;
  if (res.expansion) return `${res.expansion} → ${destino}`;
  const objetivo = res.contenido ?? res.seccion;
  const propios = motivos.filter((m) => m.codigo && (m.codigo === objetivo || m.codigo === res.seccion || (m.fuente !== 'guia' && macroDe(m.codigo) === macroDe(objetivo))));
  // The evidence that weighed most; words and tags only when nothing else supports the section.
  const palabras = (x) => x.fuente === 'texto' || x.fuente === 'tags';
  const m = propios.filter((x) => ORDEN_FRASE.includes(x.fuente))
    .sort((a, b) => palabras(a) - palabras(b) || b.puntos - a.puntos || ORDEN_FRASE.indexOf(a.fuente) - ORDEN_FRASE.indexOf(b.fuente))[0];
  let frase;
  if (!m) frase = 'Por su contenido';
  else if (m.fuente === 'anclaje') frase = `Overhaul conocido (${m.detalle})`;
  else if (m.fuente === 'firma' || m.fuente === 'amplitud' || m.fuente === 'aprendido') frase = m.detalle;
  else if (m.fuente === 'guia') frase = `Así lo colocan ${m.detalle} del Workshop`;
  else if (m.fuente === 'registros') frase = `El ${m.detalle.replace(' de los registros', '')} de sus objetos son de este tipo`;
  else if (m.fuente === 'archivos') frase = `Trae ${m.detalle} típicos de esta sección`;
  else if (m.fuente === 'condicion') frase = m.detalle.charAt(0).toUpperCase() + m.detalle.slice(1);
  else if (m.fuente === 'texto') frase = `Su título o descripción dice ${m.detalle.replace(/ \(título\)/g, '')}`;
  else frase = `Etiquetas del Workshop: ${m.detalle}`;
  const minus = (x) => x.charAt(0).toLowerCase() + x.slice(1);
  if (res.esParche && res.contenido) frase = `Parche (por su nombre) de ${minus(nombreSeccion(c, res.contenido))}: ${minus(frase)}`;
  else if (res.esParche) frase = m ? `Parche (por su nombre): ${minus(frase)}` : 'Parche (por su nombre)';
  return `${frase} → ${destino}`;
}

const PALABRAS_VACIAS = new Set(['the', 'and', 'for', 'with', 'mod', 'more', 'have', 'from', 'this', 'that', 'kenshi', 'version', 'edition', 'fixed', 'patch']);

/** Features of a mod for "similar to a mod you placed": record types, edited fields, tags, words. */
export function rasgos(sn) {
  const out = new Set();
  for (const [t, v] of Object.entries(sn.registros?.porTipo || {})) {
    if (v.nuevos) out.add(`n:${t}`);
    if (v.editados) out.add(`e:${t}`);
  }
  for (const r of sn.editados || []) for (const k of [...r.campos, ...r.refs]) out.add(`c:${r.tipo}:${k}`);
  for (const t of sn.tags || []) out.add(`t:${t.toLowerCase()}`);
  for (const w of String(sn.titulo || '').toLowerCase().split(/[^a-z0-9]+/)) if (w.length >= 4 && !PALABRAS_VACIAS.has(w)) out.add(`w:${w}`);
  return out;
}

/** Most similar example (Jaccard of features) at or above the threshold, or null. */
export function mejorEjemplo(mios, ejemplos, cfg = {}) {
  const umbral = cfg?.umbral ?? 0.5;
  let mejor = null;
  for (const e of ejemplos || []) {
    let comunes = 0;
    for (const x of mios) if (e.rasgos.has(x)) comunes++;
    const union = mios.size + e.rasgos.size - comunes;
    const similitud = union ? comunes / union : 0;
    if (similitud >= umbral && (!mejor || similitud > mejor.similitud)) mejor = { ...e, similitud };
  }
  return mejor;
}

/** Classifies a list of signals with guides and overrides. Returns a map lowercase file -> result. */
export function clasificarTodos(lista, { reglas, conocimiento }, { overrides = null, usarGuias = true, colecciones = null } = {}) {
  const out = {};
  const mods = overrides?.mods || {};
  const overrideDe = (sn) => (sn.workshopId && mods[sn.workshopId]) || mods[sn.archivo.toLowerCase()] || null;
  // The mods the user placed by hand are the examples to learn from.
  const ejemplos = lista.filter((sn) => overrideDe(sn)?.seccion && !overrideDe(sn).soloEste).map((sn) => ({ titulo: sn.titulo, seccion: overrideDe(sn).seccion, rasgos: rasgos(sn) }));
  for (const sn of lista) {
    const override = overrideDe(sn);
    const coleccion = (sn.workshopId && colecciones?.mods?.[sn.workshopId]) || null;
    out[sn.archivo.toLowerCase()] = { ...clasificar(sn, reglas, { conocido: usarGuias ? buscarConocido(sn, conocimiento) : null, override, coleccion, ejemplos: override ? [] : ejemplos }), titulo: sn.titulo, workshopId: sn.workshopId };
  }
  return out;
}
