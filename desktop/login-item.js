const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HIDDEN_FLAG = '--hidden';

function linuxEntryPath(home = os.homedir()) {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart', 'mock-server.desktop');
}

function linuxEntry(executable) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Mock Server',
    `Exec="${executable}" ${HIDDEN_FLAG}`,
    'X-GNOME-Autostart-enabled=true',
    'Terminal=false',
    '',
  ].join('\n');
}

function supported({ platform = process.platform, appImage = process.env.APPIMAGE } = {}) {
  if (platform === 'darwin' || platform === 'win32') return true;
  return platform === 'linux' && Boolean(appImage);
}

function apply(app, enabled, { platform = process.platform, appImage = process.env.APPIMAGE, entryPath = linuxEntryPath() } = {}) {
  if (platform === 'linux') {
    if (!appImage) return false;
    if (enabled) {
      fs.mkdirSync(path.dirname(entryPath), { recursive: true });
      fs.writeFileSync(entryPath, linuxEntry(appImage));
    } else {
      fs.rmSync(entryPath, { force: true });
    }
    return true;
  }
  app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true, args: [HIDDEN_FLAG] });
  return true;
}

function startedHidden(app, argv = process.argv) {
  if (argv.includes(HIDDEN_FLAG)) return true;
  try {
    return process.platform === 'darwin' && Boolean(app.getLoginItemSettings().wasOpenedAsHidden);
  } catch {
    return false;
  }
}

module.exports = { HIDDEN_FLAG, apply, linuxEntry, linuxEntryPath, startedHidden, supported };
