const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, Menu, Tray, clipboard, dialog, nativeTheme, shell } = require('electron');
const { applicationMenu, trayMenu } = require('./menus');
const { NETWORK_HOST, choosePort, networkLink } = require('./network');
const { ensureAccessKey, networkSettings, newAccessKey, preferredPort, readPreferences, writePreferences } = require('./preferences');
const { runImport, startServer } = require('./server');
const { stageDir } = require('./scripts/targets');
const { askNumber } = require('./prompt');
const loginItem = require('./login-item');

const TRAY_ICON = path.join(__dirname, 'assets', 'tray.png');
const DARK_BACKGROUND = '#12131c';
const LIGHT_BACKGROUND = '#f4f5fb';
const PLAIN_HTTP_WARNING =
  'La conexión va sin cifrar (http). Desde otros equipos el panel funciona, pero los botones de copiar no, porque el navegador solo los permite en conexiones seguras.';

let running = null;
let mainWindow = null;
let tray = null;
let quitting = false;
let busy = false;
let warnedAboutPort = false;
let portFromPreferences = false;
let httpsPort = null;

const userDir = () => app.getPath('userData');
const dataDir = () => process.env.MOCK_SERVER_DESKTOP_DATA_DIR || path.join(userDir(), 'data');
const databaseFile = () => path.join(dataDir(), 'database.db');
const backupDir = () => process.env.MOCK_SERVER_DESKTOP_BACKUP_DIR || path.join(os.homedir(), '.mock-server', 'desktop-backups');
const logFile = () => path.join(userDir(), 'server.log');
const serverDir = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, 'server')
    : path.join(__dirname, '.stage', stageDir(process.platform, process.arch), 'server');
const preferences = () => readPreferences(userDir());
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

async function launchServer() {
  let current = preferences();
  if (current.exposed && current.requireKey) current = ensureAccessKey(userDir());
  const { host, accessKey } = networkSettings(current);
  const wanted = preferredPort(current);
  const port = await choosePort(running && !portFromPreferences ? running.port : wanted, host);
  portFromPreferences = false;
  fs.mkdirSync(dataDir(), { recursive: true });
  running = await startServer({
    serverDir: serverDir(),
    dataDir: dataDir(),
    port,
    host,
    accessKey,
    mocksDir: current.mocksDir && fs.existsSync(current.mocksDir) ? current.mocksDir : null,
    logFile: logFile(),
  });
  running.child.on('exit', (code) => {
    if (quitting || busy) return;
    dialog.showErrorBox('El servidor de Mock Server se ha parado', `Código ${code}. Mira el registro en ${logFile()}`);
  });
  refreshTray();
  if (port !== wanted && !warnedAboutPort) {
    warnedAboutPort = true;
    dialog.showMessageBox({
      type: 'warning',
      message: `El puerto ${wanted} está ocupado`,
      detail:
        `Mock Server escucha en el ${port}. Puede que otro Mock Server (por ejemplo el contenedor de Docker) ya esté usando el ${wanted}. ` +
        `Los clientes que apunten a ${wanted} no llegarán a esta aplicación. Puedes elegir otro en la bandeja, «Puerto: cambiar».`,
    });
  }
}

async function restartServer(work = async () => {}) {
  busy = true;
  try {
    await running?.stop();
    await work();
    await launchServer();
  } finally {
    busy = false;
  }
  mainWindow?.loadURL(running.url);
  httpsPort = null;
  refreshHttps();
}

async function applyNetworkChange(changes) {
  writePreferences(userDir(), changes);
  try {
    await restartServer();
  } catch (error) {
    dialog.showErrorBox('No se ha podido reiniciar el servidor', error.message);
  }
}

function showWindow() {
  if (!mainWindow) createWindow();
  mainWindow.show();
  mainWindow.focus();
}

function openInBrowser() {
  shell.openExternal(running.url);
}

function samePanel(url) {
  try {
    return new URL(url).origin === new URL(running.url).origin;
  } catch {
    return false;
  }
}

function openOutside(url) {
  if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 560,
    title: 'Mock Server',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK_BACKGROUND : LIGHT_BACKGROUND,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (samePanel(url)) return { action: 'allow' };
    openOutside(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (samePanel(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.loadURL(running.url);
}

async function readHttpsPort() {
  if (!running) return null;
  try {
    const estado = await fetch(`http://127.0.0.1:${running.port}/api/v1/https`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json());
    return estado.listening ? estado.listening_port : null;
  } catch {
    return null;
  }
}

function httpsLinkFor(exposed) {
  if (!httpsPort) return null;
  const lan = exposed ? networkLink(httpsPort) : null;
  return lan ? lan.replace(/^http:/, 'https:') : `https://localhost:${httpsPort}`;
}

async function refreshHttps() {
  const port = await readHttpsPort();
  if (port === httpsPort) return;
  httpsPort = port;
  refreshTray();
}

function refreshTray() {
  if (!tray || !running) return;
  const current = preferences();
  const exposed = running.host === NETWORK_HOST;
  const link = networkLink(running.port);
  const httpsLink = httpsLinkFor(exposed);
  tray.setToolTip(exposed ? `Mock Server · ${link ?? running.url}` : `Mock Server · ${running.url}`);
  tray.setContextMenu(
    trayMenu({
      url: running.url,
      port: running.port,
      exposed,
      requireKey: current.requireKey,
      networkLink: exposed ? link : null,
      httpsLink,
      mocksDir: current.mocksDir,
      openAtLogin: Boolean(current.openAtLogin),
      canOpenAtLogin: loginItem.supported(),
      showWindow,
      openInBrowser,
      copyNetworkLink: () => clipboard.writeText(link),
      copyHttpsLink: () => clipboard.writeText(httpsLink),
      toggleNetwork,
      toggleKey,
      copyKey,
      renewKey,
      changePort,
      chooseMocksDir,
      forgetMocksDir,
      toggleOpenAtLogin,
      quit: () => app.quit(),
    }),
  );
}

async function changePort() {
  const nuevo = await askNumber({
    parent: mainWindow && mainWindow.isVisible() ? mainWindow : null,
    title: 'Puerto de Mock Server',
    label: 'Puerto en el que escucha Mock Server',
    value: running ? running.port : preferredPort(preferences()),
    min: 1,
    max: 65535,
    hint: 'Los clientes y el comando del MCP tienen que apuntar al nuevo puerto.',
  });
  if (!nuevo || (running && nuevo === running.port)) return;
  portFromPreferences = true;
  warnedAboutPort = false;
  await applyNetworkChange({ port: nuevo });
}

async function chooseMocksDir() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Carpeta de mocks',
    message: 'Mock Server mantiene sus rutas al día con los ficheros YAML y JSON de esta carpeta, y nunca escribe en ella',
    buttonLabel: 'Usar esta carpeta',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths[0]) return;
  await applyNetworkChange({ mocksDir: filePaths[0] });
}

async function forgetMocksDir() {
  const accepted = await confirm({
    message: '¿Dejar de usar la carpeta de mocks?',
    detail: 'Las rutas que vienen de sus ficheros se quedan como están, pero dejan de seguir los cambios de la carpeta.',
    accept: 'Dejar de usarla',
  });
  if (!accepted) {
    refreshTray();
    return;
  }
  await applyNetworkChange({ mocksDir: null });
}

function toggleOpenAtLogin() {
  const enable = !preferences().openAtLogin;
  try {
    loginItem.apply(app, enable);
    writePreferences(userDir(), { openAtLogin: enable });
  } catch (error) {
    dialog.showErrorBox('No se ha podido cambiar el inicio automático', error.message);
  }
  refreshTray();
}

async function confirm({ message, detail, accept }) {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message,
    detail,
    buttons: [accept, 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

const OPEN_ADMIN_WARNING =
  'Cualquiera en tu red podrá administrar Mock Server sin clave, y eso incluye ejecutar código en este equipo con los scripts y criterios de las rutas. Hazlo solo en una red de confianza.';

async function toggleNetwork() {
  const current = preferences();
  if (current.exposed) {
    await applyNetworkChange({ exposed: false });
    return;
  }
  const detail = current.requireKey
    ? 'Otros equipos podrán llamar a los mocks sin nada más. Para abrir el panel, la API o el MCP necesitarán la clave de acceso, que copias desde este menú.\n\n' +
      `${PLAIN_HTTP_WARNING} La clave viaja también en claro.`
    : `${OPEN_ADMIN_WARNING}\n\n${PLAIN_HTTP_WARNING}`;
  const accepted = await confirm({ message: '¿Permitir el acceso desde otros equipos de la red?', detail, accept: 'Permitir' });
  if (!accepted) {
    refreshTray();
    return;
  }
  await applyNetworkChange({ exposed: true });
}

async function toggleKey() {
  const current = preferences();
  if (current.requireKey) {
    if (current.exposed) {
      const accepted = await confirm({ message: '¿Dejar de pedir la clave a otros equipos?', detail: OPEN_ADMIN_WARNING, accept: 'Dejar de pedirla' });
      if (!accepted) {
        refreshTray();
        return;
      }
      await applyNetworkChange({ requireKey: false });
      return;
    }
    writePreferences(userDir(), { requireKey: false });
    refreshTray();
    return;
  }
  ensureAccessKey(userDir());
  if (current.exposed) {
    await applyNetworkChange({ requireKey: true });
    await offerKey();
    return;
  }
  writePreferences(userDir(), { requireKey: true });
  refreshTray();
}

function copyKey() {
  clipboard.writeText(ensureAccessKey(userDir()).accessKey);
}

async function offerKey() {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    message: 'Clave de acceso para otros equipos',
    detail: 'Desde otro equipo, el panel la pide al entrar. Los scripts y asistentes la mandan como Authorization: Bearer o X-API-Key.',
    buttons: ['Copiar la clave', 'Cerrar'],
  });
  if (response === 0) copyKey();
}

async function renewKey() {
  const accepted = await confirm({
    message: '¿Generar una clave de acceso nueva?',
    detail: 'La actual deja de valer: quien haya entrado desde otro equipo tendrá que escribir la nueva, y los scripts o asistentes que la usen dejarán de funcionar.',
    accept: 'Generar',
  });
  if (!accepted) return;
  const current = preferences();
  if (current.exposed && current.requireKey) await applyNetworkChange({ accessKey: newAccessKey() });
  else writePreferences(userDir(), { accessKey: newAccessKey() });
  await offerKey();
}

async function chooseDatabase() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Importar datos de Mock Server',
    message: 'Elige el database.db de tu instalación. En el repositorio está en code/data; en Docker, en el volumen montado en /app/data',
    buttonLabel: 'Importar',
    properties: ['openFile', 'showHiddenFiles'],
    filters: [{ name: 'Base de datos de Mock Server', extensions: ['db'] }],
  });
  return canceled ? null : filePaths[0];
}

async function importData() {
  const source = await chooseDatabase();
  if (!source) return;
  if (fs.existsSync(databaseFile())) {
    const accepted = await confirm({
      message: '¿Sustituir los datos de la aplicación por los de esa instalación?',
      detail: `Antes se apartan los actuales a ${backupDir()}. El fichero elegido no se modifica.`,
      accept: 'Sustituir',
    });
    if (!accepted) return;
  }
  await importFrom(source);
}

async function importFrom(source) {
  let result = null;
  const work = async () => {
    result = await runImport({ serverDir: serverDir(), source, dataDir: dataDir(), backupDir: backupDir() });
  };
  try {
    if (running) await restartServer(work);
    else await work();
  } catch (error) {
    dialog.showErrorBox('No se han podido importar los datos', error.message);
    if (running && running.child.pid === undefined) await launchServer().catch(() => {});
    return;
  }
  await dialog.showMessageBox({
    type: 'info',
    message: 'Datos importados',
    detail:
      `${plural(result.routes, 'ruta', 'rutas')} y ${plural(result.files, 'fichero subido', 'ficheros subidos')}. El original sigue intacto.` +
      (result.previous ? `\n\nLos datos que había quedan en ${result.previous}.` : ''),
  });
}

async function offerFirstImport() {
  if (fs.existsSync(databaseFile()) || process.env.MOCK_SERVER_DESKTOP_SKIP_IMPORT === '1') return;
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: '¿Tienes ya datos de Mock Server?',
    detail:
      'Elige su database.db y la aplicación se lleva una copia: rutas, tags, entornos, ficheros subidos, log y tokens MCP. ' +
      'El original no se toca. También está en Archivo, Importar datos de otra instalación.',
    buttons: ['Importar', 'Empezar de cero'],
    cancelId: 1,
  });
  if (response !== 0) return;
  const source = await chooseDatabase();
  if (source) await importFrom(source);
}

async function launch() {
  await offerFirstImport();
  await launchServer();
  Menu.setApplicationMenu(
    applicationMenu({
      openInBrowser,
      importData,
      showDataFolder: () => shell.openPath(dataDir()),
      showLog: () => shell.showItemInFolder(logFile()),
    }),
  );
  tray = new Tray(TRAY_ICON);
  refreshTray();
  refreshHttps();
  setInterval(refreshHttps, 15000).unref();
  if (!loginItem.startedHidden(app)) createWindow();
}

if (!app.isPackaged) app.setPath('userData', `${app.getPath('userData')} Dev`);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setName('Mock Server');
  app.on('second-instance', () => running && showWindow());
  app.on('activate', () => running && showWindow());
  app.on('window-all-closed', () => {});
  app.on('before-quit', async (event) => {
    if (quitting || !running) {
      quitting = true;
      return;
    }
    event.preventDefault();
    quitting = true;
    await running.stop();
    app.quit();
  });
  app.whenReady().then(launch).catch((error) => {
    dialog.showErrorBox('Mock Server no ha podido arrancar', error.message);
    app.exit(1);
  });
}
