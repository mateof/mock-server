const fs = require('node:fs');
const path = require('node:path');
const release = require('./release');
const { downloadAsset } = require('./download');
const platforms = require('./platforms');

const PROGRESS_INTERVAL_MS = 250;

function createUpdater({ app, fetcher, onChange = () => {} }) {
  let state = { phase: 'idle', available: null, received: 0, total: 0, error: null, checkedAt: null };
  let staged = null;
  let stageDir = null;
  let abort = null;

  const failureFile = () => path.join(app.getPath('userData'), 'update-failed');
  const context = () => ({
    platform: process.platform,
    arch: app.runningUnderARM64Translation ? 'arm64' : process.arch,
    packaged: app.isPackaged,
    execPath: process.execPath,
    appImage: process.env.APPIMAGE,
  });

  function set(changes) {
    state = { ...state, ...changes };
    onChange(state);
  }

  function capability() {
    const reason = platforms.blocker(context());
    return { supported: reason === null, reason };
  }

  function lastInstallFailed() {
    if (!fs.existsSync(failureFile())) return null;
    const reason = fs.readFileSync(failureFile(), 'utf8').trim();
    fs.rmSync(failureFile(), { force: true });
    return reason || 'unknown';
  }

  async function fetchJson(url, signal) {
    const response = await fetcher(url, { signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20000)]), headers: { Accept: 'application/vnd.github+json' } });
    if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}`);
    return response.json();
  }

  async function check() {
    if (['downloading', 'verifying', 'ready', 'installing'].includes(state.phase)) return state;
    set({ phase: 'checking', error: null });
    try {
      const latest = await fetchJson(release.latestUrl());
      const info = release.describeRelease(latest);
      const newer = release.compareVersions(info.version, app.getVersion()) > 0;
      set({ phase: newer ? 'available' : 'idle', available: newer ? { ...info, release: latest } : null, checkedAt: new Date().toISOString() });
    } catch (error) {
      set({ phase: 'idle', error: error.message, checkedAt: new Date().toISOString() });
    }
    return state;
  }

  function discard() {
    if (stageDir) {
      try {
        platforms.removeTree(stageDir);
      } catch {}
    }
    stageDir = null;
    staged = null;
  }

  async function download() {
    const { supported, reason } = capability();
    if (!supported) throw new Error(`This copy of the app cannot update itself (${reason})`);
    if (!state.available) throw new Error('There is no newer version to download');
    if (state.phase === 'ready') return state;
    if (state.phase === 'downloading') return state;
    const ctx = context();
    const target = platforms.targetOf(ctx);
    abort = new AbortController();
    discard();
    try {
      const latest = state.available.release;
      const sumsUrl = release.sumsAsset(latest);
      let sums = null;
      if (sumsUrl) {
        const response = await fetcher(sumsUrl, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(20000)]) });
        if (response.ok) sums = release.parseSums(await response.text());
      }
      const asset = release.selectAsset(latest, { platform: ctx.platform, arch: ctx.arch, sums });
      platforms.removeStaleStages(target);
      stageDir = platforms.stageDirNextTo(target);
      const file = path.join(stageDir, asset.name);
      set({ phase: 'downloading', received: 0, total: asset.size, error: null });
      let last = 0;
      await downloadAsset(fetcher, asset, file, abort.signal, (received) => {
        const now = Date.now();
        if (now - last < PROGRESS_INTERVAL_MS && received < asset.size) return;
        last = now;
        set({ received });
      });
      set({ phase: 'verifying' });
      if (ctx.platform === 'darwin') {
        staged = await platforms.stageMac(file, stageDir, { version: asset.version, arch: ctx.arch });
        fs.rmSync(file, { force: true });
      } else if (ctx.platform === 'win32') {
        staged = platforms.stageWindows(file);
      } else {
        staged = platforms.stageLinux(file);
      }
      set({ phase: 'ready', received: asset.size });
    } catch (error) {
      discard();
      set({ phase: 'available', error: abort.signal.aborted ? null : error.message });
      if (!abort.signal.aborted) throw error;
    } finally {
      abort = null;
    }
    return state;
  }

  function cancel() {
    if (abort) abort.abort();
  }

  function install() {
    if (state.phase !== 'ready' || !staged) throw new Error('There is no update ready to install');
    const ctx = context();
    fs.rmSync(failureFile(), { force: true });
    if (ctx.platform === 'win32') {
      platforms.spawnWindowsInstaller({ pid: process.pid, installer: staged, stageDir, app: ctx.execPath, failureFile: failureFile() });
    } else {
      platforms.spawnSwap({ platform: ctx.platform, pid: process.pid, target: platforms.targetOf(ctx), staged, failureFile: failureFile() });
    }
    set({ phase: 'installing' });
    return state;
  }

  function dispose() {
    if (state.phase === 'installing') return;
    cancel();
    discard();
  }

  return { cancel, capability, check, dispose, download, install, lastInstallFailed, state: () => state };
}

module.exports = { createUpdater };
