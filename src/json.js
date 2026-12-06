/**
 * Deterministic JSON helpers: sorted keys, 2-space indent (or compact), trailing newline,
 * atomic writes (temporary file in the same folder + rename).
 */
import fs from 'node:fs';
import path from 'node:path';

/** Deep copy with object keys sorted (arrays keep their order). */
export function ordenarClaves(valor) {
  if (Array.isArray(valor)) return valor.map(ordenarClaves);
  if (valor && typeof valor === 'object') {
    const out = {};
    for (const k of Object.keys(valor).sort()) out[k] = ordenarClaves(valor[k]);
    return out;
  }
  return valor;
}

export function aJsonEstable(valor, { compacto = false } = {}) {
  return JSON.stringify(ordenarClaves(valor), null, compacto ? 0 : 2) + '\n';
}

export function escribirJsonAtomico(ruta, valor, opciones) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const tmp = `${ruta}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, aJsonEstable(valor, opciones));
  fs.renameSync(tmp, ruta);
}

/** Reads JSON; returns `porDefecto` when the file is missing or not valid JSON. */
export function leerJson(ruta, porDefecto) {
  try {
    return JSON.parse(fs.readFileSync(ruta, 'utf8'));
  } catch {
    return porDefecto;
  }
}
