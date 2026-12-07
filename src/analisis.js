/**
 * Full analysis of an installation (read-only): read mods -> classify -> sort -> plan the new
 * mods.cfg -> diff with the reason for every move -> confirmation code. Shared by the CLI and,
 * in phase 6, by BEEP. It never writes mods.cfg; escribirModsCfg (aplicar.js) does, with the code.
 */
import fs from 'node:fs';
import { leerJson, escribirJsonAtomico } from './json.js';
import path from 'node:path';
import { listarMods } from './rutas.js';
import { CacheMods } from './cache.js';
import { obtenerBase, conjuntoBase } from './base.js';
import { leerMods } from './lectura.js';
import { parsearModsCfg, construirEntradas } from './entradas.js';
import { ordenar } from './ordenador.js';
import { cargarReglas, clasificarTodos } from './clasificador.js';
import { construirSenales, leerInfo, listarArchivosMod } from './senales.js';
import { leerOverrides } from './overrides.js';
import { compararHuellas } from './huella.js';
import { planEscritura, diffOrden, fichaConfirmacion } from './aplicar.js';
import crypto from 'node:crypto';
import { analizarConflictos, indiceVanilla, desdeTablas, SUPUESTOS_FUSION } from './conflictos.js';
import { FORMATO_PARSER } from './parser.js';
import { rutaCacheWorkshop, pideImportar } from './workshop.js';
import { leerColeccionesUsuario, rutaColeccionesUsuario } from './colecciones.js';

/** Base files in the order the game loads them (later ones win). */
const ORDEN_BASE = ['gamedata.base', 'newwworld.mod', 'dialogue.mod', 'rebirth.mod'];

/**
 * Options of analizarConflictos: the vanilla values of the objects two or more mods touch. Reading
 * the base files with fields is the slowest part, so the small index is cached, keyed by base.json's
 * fingerprint (name + size + date of each file) and the objects asked.
 */
function opcionesConflictos(rutas, op, { base, cache, mods, cargadas }) {
  const veces = new Map();
  for (const m of mods) for (const id of new Set((m.datos?.registros || []).map((x) => x.stringID))) veces.set(id, (veces.get(id) || 0) + 1);
  const compartidos = new Set([...veces].filter(([, n]) => n > 1).map(([id]) => id));
  const nombres = new Map();
  for (const m of mods) for (const x of m.datos?.registros || []) if (!nombres.has(x.stringID)) nombres.set(x.stringID, x.nombre);
  // Names of referenced objects (to show "ingredients → Hemp").
  const referidos = new Set();
  for (const m of mods) for (const x of m.datos?.registros || []) if (compartidos.has(x.stringID)) for (const ref of x.referencias || []) referidos.add(ref[1]);
  const supuestos = op.supuestos || SUPUESTOS_FUSION;
  const clave = crypto.createHash('sha256').update(JSON.stringify([FORMATO_PARSER, supuestos.listasSumadas, base.archivos, [...compartidos].sort(), [...referidos].sort()])).digest('hex');
  const rutaVanilla = path.join(op.dirCache, '..', 'vanilla.json');
  const guardado = leerJson(rutaVanilla, null);
  let v;
  if (guardado && guardado.clave === clave) {
    v = desdeTablas(guardado.tablas);
  } else {
    const registrosBase = [];
    const archivosBase = base.archivos.map((a) => a.nombre).sort((a, b) => {
      const ia = ORDEN_BASE.indexOf(a.toLowerCase());
      const ib = ORDEN_BASE.indexOf(b.toLowerCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a < b ? -1 : 1);
    });
    for (const f of archivosBase) {
      const r = cache.leer(path.join(rutas.juego, 'data', f), { campos: true });
      if (r.ok) registrosBase.push(...r.datos.registros);
    }
    cache.guardar();
    v = indiceVanilla(registrosBase, compartidos, supuestos, referidos);
    escribirJsonAtomico(rutaVanilla, { clave, tablas: v.tablas }, { compacto: true });
  }
  return { cfg: cargadas.reglas.r.conflictos || {}, vanilla: v.vanilla, nombreDe: (id) => nombres.get(id) || v.nombreDe(id), supuestos };
}

/**
 * What the Workshop pages say and the .mod files do not (pure): "Required items" that are not
 * installed or not active (critical), and mods whose description asks to import the save.
 * @param {{archivo:string, workshopId?:string}[]} activos   mods in mods.cfg
 * @param {{archivo:string, workshopId?:string}[]} instalados
 * @param {Record<string,{title?:string,description?:string,requeridos?:{id:string,titulo:string}[]}>} workshop
 */
export function revisarWorkshop(activos, instalados, workshop) {
  const idsActivos = new Set(activos.map((m) => m.workshopId).filter(Boolean));
  const idsInstalados = new Set(instalados.map((m) => m.workshopId).filter(Boolean));
  const avisos = [];
  const importar = [];
  for (const m of activos) {
    const w = m.workshopId && workshop[m.workshopId];
    if (!w) continue;
    for (const r of w.requeridos || []) {
      if (idsActivos.has(r.id)) continue;
      const instalado = idsInstalados.has(r.id);
      // Steam has no "optional" list, so authors mark optional items in the title.
      const opcional = /\b(optional|opcional)\b/i.test(r.titulo);
      avisos.push({
        nivel: opcional ? 'aviso' : 'critico', tipo: 'requisito-workshop', mods: [m.archivo], requerido: r,
        texto: `${m.archivo} ${opcional ? 'recomienda (opcional)' : 'necesita'} «${r.titulo}» (Workshop ${r.id}), que ${instalado ? 'está instalado pero no activo en mods.cfg' : 'no está instalado'} (según su página del Workshop).`,
      });
    }
    if (pideImportar(w.description)) importar.push(m.archivo);
  }
  // No data is not "no requirements": say which Workshop mods could not be checked.
  const sinVerificar = activos.filter((m) => m.workshopId && !workshop[m.workshopId]?.requeridos && !workshop[m.workshopId]?.noEncontrado).map((m) => m.archivo);
  if (sinVerificar.length) {
    avisos.push({
      nivel: 'info', tipo: 'requisitos-no-verificados', mods: sinVerificar,
      texto: `Requisitos no verificados (sin datos del Workshop todavía) en ${sinVerificar.length} ${sinVerificar.length === 1 ? 'mod' : 'mods'}: ${sinVerificar.join(', ')}.`,
    });
  }
  return { avisos, checklist: importar.length ? [{ tipo: 'importar-partida', mods: importar }] : [] };
}

const simple = (t) => String(t).toLowerCase().replace(/\.mod$/, '').replace(/[^a-z0-9]/g, '');
/** A Workshop requirement already reported from the .mod header (padre-faltante) is not repeated. */
export function sinDuplicarRequisitos(avisos) {
  const padres = new Set(avisos.filter((a) => a.tipo === 'padre-faltante' && a.padre).map((a) => `${a.mods[0]}|${simple(a.padre)}`));
  for (let i = avisos.length - 1; i >= 0; i--) {
    const a = avisos[i];
    if (a.tipo === 'requisito-workshop' && padres.has(`${a.mods[0]}|${simple(a.requerido.titulo)}`)) avisos.splice(i, 1);
  }
  return avisos;
}

/**
 * @param {{ juego:string, workshop?:string|null }} rutas
 * @param {{ dirCache:string, todos?:boolean, usarGuias?:boolean, rutaOverrides?:string,
 *           conflictos?:boolean, supuestos?:object,
 *           huellasAnteriores?:Record<string,{sha256:string}>|null, reglas?:object,
 *           workshop?: Record<string,{title,description,tags}>|null }} op
 *   workshop: Workshop details by id; default: the cache detallesWorkshop keeps (offline works)
 */
export function analizarInstalacion(rutas, op) {
  if (!rutas.juego) throw new Error('Kenshi no encontrado: usa --juego <ruta>');
  const t0 = performance.now();
  const cache = new CacheMods(op.dirCache);
  const base = obtenerBase(rutas.juego, { ruta: path.join(op.dirCache, '..', 'base.json'), cache });
  const setBase = conjuntoBase(base);
  const rutaCfg = path.join(rutas.juego, 'data', 'mods.cfg');
  const textoCfg = fs.existsSync(rutaCfg) ? fs.readFileSync(rutaCfg, 'utf8') : '';
  const cfg = parsearModsCfg(textoCfg);

  const instalados = listarMods(rutas);
  const porNombre = new Map(instalados.map((m) => [m.archivo.toLowerCase(), m]));
  const avisos = [];
  const objetivos = [];
  for (const f of cfg) {
    const m = porNombre.get(f.toLowerCase());
    if (m) objetivos.push(m);
    else avisos.push({ nivel: 'aviso', tipo: 'en-cfg-no-instalado', mods: [f], texto: `${f} está en mods.cfg pero no está instalado; su línea se conserva.` });
  }
  if (op.todos) for (const m of instalados) if (!objetivos.includes(m)) objetivos.push(m);

  const lectura = leerMods(objetivos, { cache });
  cache.guardar();
  avisos.push(...lectura.avisos);
  // Current positions count only the mods that are present, so a missing line is not a "move".
  const cfgPresentes = cfg.filter((f) => porNombre.has(f.toLowerCase()));
  const overrides = leerOverrides(op.rutaOverrides);
  const workshop = op.workshop ?? leerJson(rutaCacheWorkshop(op.dirCache), {}) ?? {};
  const nombresInstalados = new Set(porNombre.keys());
  const senales = lectura.mods.map((m) => {
    const info = leerInfo(m.ruta);
    const id = m.workshopId || info?.workshopId;
    return construirSenales(m, setBase, { info, archivos: listarArchivosMod(m.ruta), workshop: (id && workshop[id]) || null, instalados: nombresInstalados });
  });
  const ws = revisarWorkshop(lectura.mods, instalados, workshop);
  avisos.push(...ws.avisos);
  const cargadas = op.reglas || cargarReglas();
  // The user's own Workshop collections (next to overrides.json); null when not imported.
  const colecciones = op.colecciones !== undefined ? op.colecciones : leerColeccionesUsuario(rutaColeccionesUsuario(op.rutaOverrides));
  const clasificacion = clasificarTodos(senales, cargadas, { overrides, usarGuias: op.usarGuias !== false, colecciones });

  // --- Field conflicts (phase 5). The current order is analysed first: the mods with real (not
  // intentional) conflicts are the only low-confidence ones that wait for confirmation. ---------
  const porArchivo = new Map(lectura.mods.map((m) => [m.archivo.toLowerCase(), m]));
  const enOrden = (lista) => lista.map((f) => porArchivo.get(f.toLowerCase())).filter(Boolean)
    .map((m) => ({ archivo: m.archivo, datos: m.datos, dependencias: m.datos?.cabecera.dependencias || [] }));
  let opc = null;
  let conConflicto = null;
  let actual = null;
  if (op.conflictos !== false) {
    opc = opcionesConflictos(rutas, op, { base, cache, mods: lectura.mods, cargadas });
    actual = analizarConflictos(enOrden(cfgPresentes), { ...opc, maxDetalle: 0 });
    conConflicto = new Set(actual.pares.flatMap((p) => [p.a.toLowerCase(), p.b.toLowerCase()]));
  }

  const entradas = construirEntradas(lectura.mods, cfgPresentes, setBase, { secciones: clasificacion, overrides, conConflicto });
  const r = ordenar(entradas, { base: setBase });
  avisos.push(...r.avisos);
  sinDuplicarRequisitos(avisos);
  const automaticos = new Set(entradas.filter((e) => e.automatico).map((e) => e.archivo.toLowerCase()));

  const huellas = Object.fromEntries(lectura.mods.filter((m) => m.huella).map((m) => [m.archivo.toLowerCase(), m.huella]));
  const cambios = op.huellasAnteriores ? compararHuellas(op.huellasAnteriores, huellas) : null;

  const detalle = r.detalle.map((d) => {
    const c = clasificacion[d.archivo.toLowerCase()];
    return {
      ...d,
      titulo: c.titulo,
      workshopId: c.workshopId,
      confianza: c.confianza,
      puntos: c.puntos,
      ventaja: c.ventaja,
      opciones: c.opciones,
      porGuias: c.porGuias,
      esParche: c.esParche,
      contenido: c.contenido,
      clasificacion: c.motivos,
      evidencia: c.evidencia,
      explicacion: c.explicacion,
      sugerencia: c.sugerencia,
      // Low confidence placed on its own (no real conflicts); "porConfirmar" waits for the user.
      automatico: automaticos.has(d.archivo.toLowerCase()),
      porConfirmar: !!d.seccionSugerida && !c.override,
      cambiadoDesdeUltimoAnalisis: !!cambios && cambios.cambiados.includes(d.archivo.toLowerCase()),
    };
  });

  const conflictos = opc ? { propuesto: analizarConflictos(enOrden(r.orden), opc), actual: actual.resumen } : null;

  const fijosAlFinal = new Set(Object.values(clasificacion).filter((c) => c.fijo === 'ultimo').map((c) => c.archivo.toLowerCase()));
  const plan = planEscritura(cfg, r.orden, fijosAlFinal);
  const diff = diffOrden(cfg, plan.lineas, detalle, { cambiados: cambios?.cambiados });
  return {
    rutaCfg,
    ordenActual: cfg,
    orden: r.orden,
    lineas: plan.lineas,
    detalle,
    avisos,
    descartadas: r.descartadas,
    diff,
    checklist: ws.checklist,
    // With --todos the proposal activates installed mods that are not in mods.cfg: never written.
    conflictos,
    escribible: !op.todos,
    ficha: fichaConfirmacion(textoCfg, plan.lineas),
    huellas,
    cambios,
    ms: Math.round(performance.now() - t0),
  };
}
