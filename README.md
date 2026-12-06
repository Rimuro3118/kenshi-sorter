# kenshi-sorter

Núcleo de **BEEP Kenshi Mod Sorter**: analiza archivos `.mod` de Kenshi y propone el orden de
`mods.cfg`. Es una herramienta externa que se ejecuta antes de jugar y **no consume recursos durante la partida**.
Node.js ≥ 20, ES Modules, sin dependencias.

## Estado: fases 1 (lectura), 2 (ordenador) y 3 (clasificador)

| Módulo | Qué hace |
|---|---|
| `src/parser.js` | Lee `.mod`/`.base` v16 y v17: cabecera (dependencias, referencias), registros, campos, listas de referencias, instancias. `clasificarOrigenes` separa registros nuevos, ediciones a vanilla y ediciones a otros mods, y referencias externas. |
| `src/huella.js` | Huella de versión: SHA-256 + tamaño + fecha. `compararHuellas` detecta mods nuevos, cambiados y quitados. |
| `src/cache.js` | Caché en disco por hash + formato del parser; escritura atómica. |
| `src/base.js` | Genera `base.json` desde `<Kenshi>/data`: archivos base + orígenes internos (p. ej. `ark haircuts.mod`). |
| `src/rutas.js` | Localiza Kenshi y los mods (locales y de Workshop). Sin red. |
| `src/lectura.js` | Lectura en lote: un archivo dañado queda "ilegible" con aviso y el resto sigue. Codificación UTF-8 con respaldo Windows-1252 por archivo. |
| `src/ordenador.js` | Un solo Kahn con cola de prioridad: requisitos duros > overrides > aristas blandas; parches pegados al padre (addon antes que fix); ciclos rotos de forma determinista. |
| `src/entradas.js` | Lee `mods.cfg` y convierte los mods leídos en la entrada del ordenador. |
| `src/condiciones.js` | Condiciones de `secciones.json`: listas anidables `todos` / `alguno` / `ninguno` con átomos (`registro`, `nuevo`, `editado`, `proporcion`, `tag`, `titulo`, `texto`, `archivo`, `dependencias`, `registros`). Sin expresiones de texto. |
| `src/senales.js` | Señales de cada mod: registros por tipo, título y tags del `.info` (sin conexión), descripción y archivos de su carpeta. |
| `src/clasificador.js` | Sección de cada mod: override > anclaje (id de Workshop o nombre) > puntos (guías > registros > tags > archivos > palabras). Sin evidencia suficiente = "sin clasificar". |
| `src/overrides.js` | `overrides.json` del usuario; "fijar" guarda el vecino de arriba en el momento de fijar. |
| `src/cli.js` | Línea de comandos (solo lectura). |

## Comandos

```sh
npm test                                  # pruebas (las de tu instalación real se omiten si Kenshi no está)
npm start -- base  [--juego <ruta>]       # genera/actualiza base.json
npm start -- leer  [--juego <ruta>] [--workshop <ruta>] [--salida <json>] [mod.mod ...]
npm start -- ordenar [--todos] [--sin-guias] [--overrides <json>]   # clasifica y propone el orden con el motivo de cada posición (no escribe mods.cfg)
```

Caché por defecto: `%LOCALAPPDATA%\kenshi-sorter\cache` (opción `--cache`).
Variables opcionales: `KENSHI_PATH`, `KENSHI_WORKSHOP`.

## Datos

- `data/secciones.json`: las 12 macrosecciones KLOO con sus subsecciones, pesos, condiciones, anclajes, parches, separadores y fijos. Cambiar secciones no requiere tocar el código.
- `data/conocimiento.json`: votos de guías del Workshop (por id y por nombre de archivo) y posición relativa dentro de la sección.

## Partes del formato NO CONFIRMADAS

Aisladas en funciones propias de `src/parser.js`; se guardan en bruto y nada depende de su significado:

- `leerExtraCabeceraV17`: los 9–10 bytes al final de la cabecera v17 (un entero variable + ceros).
- `leerFlags`: los bits de estado de cada registro.
- `leerDatosReferencia`: los 3 enteros de cada referencia (el primero parece una cantidad).
- `decodificarTexto`: se asume UTF-8.
- `referenciasAEditados`: si Kenshi necesita el mod original para un objeto ajeno que otro mod trae editado.

Una lectura correcta termina exactamente al final del archivo (`bytesSobrantes === 0`); así se
comprobó con todos los mods instalados y los cuatro archivos del juego base.

## Uso desde BEEP (Electron, CommonJS)

BEEP lo declarará como dependencia local `"kenshi-sorter": "file:../kenshi-sorter"` y lo cargará con
`import()` dinámico desde el proceso principal o el proceso de fondo:

```js
const { pathToFileURL } = require('node:url');
const sorter = await import('kenshi-sorter'); // o import(pathToFileURL(ruta).href)
```

Comprobado con Electron 35.7.5 (Node 22.16): `import()` y `require()` funcionan
(`scripts/comprobar-electron.cjs`). Se usa `import()` por ser la vía estándar y porque `require()`
de ESM falla si el módulo llega a usar `await` en el nivel superior.
