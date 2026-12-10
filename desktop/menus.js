const { Menu } = require('electron');

function applicationMenu({ openInBrowser, importData, showDataFolder, showLog }) {
  return Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'Archivo',
      submenu: [
        { label: 'Abrir en el navegador', accelerator: 'CmdOrCtrl+Shift+B', click: openInBrowser },
        { label: 'Importar datos de otra instalación…', click: importData },
        { label: 'Mostrar la carpeta de datos', click: showDataFolder },
        { label: 'Mostrar el registro del servidor', click: showLog },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]);
}

function trayMenu({
  url,
  port,
  exposed,
  requireKey,
  networkLink,
  httpsLink,
  mocksDir,
  openAtLogin,
  canOpenAtLogin,
  showWindow,
  openInBrowser,
  copyNetworkLink,
  copyHttpsLink,
  toggleNetwork,
  toggleKey,
  copyKey,
  renewKey,
  changePort,
  chooseMocksDir,
  forgetMocksDir,
  toggleOpenAtLogin,
  update,
  quit,
}) {
  return Menu.buildFromTemplate([
    { label: 'Abrir Mock Server', click: showWindow },
    { label: 'Abrir en el navegador', click: openInBrowser },
    { label: url, enabled: false },
    { label: `Puerto ${port}: cambiar…`, click: changePort },
    ...(httpsLink ? [{ label: `Copiar enlace HTTPS (${httpsLink})`, click: copyHttpsLink }] : []),
    { type: 'separator' },
    { label: 'Permitir acceso desde la red', type: 'checkbox', checked: exposed, click: toggleNetwork },
    { label: 'Pedir clave de acceso a otros equipos', type: 'checkbox', checked: requireKey, click: toggleKey },
    {
      label: networkLink ? `Copiar enlace para otros equipos (${networkLink})` : 'Copiar enlace para otros equipos',
      enabled: exposed && Boolean(networkLink),
      click: copyNetworkLink,
    },
    { label: 'Copiar la clave de acceso', enabled: requireKey, click: copyKey },
    { label: 'Generar una clave nueva…', enabled: requireKey, click: renewKey },
    { type: 'separator' },
    { label: mocksDir ? `Carpeta de mocks: ${mocksDir}` : 'Usar una carpeta de mocks…', click: chooseMocksDir },
    ...(mocksDir ? [{ label: 'Dejar de usar la carpeta de mocks', click: forgetMocksDir }] : []),
    { label: 'Abrir al iniciar sesión', type: 'checkbox', checked: openAtLogin, enabled: canOpenAtLogin, click: toggleOpenAtLogin },
    { type: 'separator' },
    ...updateItems(update),
    { type: 'separator' },
    { label: 'Salir', click: quit },
  ]);
}

function updateItems(update) {
  if (!update) return [];
  const { state, supported, version, check, download, cancel, install, openPage, toggleAuto, auto } = update;
  const percent = state.total ? Math.floor((state.received / state.total) * 100) : 0;
  const items = [];
  if (state.phase === 'available') {
    items.push(supported
      ? { label: `Actualizar a la versión ${state.available.version}`, click: download }
      : { label: `Hay una versión nueva (${state.available.version}): abrir en GitHub`, click: openPage });
  } else if (state.phase === 'downloading') {
    items.push({ label: `Descargando la versión ${state.available.version}… ${percent}%`, enabled: false });
    items.push({ label: 'Cancelar la descarga', click: cancel });
  } else if (state.phase === 'verifying') {
    items.push({ label: `Comprobando la versión ${state.available.version}…`, enabled: false });
  } else if (state.phase === 'ready') {
    items.push({ label: `Instalar la versión ${state.available.version} y reiniciar`, click: install });
  } else if (state.phase === 'checking') {
    items.push({ label: 'Buscando actualizaciones…', enabled: false });
  } else {
    items.push({ label: `Buscar actualizaciones (tienes la ${version})`, click: check });
  }
  items.push({ label: 'Buscar actualizaciones automáticamente', type: 'checkbox', checked: auto, click: toggleAuto });
  return items;
}

module.exports = { applicationMenu, trayMenu, updateItems };
