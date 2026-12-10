const { execFile, execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

const BUNDLE_ID = 'es.mateof.mockserver';
const APP_NAME = 'Mock Server.app';
const PRODUCT_NAME = 'Mock Server';
const STAGE_PREFIX = '.mock-server-update-';

function writable(target) {
  try {
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function bundlePathOf(execPath) {
  const contents = path.dirname(path.dirname(execPath));
  const bundle = path.dirname(contents);
  return path.basename(contents) === 'Contents' && bundle.endsWith('.app') ? bundle : null;
}

function uninstallerOf(execPath) {
  return path.join(path.dirname(execPath), `Uninstall ${PRODUCT_NAME}.exe`);
}

function blocker({ platform, packaged, execPath, appImage }) {
  if (!packaged) return 'development';
  if (platform === 'darwin') {
    const bundle = bundlePathOf(execPath);
    if (!bundle) return 'development';
    if (bundle.includes('/AppTranslocation/')) return 'translocated';
    if (bundle.startsWith('/Volumes/') && !writable(path.dirname(bundle))) return 'disk-image';
    if (!writable(path.dirname(bundle)) || !writable(bundle)) return 'not-writable';
    return null;
  }
  if (platform === 'win32') {
    if (!fs.existsSync(uninstallerOf(execPath))) return 'not-installed';
    return writable(path.dirname(execPath)) ? null : 'not-writable';
  }
  if (platform === 'linux') {
    if (!appImage || !fs.existsSync(appImage)) return 'not-appimage';
    return writable(path.dirname(appImage)) ? null : 'not-writable';
  }
  return 'platform';
}

function targetOf({ platform, execPath, appImage }) {
  if (platform === 'darwin') return bundlePathOf(execPath);
  if (platform === 'linux') return appImage;
  return execPath;
}

function stageDirNextTo(target) {
  return fs.mkdtempSync(path.join(path.dirname(target), STAGE_PREFIX));
}

function removeStaleStages(target) {
  const parent = path.dirname(target);
  for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
    if (entry.name.startsWith(STAGE_PREFIX)) fs.rmSync(path.join(parent, entry.name), { recursive: true, force: true });
  }
}

async function plistValue(bundle, key) {
  const { stdout } = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')]);
  return stdout.trim();
}

async function verifyMacBundle(bundle, { version, arch }) {
  if (!fs.lstatSync(bundle).isDirectory()) throw new Error('The downloaded image does not contain the app');
  if ((await plistValue(bundle, 'CFBundleIdentifier')) !== BUNDLE_ID) throw new Error('The downloaded app is not Mock Server');
  if ((await plistValue(bundle, 'CFBundleShortVersionString')) !== version) throw new Error('The downloaded app is not the announced version');
  const executable = path.join(bundle, 'Contents', 'MacOS', await plistValue(bundle, 'CFBundleExecutable'));
  const { stdout } = await run('/usr/bin/lipo', ['-archs', executable]);
  const machine = arch === 'x64' ? 'x86_64' : arch;
  if (!stdout.trim().split(/\s+/).includes(machine)) throw new Error('The downloaded app is for another processor');
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]).catch(() => {
    throw new Error('The signature of the downloaded app is not valid');
  });
}

async function stageMac(image, stageDir, expected) {
  const mountPoint = path.join(stageDir, 'mount');
  const staged = path.join(stageDir, APP_NAME);
  fs.mkdirSync(mountPoint);
  await run('/usr/bin/hdiutil', ['attach', image, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mountPoint]);
  try {
    const source = path.join(mountPoint, APP_NAME);
    if (!fs.existsSync(source)) throw new Error('The downloaded image does not contain the app');
    await run('/usr/bin/ditto', ['--noqtn', source, staged]);
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mountPoint, '-force']).catch(() => undefined);
  }
  fs.rmSync(mountPoint, { recursive: true, force: true });
  await verifyMacBundle(staged, expected);
  return staged;
}

function assertMagic(file, magic, what) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(magic.length);
    fs.readSync(fd, head, 0, magic.length, 0);
    if (!head.equals(magic)) throw new Error(`The download is not ${what}`);
  } finally {
    fs.closeSync(fd);
  }
}

function stageLinux(file) {
  assertMagic(file, Buffer.from([0x7f, 0x45, 0x4c, 0x46]), 'a Linux executable');
  fs.chmodSync(file, 0o755);
  return file;
}

function stageWindows(file) {
  assertMagic(file, Buffer.from('MZ'), 'a Windows installer');
  return file;
}

const SWAP_SCRIPT = [
  'pid="$1"; target="$2"; staged="$3"; stage="$4"; failure="$5"; tries="$6"; opener="$7"',
  'failed() { echo "$1" > "$failure"; }',
  'n=0',
  'while kill -0 "$pid" 2>/dev/null; do',
  '  n=$((n + 1))',
  '  if [ "$n" -gt "$tries" ]; then rm -rf "$stage"; exit 2; fi',
  '  sleep 0.2',
  'done',
  'previous="$stage/previous"',
  'if ! mv "$target" "$previous"; then failed 3; rm -rf "$stage"; $opener "$target"; exit 3; fi',
  'if ! mv "$staged" "$target"; then',
  '  failed 4',
  '  mv "$previous" "$target" && rm -rf "$stage"',
  '  $opener "$target"',
  '  exit 4',
  'fi',
  'rm -rf "$stage"',
  '$opener "$target"',
].join('\n');

function swapArguments({ pid, target, staged, failureFile, tries = 300, opener }) {
  return ['-c', SWAP_SCRIPT, 'mock-server-update', String(pid), target, staged, path.dirname(staged), failureFile, String(tries), opener];
}

function spawnSwap(input) {
  const opener = input.platform === 'darwin' ? '/usr/bin/open' : '/usr/bin/env';
  const child = spawn('/bin/sh', swapArguments({ ...input, opener }), {
    cwd: '/',
    detached: true,
    stdio: 'ignore',
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME || '', DISPLAY: process.env.DISPLAY || '', WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || '', XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || '' },
  });
  child.unref();
}

const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try {',
  '  $app = Get-Process -Id ([int]$env:MS_PID) -ErrorAction SilentlyContinue',
  '  if ($app) { $null = $app.WaitForExit(60000) }',
  "  $setup = Start-Process -FilePath $env:MS_INSTALLER -ArgumentList '/S' -PassThru",
  '  $null = $setup.Handle',
  '  $setup.WaitForExit()',
  '  if ($setup.ExitCode -ne 0) { Set-Content -LiteralPath $env:MS_FAILURE -Value $setup.ExitCode }',
  '} catch {',
  '  Set-Content -LiteralPath $env:MS_FAILURE -Value $_.Exception.Message',
  '}',
  'Remove-Item -LiteralPath $env:MS_DIR -Recurse -Force -ErrorAction SilentlyContinue',
  'Start-Process -FilePath $env:MS_APP',
].join('\n');

function windowsCommand({ pid, installer, stageDir, app, failureFile }, systemRoot = process.env.SystemRoot || 'C:\\Windows') {
  return {
    command: path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64')],
    env: { MS_PID: String(pid), MS_INSTALLER: installer, MS_DIR: stageDir, MS_APP: app, MS_FAILURE: failureFile },
  };
}

function spawnWindowsInstaller(input) {
  const { command, args, env } = windowsCommand(input);
  const child = spawn(command, args, { cwd: path.dirname(input.stageDir), detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ...env } });
  child.unref();
}

function removeTree(target) {
  if (process.platform === 'darwin') execFileSync('/bin/rm', ['-rf', '--', target], { stdio: 'ignore' });
  else fs.rmSync(target, { recursive: true, force: true });
}

module.exports = {
  BUNDLE_ID,
  SWAP_SCRIPT,
  blocker,
  bundlePathOf,
  removeStaleStages,
  removeTree,
  spawnSwap,
  spawnWindowsInstaller,
  stageDirNextTo,
  stageLinux,
  stageMac,
  stageWindows,
  swapArguments,
  targetOf,
  windowsCommand,
};
