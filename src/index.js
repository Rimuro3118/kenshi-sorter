// Public API of the kenshi-sorter core (phase 1: reading, fingerprints, cache, base content).
export {
  FORMATO_PARSER,
  MAX_TEXTO,
  TIPOS,
  ErrorFormato,
  leerModBuffer,
  leerArchivoMod,
  clasificarOrigenes,
  origenDe,
  listaCabecera,
  leerExtraCabeceraV17,
  leerFlags,
  leerDatosReferencia,
  decodificarTexto,
  CODIFICACIONES,
  TextoNoUtf8,
} from './parser.js';
export { sha256, huellaArchivo, compararHuellas } from './huella.js';
export { CacheMods, dirCachePorDefecto } from './cache.js';
export { obtenerBase, conjuntoBase, listarArchivosBase, BASE_MINIMA, FORMATO_BASE } from './base.js';
export { ordenarClaves, aJsonEstable, escribirJsonAtomico, leerJson } from './json.js';
export { rutasPorDefecto, listarMods } from './rutas.js';
export { leerMods } from './lectura.js';
export { ordenar, tipoHermano, compararSecciones, REGEX_FIX } from './ordenador.js';
export { parsearModsCfg, leerModsCfg, construirEntradas } from './entradas.js';
export { compilarCondicion, evaluar, patronArchivo, regexPalabra } from './condiciones.js';
export { cargarReglas, compilarReglas, clasificar, clasificarTodos, buscarConocido, nivelConfianza, macroDe, RUTA_SECCIONES, RUTA_CONOCIMIENTO, explicar, nombreSeccion, rasgos, mejorEjemplo, frase } from './clasificador.js';
export { parsearInfo, leerInfo, listarArchivosMod, construirSenales } from './senales.js';
export { claveOverride, leerOverrides, guardarOverrides, limpiarOverrides, ponerOverride, fijarMod, overridePara } from './overrides.js';
export {
  marcaTiempo, planEscritura, diffOrden, fichaConfirmacion, textoModsCfg, kenshiAbierto,
  listarRespaldos, respaldarModsCfg, infoRespaldo, escribirModsCfg, restaurarRespaldo, RESPALDOS_A_CONSERVAR,
} from './aplicar.js';
export { analizarInstalacion, revisarWorkshop } from './analisis.js';
export { leerColeccionesUsuario, rutaColeccionesUsuario, desdeColecciones, desdeInventario } from './colecciones.js';
export { analizarConflictos, indiceVanilla, nivelDe, camposTocados, SUPUESTOS_FUSION } from './conflictos.js';
export { ponerDespues } from './overrides.js';
export { desdeTablas } from './conflictos.js';
export { construirConocimiento, coleccionOrdenada } from './conocimiento.js';
export { detallesWorkshop, rutaCacheWorkshop, pideImportar, pedirSteam, LimiteSteam } from './workshop.js';
