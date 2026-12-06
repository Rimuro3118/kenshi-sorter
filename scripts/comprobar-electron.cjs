// Checks how an Electron main process (CommonJS, like BEEP's main.js) can load this ESM package.
// Run with BEEP's Electron:  <BEEP>/node_modules/electron/dist/electron.exe scripts/comprobar-electron.cjs
// Prints one JSON line and quits. Reads nothing from the user's install.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const entrada = path.join(__dirname, '..', 'src', 'index.js');
const resultado = { electron: process.versions.electron, node: process.versions.node };

try {
  const api = require(entrada); // require(esm): works only if this Node/Electron supports it
  resultado.requireEsm = typeof api.leerModBuffer === 'function' ? 'ok' : 'sin exportaciones';
} catch (err) {
  resultado.requireEsm = `falla: ${err.code || err.message}`;
}

import(pathToFileURL(entrada).href)
  .then((api) => {
    resultado.importDinamico = typeof api.leerModBuffer === 'function' ? 'ok' : 'sin exportaciones';
  })
  .catch((err) => {
    resultado.importDinamico = `falla: ${err.code || err.message}`;
  })
  .finally(() => {
    console.log(JSON.stringify(resultado));
    try {
      require('electron').app.quit();
    } catch {
      process.exit(0);
    }
  });
