/**
 * Phase 5: field conflicts (read only). Ported from BEEP's analizador-conflictos.js.
 *
 * Which mods change the SAME field of the SAME object with different values, and which one wins
 * with a given load order. Every conflict gets a traffic-light level from secciones.json
 * "conflictos" (by record type): verde (simple values of static objects), ambar (needs a human
 * decision), rojo (never patch automatically: dialogue, world states, towns, game starts...).
 * Kept out of the traffic light: "intencional" (the winner declares the loser as a requirement)
 * and "probablemente intencional" (the winner carries edited objects of the loser).
 *
 * How Kenshi merges two mods is NOT verified yet (test mods: scripts/generar-pruebas-fusion.js).
 * Every rule that depends on it reads SUPUESTOS_FUSION below, and every conflict lists the
 * assumptions it relies on and carries verificado: false until the test confirms them.
 */

/**
 * The merge assumptions, in one place. Change them here after running the fusion test.
 *   verificado         false until the in-game / FCS test confirms the values below.
 *   ganaElUltimo       the last mod to load wins a field (false: the first one wins).
 *   contarRepiteVanilla  a field edited by two mods is a conflict even when one of them only
 *                      restates the vanilla value (case 3). false: such entries are ignored.
 *   listasSumadas      reference lists are merged: each entry (list + referenced object) is its
 *                      own field, so different entries never collide. false: a list edited by two
 *                      mods is one field, compared as a whole.
 */
export const SUPUESTOS_FUSION = Object.freeze({
  verificado: false,
  ganaElUltimo: true,
  contarRepiteVanilla: true,
  listasSumadas: true,
  prueba: 'salida/pruebas-fusion (node scripts/generar-pruebas-fusion.js)',
});

const NIVELES = ['verde', 'ambar', 'rojo'];

/** Traffic-light level of a record type (secciones.json "conflictos"); unknown types: porDefecto. */
export function nivelDe(tipo, cfg = {}) {
  for (const nivel of ['rojo', 'ambar', 'verde']) if ((cfg[nivel] || []).includes(tipo)) return nivel;
  return cfg.porDefecto || 'ambar';
}

const valorTexto = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

/**
 * Fields a mod touches: Map "object|field" -> { tipo, nombre, objeto, campo, valor, lista? }.
 * Pure; `supuestos` decides how reference lists are keyed.
 */
export function camposTocados(datos, supuestos = SUPUESTOS_FUSION) {
  const out = new Map();
  const poner = (r, campo, valor, extra = {}) => {
    const objeto = r.stringID || `${r.tipo}:${r.nombre}`;
    out.set(`${objeto}|${campo}`, { tipo: r.tipo, nombre: r.nombre, objeto, campo, valor: valorTexto(valor), ...extra });
  };
  for (const r of datos.registros || []) {
    poner(r, '(nombre)', r.nombre);
    for (const [clase, clave, v] of r.campos || []) poner(r, `${clase}:${clave}`, v);
    if (supuestos.listasSumadas) {
      for (const [sec, refId, ...d] of r.referencias || []) poner(r, `ref:${sec}:${refId}`, d, { lista: sec, refId });
    } else {
      const porLista = new Map();
      for (const [sec, refId, ...d] of r.referencias || []) {
        if (!porLista.has(sec)) porLista.set(sec, []);
        porLista.get(sec).push(`${refId}=${d.join(',')}`);
      }
      for (const [sec, l] of porLista) poner(r, `lista:${sec}`, l.sort(), { lista: sec });
    }
    for (const [id, destino, huella] of r.listaInstancias || []) poner(r, `instancia:${id}`, [destino, huella]);
  }
  return out;
}

// Fields per mod are the same for the proposed and the current order: computed once per datos.
const memo = new WeakMap();
function tocadosMemo(datos, supuestos) {
  const m = memo.get(datos);
  if (m && m.supuestos === supuestos) return m.campos;
  const campos = camposTocados(datos, supuestos);
  memo.set(datos, { supuestos, campos });
  return campos;
}

/**
 * @param {{ archivo:string, datos?:object, dependencias?:string[] }[]} mods  in load order
 * @param {{ cfg?: object, vanilla?: (objeto:string, campo:string) => string|undefined,
 *           nombreDe?: (stringID:string) => string|undefined, supuestos?: object, maxDetalle?: number }} [op]
 */
export function analizarConflictos(mods, op = {}) {
  const supuestos = op.supuestos || SUPUESTOS_FUSION;
  const maxDetalle = op.maxDetalle ?? 5000;
  const campos = new Map(); // "object|field" -> [{ i, valor }]
  const meta = new Map();
  const listas = new Map(); // "object|list" -> Set of mod indexes
  mods.forEach((m, i) => {
    if (!m.datos) return;
    for (const [k, t] of tocadosMemo(m.datos, supuestos)) {
      if (!campos.has(k)) {
        campos.set(k, []);
        meta.set(k, t);
      }
      campos.get(k).push({ i, valor: t.valor });
      if (t.lista) {
        const kl = `${t.objeto}|${t.lista}`;
        if (!listas.has(kl)) listas.set(kl, new Set());
        listas.get(kl).add(i);
      }
    }
  });

  const deps = mods.map((m) => new Set((m.dependencias || []).map((d) => d.toLowerCase())));
  // Owners of the objects each mod carries edited (the relation behind the soft edge).
  const duenos = mods.map((m) => {
    const propio = m.archivo.toLowerCase();
    const o = new Set();
    for (const r of m.datos?.registros || []) {
      const origen = String(r.stringID || '').toLowerCase().replace(/^[^-]*-/, '');
      if (r.stringID && r.stringID.includes('-') && origen !== propio) o.add(origen);
    }
    return o;
  });
  const resumen = { verde: 0, ambar: 0, rojo: 0, intencionales: 0, probablementeIntencionales: 0, objetos: 0, conRepiteVanilla: 0, listasCompartidas: 0 };
  const objetos = new Set();
  const conflictos = [];
  const pares = new Map();

  for (const [k, todos] of campos) {
    if (todos.length < 2) continue;
    const m = meta.get(k);
    const vanilla = op.vanilla ? op.vanilla(m.objeto, m.campo) : undefined;
    const repiten = vanilla === undefined ? [] : todos.filter((x) => x.valor === vanilla);
    const lista = supuestos.contarRepiteVanilla ? todos : todos.filter((x) => x.valor !== vanilla);
    if (lista.length < 2 || new Set(lista.map((x) => x.valor)).size < 2) continue;

    const gana = lista.reduce((a, b) => (supuestos.ganaElUltimo ? (b.i > a.i ? b : a) : b.i < a.i ? b : a));
    // Intentional: the winner declares every other mod of the field as a requirement (a patch or
    // translation of them). Listed apart so it does not hide real collisions.
    const intencional = lista.every((x) => x.i === gana.i || deps[gana.i].has(mods[x.i].archivo.toLowerCase()));
    // Probably intentional: the winner carries edited objects of every loser (built on top of it)
    // without declaring it. Also kept out of the traffic light.
    const probable = !intencional && lista.every((x) => x.i === gana.i || duenos[gana.i].has(mods[x.i].archivo.toLowerCase()));
    const nivel = nivelDe(m.tipo, op.cfg);
    const usa = ['gana-el-ultimo'];
    if (repiten.length) usa.push('repite-vanilla');
    if (m.lista) usa.push('listas-sumadas');
    if (intencional) resumen.intencionales++;
    else if (probable) resumen.probablementeIntencionales++;
    else resumen[nivel]++;
    if (repiten.length) resumen.conRepiteVanilla++;
    objetos.add(m.objeto);

    if (conflictos.length < maxDetalle) {
      conflictos.push({
        nivel,
        intencional,
        probablementeIntencional: probable,
        tipo: m.tipo,
        objeto: m.nombre || m.objeto,
        id: m.objeto,
        campo: m.refId ? `${m.lista} → ${op.nombreDe?.(m.refId) || m.refId} (${m.refId})` : m.campo.replace(/^[a-z0-9]+:/, ''),
        valores: lista.map((x) => ({ mod: mods[x.i].archivo, valor: x.valor, repiteVanilla: x.valor === vanilla })),
        vanilla: vanilla ?? null,
        gana: mods[gana.i].archivo,
        supuestos: usa,
        verificado: supuestos.verificado,
      });
    }
    if (intencional || probable) continue;
    for (let a = 0; a < lista.length; a++) {
      for (let b = a + 1; b < lista.length; b++) {
        if (lista[a].valor === lista[b].valor) continue; // these two agree on this field
        const [x, y] = [lista[a].i, lista[b].i].sort((p, q) => p - q);
        const pk = `${x}|${y}`;
        const p = pares.get(pk) || { a: mods[x].archivo, b: mods[y].archivo, gana: mods[supuestos.ganaElUltimo ? y : x].archivo, campos: 0, nivel: 'verde' };
        p.campos++;
        if (NIVELES.indexOf(nivel) > NIVELES.indexOf(p.nivel)) p.nivel = nivel;
        pares.set(pk, p);
      }
    }
  }
  resumen.objetos = objetos.size;
  // Lists touched by several mods: summed by assumption (no conflict), reported as not verified.
  resumen.listasCompartidas = [...listas.values()].filter((s) => s.size > 1).length;

  const porNivel = (a, b) => NIVELES.indexOf(b.nivel) - NIVELES.indexOf(a.nivel);
  return {
    supuestos: { ...supuestos },
    resumen,
    pares: [...pares.values()].sort((a, b) => porNivel(a, b) || b.campos - a.campos || (a.a < b.a ? -1 : 1)),
    conflictos: conflictos.sort((a, b) => a.intencional - b.intencional || a.probablementeIntencional - b.probablementeIntencional || porNivel(a, b) || (a.objeto < b.objeto ? -1 : a.objeto > b.objeto ? 1 : 0) || (a.campo < b.campo ? -1 : 1)),
    truncado: resumen.verde + resumen.ambar + resumen.rojo + resumen.intencionales + resumen.probablementeIntencionales > conflictos.length,
  };
}

/**
 * Index of base-game values for the objects in conflict (pure): only the stringIDs asked for are
 * kept, so the big base files are not held in memory.
 * @param {object[]} registrosBase  records of the base files (in load order: later files win)
 * @param {Set<string>} [solo]  stringIDs of interest; all if omitted
 * @param {object} [supuestos]  the same assumptions used by analizarConflictos
 * @param {Set<string>} [soloNombres]  stringIDs whose names are kept (all if omitted)
 */
export function indiceVanilla(registrosBase, solo = null, supuestos = SUPUESTOS_FUSION, soloNombres = null) {
  const valores = {};
  const nombres = {};
  for (const r of registrosBase) {
    if (!soloNombres || soloNombres.has(r.stringID)) nombres[r.stringID] = r.nombre;
    if (solo && !solo.has(r.stringID)) continue;
    const m = (valores[r.stringID] ||= {});
    for (const v of camposTocados({ registros: [r] }, supuestos).values()) m[v.campo] = v.valor;
  }
  return desdeTablas({ valores, nombres });
}

/**
 * The same lookups from plain tables ({ valores: {id: {campo: valor}}, nombres: {id: nombre} }),
 * so the index can be cached as JSON; tablas is returned to save it.
 */
export function desdeTablas(tablas) {
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  return {
    vanilla: (objeto, campo) => (has(tablas.valores, objeto) && has(tablas.valores[objeto], campo) ? tablas.valores[objeto][campo] : undefined),
    nombreDe: (id) => (has(tablas.nombres, id) ? tablas.nombres[id] : undefined),
    tablas,
  };
}
