const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const loginItem = require('../login-item');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-autostart-'));

describe('abrir al iniciar sesión', () => {
  it('en Linux escribe y borra la entrada de autoarranque del AppImage, que arranca escondido en la bandeja', () => {
    const entryPath = path.join(tempDir(), 'autostart', 'mock-server.desktop');
    const opciones = { platform: 'linux', appImage: '/home/ana/Apps/Mock Server.AppImage', entryPath };
    assert.equal(loginItem.apply(null, true, opciones), true);
    const contenido = fs.readFileSync(entryPath, 'utf8');
    assert.match(contenido, /^Exec="\/home\/ana\/Apps\/Mock Server.AppImage" --hidden$/m);
    loginItem.apply(null, false, opciones);
    assert.equal(fs.existsSync(entryPath), false);
  });

  it('en Linux sin AppImage no se ofrece, porque no hay un ejecutable estable que arrancar', () => {
    assert.equal(loginItem.supported({ platform: 'linux', appImage: undefined }), false);
    assert.equal(loginItem.supported({ platform: 'linux', appImage: '/x.AppImage' }), true);
    assert.equal(loginItem.supported({ platform: 'darwin' }), true);
  });

  it('en macOS y Windows se lo pide al sistema con el arranque escondido', () => {
    const llamadas = [];
    const app = { setLoginItemSettings: (o) => llamadas.push(o) };
    loginItem.apply(app, true, { platform: 'win32' });
    assert.deepEqual(llamadas, [{ openAtLogin: true, openAsHidden: true, args: ['--hidden'] }]);
  });

  it('reconoce el arranque escondido por el argumento', () => {
    assert.equal(loginItem.startedHidden({ getLoginItemSettings: () => ({}) }, ['electron', '.', '--hidden']), true);
  });
});
