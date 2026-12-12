# kenshi-sorter

Motor de análisis y ordenamiento de mods de Kenshi usado por
[BEEP](https://github.com/Rimuro3118/Beep-Enhances-Every-Playthrough) (Beep Enhances Every Playthrough):
analiza archivos `.mod` de Kenshi, detecta conflictos y propone el orden de `mods.cfg`. Es una herramienta
externa que se ejecuta antes de jugar y **no consume recursos durante la partida**.
Node.js ≥ 20, ES Modules, sin dependencias. Licencia MIT (ver `LICENSE`).

Instalar como dependencia: `npm install github:Rimuro3118/kenshi-sorter#v1.0.1`.

## Estado: fases 1 a 5 (lectura, ordenador, clasificador, vista previa y escritura, conflictos)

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
| `src/analisis.js` | Análisis completo de una instalación (lectura → clasificación → orden → plan de `mods.cfg` → diferencias → código de confirmación). Solo lectura; lo usan el CLI y BEEP. |
| `src/aplicar.js` | Vista previa y escritura de `mods.cfg`: código de confirmación, Kenshi cerrado (`tasklist`), respaldo `mods.cfg.AAAAMMDD-HHMMSS.bak` (se guardan 10), escritura atómica conservando CRLF, restauración. |
| `src/conflictos.js` | Conflictos por campo: mismo campo del mismo objeto con valores distintos, quién gana y semáforo rojo/ámbar/verde por tipo. Separa los intencionales (parches o traducciones de su requisito) y los probablemente intencionales (el que gana trae editados objetos del que pierde). El índice de valores vanilla se cachea en `vanilla.json` según la huella de `base.json`. Los supuestos de fusión están en `SUPUESTOS_FUSION`. |
| `src/overrides.js` | `overrides.json` del usuario; "fijar" guarda el vecino de arriba en el momento de fijar. |
| `src/cli.js` | Línea de comandos (solo lectura). |

## Comandos

```sh
npm test                                  # pruebas (las de tu instalación real se omiten si Kenshi no está)
npm start -- base  [--juego <ruta>]       # genera/actualiza base.json
npm start -- leer  [--juego <ruta>] [--workshop <ruta>] [--salida <json>] [mod.mod ...]
npm start -- ordenar [--todos] [--sin-guias] [--overrides <json>]   # clasifica y ordena; informe JSON
npm run preview [-- --todos]               # vista previa obligatoria: qué se mueve y por qué + código de confirmación
npm start -- aplicar --confirmar <código>  # escribe mods.cfg (con respaldo; Kenshi debe estar cerrado)
npm start -- confirmar "<mod>" [--seccion <código>]   # confirma la sección sugerida de un mod de confianza baja
npm start -- despues "<mod>" "<otro>"   # override: el primero carga después del segundo
npm start -- conflictos [--nivel rojo|ambar|verde]   # conflictos por campo del orden propuesto
npm start -- respaldos                     # lista los respaldos de mods.cfg
npm start -- restaurar [<archivo.bak>] [--si]   # restaura un respaldo (el más nuevo por defecto)
```

Caché por defecto: `%LOCALAPPDATA%\kenshi-sorter\cache` (opción `--cache`).
Variables opcionales: `KENSHI_PATH`, `KENSHI_WORKSHOP`.

## Reglas de seguridad al escribir

- Nada se escribe sin vista previa: `aplicar` exige el código que imprime `preview`, y lo rechaza si `mods.cfg` o la propuesta cambiaron desde entonces.
- No escribe con `kenshi_x64.exe` abierto; si no puede comprobarlo, tampoco escribe.
- Las líneas de `mods.cfg` de mods no instalados se conservan. Con `--todos` (que activaría mods) no se puede aplicar.
- Un mod con confianza baja no se mueve: se informa la sección sugerida hasta que la confirmes con `confirmar`.

## Supuestos de fusión (NO verificados)

Cómo combina Kenshi dos mods que editan el mismo objeto aún no está comprobado. Hasta entonces el
informe de conflictos usa supuestos conservadores, todos en `SUPUESTOS_FUSION` (`src/conflictos.js`),
y marca cada conflicto como "no verificado" con la lista de supuestos de los que depende:

1. Gana el último mod en cargar.
2. Un campo editado por dos mods es conflicto aunque uno solo repita el valor vanilla.
3. Las listas (ingredientes, tiendas, escuadras...) se suman: cada entrada es un campo aparte.

Para verificarlos: `node scripts/generar-pruebas-fusion.js` genera en `salida/pruebas-fusion` dos mods
mínimos que editan el Pan; las instrucciones y el resultado esperado están en la cabecera del script.

## Tareas futuras

- Después de la prueba de fusión: generar un `.mod` de parche automático para los conflictos que el orden no pueda resolver (solo niveles verde, con los supuestos ya verificados).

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

BEEP lo declara como dependencia desde GitHub, fijada a una etiqueta
(`"kenshi-sorter": "github:Rimuro3118/kenshi-sorter#v1.0.1"`), y lo carga con `import()` dinámico
desde el proceso principal o el proceso de fondo:

```js
const { pathToFileURL } = require('node:url');
const sorter = await import('kenshi-sorter'); // o import(pathToFileURL(ruta).href)
```

Comprobado con Electron 45.7.0 (Node 24.23): `import()` y `require()` funcionan
(`scripts/comprobar-electron.cjs`). Se usa `import()` por ser la vía estándar y porque `require()`
de ESM falla si el módulo llega a usar `await` en el nivel superior.
