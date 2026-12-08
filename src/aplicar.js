/**
 * Phase 4: preview, writing and backups of mods.cfg.
 *
 * Safety rules:
 *   - Nothing is written without a preview: the preview prints a confirmation code (ficha) that
 *     hashes the current mods.cfg and the proposed lines. Writing requires that code and refuses
 *     if mods.cfg or the proposal changed since the preview.
 *   - Kenshi must be closed (kenshi_x64.exe not running).
 *   - Before writing: backup mods.cfg.AAAAMMDD-HHMMSS.bak next to it; only the 10 newest are kept.
 *   - Atomic write (temporary file + rename). The original line ending (CRLF/LF) is preserved.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parsearModsCfg } from './entradas.js';

export const RESPALDOS_A_CONSERVAR = 10;
// mods.cfg.AAAAMMDD-HHMMSS[-n][.aplicar|.restaurar].bak — older backups have no reason in the name.
const RE_RESPALDO = /^mods\.cfg\.(\d{8}-\d{6})(?:-(\d+))?(?:\.(aplicar|restaurar))?\.bak$/;

/** Date and reason of a backup from its file name: { fecha: 'AAAA-MM-DD HH:MM:SS', motivo: 'aplicar'|'restaurar'|null }, or null. */
export function infoRespaldo(nombre) {
  const m = RE_RESPALDO.exec(path.basename(String(nombre)));
  if (!m) return null;
  const t = m[1];
  return { fecha: `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)} ${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}`, motivo: m[3] || null };
}

/** "AAAAMMDD-HHMMSS" in local time. */
export function marcaTiempo(fecha = new Date()) {
  const d = (n) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}${d(fecha.getMonth() + 1)}${d(fecha.getDate())}-${d(fecha.getHours())}${d(fecha.getMinutes())}${d(fecha.getSeconds())}`;
}

/**
 * Final lines of mods.cfg (pure). Lines of mods.cfg that are not installed are kept (Kenshi ignores
 * them and removing them is not this tool's decision), placed before the mods fixed at the end.
 * @param {string[]} cfg  current mods.cfg lines
 * @param {string[]} orden  proposed order (installed mods only)
 * @param {Set<string>} fijosAlFinal  lowercase names of mods fixed last (e.g. the KCF patch)
 */
export function planEscritura(cfg, orden, fijosAlFinal = new Set()) {
  const instalados = new Set(orden.map((f) => f.toLowerCase()));
  const conservados = cfg.filter((f) => !instalados.has(f.toLowerCase()));
  let corte = orden.length;
  while (corte > 0 && fijosAlFinal.has(orden[corte - 1].toLowerCase())) corte--;
  return { lineas: [...orden.slice(0, corte), ...conservados, ...orden.slice(corte)], conservados };
}

/**
 * Differences between the current and the new mods.cfg (pure).
 * @param {object[]} detalle  sorter detail rows (archivo, motivos, seccion...) to explain each move
 * @param {{ cambiados?: string[] }} [op]  mods changed since the last analysis (fingerprint)
 */
export function diffOrden(cfg, lineas, detalle = [], op = {}) {
  const antes = new Map(cfg.map((f, i) => [f.toLowerCase(), i + 1]));
  const porArchivo = new Map(detalle.map((d) => [d.archivo.toLowerCase(), d]));
  const cambiados = new Set((op.cambiados || []).map((f) => f.toLowerCase()));
  const filas = lineas.map((f, i) => {
    const k = f.toLowerCase();
    const d = porArchivo.get(k);
    return {
      archivo: f,
      antes: antes.get(k) ?? null,
      despues: i + 1,
      seccion: d?.seccion ?? null,
      motivos: d ? d.motivos : ['no instalado: se conserva la línea'],
      cambiadoDesdeUltimoAnalisis: cambiados.has(k),
    };
  });
  // "Moved" = its relative order changed, not just shifted by an insertion above it.
  const comunes = filas.filter((x) => x.antes !== null);
  const enOrdenViejo = [...comunes].sort((a, b) => a.antes - b.antes).map((x) => x.archivo);
  const quietos = new Set(comunes.filter((x) => x.antes === x.despues).map((x) => x.archivo));
  const fijos = lcsConjunto(enOrdenViejo, comunes.map((x) => x.archivo), quietos);
  return {
    filas,
    movidos: comunes.filter((x) => !fijos.has(x.archivo)),
    activados: filas.filter((x) => x.antes === null),
    quitados: cfg.filter((f) => !lineas.some((l) => l.toLowerCase() === f.toLowerCase())),
    sinCambios: cfg.length === lineas.length && cfg.every((f, i) => f === lineas[i]),
  };
}

/**
 * Elements of the longest common subsequence of two permutations: they "stay", the rest moved.
 * Among equally long ones, prefer keeping the mods whose position did not change (`quietos`), so a
 * swap reports the mod that really jumped. O(n²): fine for a few thousand lines.
 */
function lcsConjunto(a, b, quietos = new Set()) {
  const pos = new Map(b.map((x, i) => [x, i]));
  const seq = a.map((x) => pos.get(x));
  const peso = a.map((x) => (quietos.has(x) ? 1 : 0));
  const largo = new Array(seq.length).fill(1);
  const extra = [...peso];
  const previo = new Array(seq.length).fill(-1);
  const mejor = (l1, e1, l2, e2) => l1 > l2 || (l1 === l2 && e1 > e2);
  for (let i = 0; i < seq.length; i++) {
    for (let j = 0; j < i; j++) {
      if (seq[j] < seq[i] && mejor(largo[j] + 1, extra[j] + peso[i], largo[i], extra[i])) {
        largo[i] = largo[j] + 1;
        extra[i] = extra[j] + peso[i];
        previo[i] = j;
      }
    }
  }
  let fin = -1;
  for (let i = 0; i < seq.length; i++) if (fin < 0 || mejor(largo[i], extra[i], largo[fin], extra[fin])) fin = i;
  const out = new Set();
  for (let i = fin; i >= 0; i = previo[i]) out.add(a[i]);
  return out;
}

/** Confirmation code: hash of the current mods.cfg text and the new lines. */
export function fichaConfirmacion(textoCfgActual, lineas) {
  return crypto.createHash('sha256').update(String(textoCfgActual)).update('\0').update(lineas.join('\n')).digest('hex').slice(0, 10);
}

/** mods.cfg text keeping the original line ending (CRLF by default, as Kenshi writes it). */
export function textoModsCfg(lineas, original = '') {
  const eol = original && !original.includes('\r\n') && original.includes('\n') ? '\n' : '\r\n';
  return lineas.length ? lineas.join(eol) + eol : '';
}

/**
 * Is Kenshi running? Uses tasklist on Windows, ps elsewhere. `ejecutar` can be injected (tests).
 * If the check itself fails, it answers true (fail safe: do not write).
 */
export function kenshiAbierto({ plataforma = process.platform, ejecutar = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true }) } = {}) {
  try {
    const salida = plataforma === 'win32'
      ? ejecutar('tasklist', ['/FI', 'IMAGENAME eq kenshi_x64.exe', '/NH', '/FO', 'CSV'])
      : ejecutar('ps', ['-A', '-o', 'comm=']);
    return /kenshi_x64(\.exe)?/i.test(salida);
  } catch {
    return true;
  }
}

/** Backups next to mods.cfg, newest first. */
export function listarRespaldos(rutaCfg) {
  const dir = path.dirname(rutaCfg);
  let nombres = [];
  try {
    nombres = fs.readdirSync(dir).filter((f) => RE_RESPALDO.test(f));
  } catch {
    return [];
  }
  const clave = (f) => {
    const [, t, n] = RE_RESPALDO.exec(f);
    return `${t}-${String(n || 0).padStart(4, '0')}`;
  };
  return nombres.sort((a, b) => (clave(a) < clave(b) ? 1 : -1)).map((f) => path.join(dir, f));
}

/**
 * Copies mods.cfg to mods.cfg.AAAAMMDD-HHMMSS[.motivo].bak and keeps only the newest `conservar`.
 * motivo: 'aplicar' (before applying an order) | 'restaurar' (before restoring a backup) | null.
 */
export function respaldarModsCfg(rutaCfg, { fecha = new Date(), conservar = RESPALDOS_A_CONSERVAR, motivo = null } = {}) {
  if (!fs.existsSync(rutaCfg)) return { respaldo: null, borrados: [] };
  if (motivo !== null && motivo !== 'aplicar' && motivo !== 'restaurar') throw new Error(`motivo de respaldo no válido: ${motivo}`);
  const base = path.join(path.dirname(rutaCfg), `mods.cfg.${marcaTiempo(fecha)}`);
  const fin = motivo ? `.${motivo}.bak` : '.bak';
  let destino = `${base}${fin}`;
  for (let n = 1; fs.existsSync(destino); n++) destino = `${base}-${n}${fin}`;
  fs.copyFileSync(rutaCfg, destino, fs.constants.COPYFILE_EXCL);
  const borrados = listarRespaldos(rutaCfg).slice(conservar);
  for (const f of borrados) fs.rmSync(f, { force: true });
  return { respaldo: destino, borrados };
}

function escribirAtomico(ruta, texto) {
  const tmp = `${ruta}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, texto, 'utf8');
  try {
    fs.renameSync(tmp, ruta);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Writes mods.cfg after checking the confirmation code and that Kenshi is closed.
 * @param {string} rutaCfg
 * @param {string[]} lineas  new lines (from planEscritura)
 * @param {{ ficha:string, fecha?:Date, abierto?:() => boolean }} op
 */
export function escribirModsCfg(rutaCfg, lineas, op) {
  const original = fs.existsSync(rutaCfg) ? fs.readFileSync(rutaCfg, 'utf8') : '';
  const esperada = fichaConfirmacion(original, lineas);
  if (!op || op.ficha !== esperada) {
    throw new Error('el código de confirmación no coincide: mods.cfg o la propuesta cambiaron desde la vista previa. Vuelve a ejecutar la vista previa.');
  }
  if ((op.abierto || kenshiAbierto)()) throw new Error('Kenshi está abierto (kenshi_x64.exe): ciérralo antes de escribir mods.cfg.');
  const { respaldo, borrados } = respaldarModsCfg(rutaCfg, { fecha: op.fecha, motivo: 'aplicar' });
  escribirAtomico(rutaCfg, textoModsCfg(lineas, original));
  return { respaldo, borrados, lineas: lineas.length };
}

/**
 * Restores a backup (the newest if none is given). The current mods.cfg is backed up first.
 */
export function restaurarRespaldo(rutaCfg, { respaldo = null, fecha, abierto } = {}) {
  const lista = listarRespaldos(rutaCfg);
  const origen = respaldo ? path.resolve(path.dirname(rutaCfg), respaldo) : lista[0];
  if (!origen || !fs.existsSync(origen) || !RE_RESPALDO.test(path.basename(origen))) throw new Error('no hay un respaldo válido para restaurar');
  if ((abierto || kenshiAbierto)()) throw new Error('Kenshi está abierto (kenshi_x64.exe): ciérralo antes de restaurar mods.cfg.');
  const texto = fs.readFileSync(origen, 'utf8');
  const previo = respaldarModsCfg(rutaCfg, { fecha, motivo: 'restaurar' });
  escribirAtomico(rutaCfg, texto);
  return { restaurado: origen, respaldoPrevio: previo.respaldo, lineas: parsearModsCfg(texto).length };
}
