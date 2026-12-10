const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, it, before, after } = require('node:test');
const release = require('../update/release');
const { downloadAsset } = require('../update/download');
const platforms = require('../update/platforms');
const { createUpdater } = require('../update/service');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-update-'));
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

function publicada(version, extra = {}) {
  const nombre = `Mock-Server-${version}-mac-arm64.dmg`;
  return {
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/mateof/mock-server/releases/tag/v${version}`,
    assets: [{
      name: nombre,
      size: 10,
      digest: `sha256:${'a'.repeat(64)}`,
      browser_download_url: `https://github.com/mateof/mock-server/releases/download/v${version}/${nombre}`,
    }],
    ...extra,
  };
}

describe('qué versión y qué fichero', () => {
  it('compara versiones como números, no como texto', () => {
    assert.ok(release.compareVersions('0.10.0', '0.9.9') > 0);
    assert.equal(release.compareVersions('v1.2.3', '1.2.3'), 0);
    assert.equal(release.compareVersions('basura', '1.0.0'), 0);
  });

  it('elige el instalador con el nombre que publica el workflow para cada sistema', () => {
    assert.equal(release.assetName('1.2.3', 'darwin', 'arm64'), 'Mock-Server-1.2.3-mac-arm64.dmg');
    assert.equal(release.assetName('1.2.3', 'darwin', 'x64'), 'Mock-Server-1.2.3-mac-x64.dmg');
    assert.equal(release.assetName('1.2.3', 'win32', 'x64'), 'Mock-Server-1.2.3-win-x64.exe');
    assert.equal(release.assetName('1.2.3', 'linux', 'x64'), 'Mock-Server-1.2.3-linux-x86_64.AppImage');
    assert.equal(release.assetName('1.2.3', 'linux', 'arm64'), 'Mock-Server-1.2.3-linux-arm64.AppImage');
  });

  it('no acepta una release en borrador, una dirección de descarga inesperada ni un tamaño raro', () => {
    assert.throws(() => release.selectAsset(publicada('1.0.0', { draft: true }), { platform: 'darwin', arch: 'arm64' }), /not published/);
    const desviada = publicada('1.0.0');
    desviada.assets[0].browser_download_url = 'https://evil.example/x.dmg';
    assert.throws(() => release.selectAsset(desviada, { platform: 'darwin', arch: 'arm64' }), /Unexpected download address/);
    const enorme = publicada('1.0.0');
    enorme.assets[0].size = 5 * 1024 * 1024 * 1024;
    assert.throws(() => release.selectAsset(enorme, { platform: 'darwin', arch: 'arm64' }), /Unexpected file size/);
  });

  it('sin el SHA-256 de GitHub usa el de SHA256SUMS, y sin ninguno se niega', () => {
    const sinDigest = publicada('1.0.0');
    delete sinDigest.assets[0].digest;
    assert.throws(() => release.selectAsset(sinDigest, { platform: 'darwin', arch: 'arm64' }), /does not publish the SHA-256/);
    const sums = release.parseSums(`${'b'.repeat(64)}  Mock-Server-1.0.0-mac-arm64.dmg\n${'c'.repeat(64)} *otro.exe\n`);
    assert.equal(release.selectAsset(sinDigest, { platform: 'darwin', arch: 'arm64', sums }).sha256, 'b'.repeat(64));
  });
});

describe('la descarga', () => {
  let server;
  let base;
  const contenido = Buffer.from('instalador de prueba');
  before(async () => {
    server = http.createServer((req, res) => res.end(req.url === '/corto' ? contenido.subarray(0, 5) : contenido));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  it('comprueba el SHA-256 y avanza el progreso', async () => {
    const destino = path.join(tempDir(), 'ok.bin');
    const progreso = [];
    await downloadAsset(fetch, { url: `${base}/ok`, size: contenido.length, sha256: sha(contenido) }, destino, new AbortController().signal, (n) => progreso.push(n));
    assert.deepEqual(fs.readFileSync(destino), contenido);
    assert.equal(progreso.at(-1), contenido.length);
  });

  it('borra lo descargado si el SHA-256 no coincide, para que no se instale nada a medias', async () => {
    const destino = path.join(tempDir(), 'malo.bin');
    await assert.rejects(downloadAsset(fetch, { url: `${base}/ok`, size: contenido.length, sha256: 'f'.repeat(64) }, destino, new AbortController().signal), /SHA-256/);
    assert.equal(fs.existsSync(destino), false);
  });

  it('detecta una descarga incompleta', async () => {
    const destino = path.join(tempDir(), 'corto.bin');
    await assert.rejects(downloadAsset(fetch, { url: `${base}/corto`, size: contenido.length, sha256: sha(contenido) }, destino, new AbortController().signal), /incomplete/);
  });
});

describe('cuándo se puede actualizar sola', () => {
  it('desde el código fuente no, y en Linux solo si es el AppImage', () => {
    assert.equal(platforms.blocker({ platform: 'darwin', packaged: false, execPath: '/x' }), 'development');
    assert.equal(platforms.blocker({ platform: 'linux', packaged: true, execPath: '/x', appImage: undefined }), 'not-appimage');
    const dir = tempDir();
    const appImage = path.join(dir, 'Mock Server.AppImage');
    fs.writeFileSync(appImage, 'x');
    assert.equal(platforms.blocker({ platform: 'linux', packaged: true, execPath: '/x', appImage }), null);
  });

  it('en macOS no desde la imagen montada ni desde la cuarentena de Descargas', () => {
    assert.equal(platforms.blocker({ platform: 'darwin', packaged: true, execPath: '/private/var/folders/x/AppTranslocation/y/d/Mock Server.app/Contents/MacOS/Mock Server' }), 'translocated');
    assert.equal(platforms.bundlePathOf('/Applications/Mock Server.app/Contents/MacOS/Mock Server'), '/Applications/Mock Server.app');
  });

  it('en Windows solo si está instalada, porque el instalador silencioso va sobre esa instalación', () => {
    assert.equal(platforms.blocker({ platform: 'win32', packaged: true, execPath: path.join(tempDir(), 'Mock Server.exe') }), 'not-installed');
  });

  it('el instalador de Windows se lanza en silencio y vuelve a abrir la app', () => {
    const { command, args, env } = platforms.windowsCommand({ pid: 42, installer: 'C:\\t\\setup.exe', stageDir: 'C:\\t', app: 'C:\\App\\Mock Server.exe', failureFile: 'C:\\f' }, 'C:\\Windows');
    assert.equal(command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    const script = Buffer.from(args.at(-1), 'base64').toString('utf16le');
    assert.match(script, /-ArgumentList '\/S'/);
    assert.match(script, /Start-Process -FilePath \$env:MS_APP/);
    assert.deepEqual(env, { MS_PID: '42', MS_INSTALLER: 'C:\\t\\setup.exe', MS_DIR: 'C:\\t', MS_APP: 'C:\\App\\Mock Server.exe', MS_FAILURE: 'C:\\f' });
  });
});

describe('la sustitución al cerrar', { skip: process.platform === 'win32' }, () => {
  function escenario() {
    const dir = tempDir();
    const target = path.join(dir, 'Mock Server.app');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'version'), 'vieja');
    const stage = fs.mkdtempSync(path.join(dir, '.mock-server-update-'));
    const staged = path.join(stage, 'Mock Server.app');
    fs.mkdirSync(staged);
    fs.writeFileSync(path.join(staged, 'version'), 'nueva');
    const opened = path.join(dir, 'abierta');
    const opener = path.join(dir, 'abrir.sh');
    fs.writeFileSync(opener, `#!/bin/sh\necho "$1" > "${opened}"\n`, { mode: 0o755 });
    return { dir, target, stage, staged, failureFile: path.join(dir, 'fallo'), opened, opener };
  }

  it('cambia la app por la nueva, borra lo temporal y la vuelve a abrir', () => {
    const e = escenario();
    const r = spawnSync('/bin/sh', platforms.swapArguments({ pid: 999999, target: e.target, staged: e.staged, failureFile: e.failureFile, opener: e.opener }));
    assert.equal(r.status, 0);
    assert.equal(fs.readFileSync(path.join(e.target, 'version'), 'utf8'), 'nueva');
    assert.equal(fs.existsSync(e.stage), false);
    assert.equal(fs.readFileSync(e.opened, 'utf8').trim(), e.target);
    assert.equal(fs.existsSync(e.failureFile), false);
  });

  it('si no puede poner la nueva, deja la que había, apunta el fallo y la abre igualmente', () => {
    const e = escenario();
    fs.rmSync(e.staged, { recursive: true });
    const r = spawnSync('/bin/sh', platforms.swapArguments({ pid: 999999, target: e.target, staged: e.staged, failureFile: e.failureFile, opener: e.opener }));
    assert.equal(r.status, 4);
    assert.equal(fs.readFileSync(path.join(e.target, 'version'), 'utf8'), 'vieja');
    assert.equal(fs.readFileSync(e.failureFile, 'utf8').trim(), '4');
    assert.equal(fs.readFileSync(e.opened, 'utf8').trim(), e.target);
  });
});

describe('el actualizador', () => {
  const app = (version) => ({ getVersion: () => version, getPath: () => tempDir(), isPackaged: false });
  const fetcherCon = (cuerpo) => async () => ({ ok: true, json: async () => cuerpo });

  it('ve una versión nueva y la anuncia', async () => {
    const estados = [];
    const updater = createUpdater({ app: app('0.50.0'), fetcher: fetcherCon(publicada('0.53.0')), onChange: (s) => estados.push(s.phase) });
    const estado = await updater.check();
    assert.equal(estado.phase, 'available');
    assert.equal(estado.available.version, '0.53.0');
    assert.deepEqual(estados, ['checking', 'available']);
  });

  it('con la misma versión o una anterior se queda tranquilo', async () => {
    const updater = createUpdater({ app: app('0.53.0'), fetcher: fetcherCon(publicada('0.53.0')) });
    assert.equal((await updater.check()).phase, 'idle');
  });

  it('si GitHub no contesta lo cuenta sin romper nada', async () => {
    const updater = createUpdater({ app: app('0.1.0'), fetcher: async () => ({ ok: false, status: 403 }) });
    const estado = await updater.check();
    assert.equal(estado.phase, 'idle');
    assert.match(estado.error, /HTTP 403/);
  });

  it('desde el código fuente no descarga, y dice por qué', async () => {
    const updater = createUpdater({ app: app('0.1.0'), fetcher: fetcherCon(publicada('0.53.0')) });
    await updater.check();
    await assert.rejects(updater.download(), /cannot update itself \(development\)/);
  });
});
