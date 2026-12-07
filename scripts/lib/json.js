import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Devuelve una copia con las llaves de todos los objetos ordenadas de forma recursiva.
 * Los arreglos conservan su orden; solo se ordenan los objetos que contienen.
 */
export function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}

/** Serializa con llaves ordenadas, 2 espacios y salto de línea final (salida determinista). */
export function toStableJson(data) {
  return JSON.stringify(sortKeys(data), null, 2) + '\n';
}

/** Escribe `datos` como JSON determinista en `ruta`, creando la carpeta si no existe. */
export async function writeJson(ruta, datos) {
  await mkdir(path.dirname(ruta), { recursive: true });
  await writeFile(ruta, toStableJson(datos), 'utf8');
  return ruta;
}
