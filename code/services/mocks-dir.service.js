const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const yaml = require('js-yaml');
const sqliteService = require('./sqlite.service');

const EXTENSIONS = new Set(['.json', '.yaml', '.yml']);
const DEBOUNCE_MS = 400;

const state = {
    dir: null,
    watcher: null,
    poller: null,
    timer: null,
    running: null,
    again: false,
    signature: null,
    lastSync: null,
    files: [],
    conflicts: [],
    removed: 0
};

function db() {
    return sqliteService.getDatabase();
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => db().all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
}

function run(sql, params = []) {
    return new Promise((resolve, reject) => db().run(sql, params, function (err) {
        if (err) reject(err);
        else resolve(this);
    }));
}

function configuredDir() {
    const value = process.env.MOCK_SERVER_MOCKS_DIR;
    return value && value.trim() ? path.resolve(value.trim()) : null;
}

function pollSeconds() {
    const value = parseInt(process.env.MOCK_SERVER_MOCKS_POLL_SECONDS, 10);
    return Number.isFinite(value) && value >= 0 ? value : 5;
}

function scan(dir, base = dir, out = []) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scan(full, base, out);
        else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
            const stat = fs.statSync(full);
            out.push({ full, relative: path.relative(base, full).split(path.sep).join('/'), mtime: stat.mtimeMs, size: stat.size });
        }
    }
    return out;
}

function signatureOf(files) {
    return files.map((f) => `${f.relative}:${f.mtime}:${f.size}`).sort().join('|');
}

function parseFile(file) {
    const text = fs.readFileSync(file.full, 'utf8');
    const doc = path.extname(file.full).toLowerCase() === '.json' ? JSON.parse(text) : yaml.load(text);
    if (doc === null || doc === undefined) return { kind: 'routes', routes: [] };
    if (Array.isArray(doc)) return { kind: 'routes', routes: doc };
    if (Array.isArray(doc.routes) && doc.routes.some((r) => r && r.ruta !== undefined && r.tipo !== undefined)) {
        return { kind: 'export', data: doc };
    }
    if (Array.isArray(doc.routes)) return { kind: 'routes', routes: doc.routes };
    if (doc.path && doc.method) return { kind: 'routes', routes: [doc] };
    throw new Error('Expected a list of routes, an object with "routes", a single route with method and path, or a Mock Server export');
}

function keyOf(method, routePath) {
    return `${String(method || 'get').toLowerCase()} ${routePath}`;
}

function hashOf(value) {
    return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function normalizeSpec(spec, index) {
    if (!spec || typeof spec !== 'object') throw new Error(`Route ${index + 1} is not an object`);
    if (!spec.path) throw new Error(`Route ${index + 1} has no path`);
    const out = { ...spec, method: String(spec.method || 'get').toLowerCase() };
    if (out.status_code === undefined && out.status !== undefined) out.status_code = String(out.status);
    delete out.status;
    if (out.status_code !== undefined) out.status_code = String(out.status_code);
    if (out.response !== undefined && typeof out.response !== 'string') out.response = JSON.stringify(out.response, null, 2);
    if (!out.response_type) out.response_type = 'json';
    if (out.response === undefined && ['json'].includes(out.response_type)) out.response = '{}';
    if (out.status_code === undefined) out.status_code = '200';
    return out;
}

async function applyChildren(control, id, spec, source) {
    if (spec.sequence !== undefined) {
        await control.setRouteSequence(id, { sequence: spec.sequence || [], mode: spec.sequence_mode }, source);
    }
    if (spec.callbacks !== undefined) await control.setRouteCallbacks(id, { callbacks: spec.callbacks || [] }, source);
    if (spec.docs !== undefined) await control.setRouteDocs(id, { docs: spec.docs }, source);
}

function routeArgs(spec) {
    const args = { ...spec };
    delete args.sequence;
    delete args.callbacks;
    delete args.docs;
    delete args.sequence_mode;
    return args;
}

async function syncFile(file, parsed, managed, manual, report) {
    const control = require('./control.service');
    const source = { source: 'mocks-dir' };
    const mine = managed.filter((r) => r.source_file === file.relative);
    const keep = new Set();

    if (parsed.kind === 'export') {
        const transfer = require('./transfer.service');
        const hash = hashOf(parsed.data);
        if (mine.length && mine.every((r) => r.source_hash === hash)) {
            mine.forEach((r) => keep.add(r.id));
            report.routes = mine.length;
            return keep;
        }
        for (const r of mine) await control.deleteRoute(r.id, source);
        const result = await transfer.importData(parsed.data, { conflictStrategy: 'skip' });
        for (const id of result.ids) {
            await run('UPDATE rutas SET source_file = ?, source_hash = ? WHERE id = ?', [file.relative, hash, id]);
            keep.add(id);
        }
        report.routes = result.ids.length;
        if (result.routes.skipped) report.conflicts.push(...[`${result.routes.skipped} route(s) of the export already exist and were left alone`]);
        return keep;
    }

    const specs = parsed.routes.map(normalizeSpec);
    for (const spec of specs) {
        const key = keyOf(spec.method, spec.path);
        const hash = hashOf(spec);
        const existing = mine.find((r) => keyOf(r.tipo, r.ruta) === key);
        if (existing) {
            keep.add(existing.id);
            if (existing.source_hash === hash) continue;
            await control.updateRoute(existing.id, routeArgs(spec), source);
            await applyChildren(control, existing.id, spec, source);
            await run('UPDATE rutas SET source_hash = ? WHERE id = ?', [hash, existing.id]);
            continue;
        }
        const handMade = manual.find((r) => keyOf(r.tipo, r.ruta) === key);
        if (handMade) {
            report.conflicts.push(`${spec.method.toUpperCase()} ${spec.path} already exists as route ${handMade.id}, created by hand: left alone`);
            continue;
        }
        const created = await control.createRoute(routeArgs(spec), source);
        await applyChildren(control, created.route.id, spec, source);
        await run('UPDATE rutas SET source_file = ?, source_hash = ? WHERE id = ?', [file.relative, hash, created.route.id]);
        keep.add(created.route.id);
    }
    report.routes = keep.size;
    return keep;
}

async function syncNow() {
    const dir = state.dir;
    if (!dir) return status();
    if (!fs.existsSync(dir)) {
        state.files = [];
        state.conflicts = [`The folder ${dir} does not exist`];
        state.lastSync = new Date().toISOString();
        return status();
    }
    const control = require('./control.service');
    const files = scan(dir);
    state.signature = signatureOf(files);
    const routes = await all('SELECT id, tipo, ruta, source_file, source_hash FROM rutas');
    const managed = routes.filter((r) => r.source_file);
    const manual = routes.filter((r) => !r.source_file);
    const keep = new Set();
    const reports = [];
    const conflicts = [];
    const readable = new Set();

    for (const file of files) {
        const report = { file: file.relative, routes: 0, error: null, conflicts: [] };
        try {
            const parsed = parseFile(file);
            readable.add(file.relative);
            const kept = await syncFile(file, parsed, managed, manual, report);
            kept.forEach((id) => keep.add(id));
        } catch (e) {
            report.error = e.message;
            managed.filter((r) => r.source_file === file.relative).forEach((r) => keep.add(r.id));
        }
        conflicts.push(...report.conflicts.map((c) => `${file.relative}: ${c}`));
        reports.push({ file: report.file, routes: report.routes, error: report.error });
    }

    let removed = 0;
    for (const route of managed) {
        if (keep.has(route.id)) continue;
        await control.deleteRoute(route.id, { source: 'mocks-dir' });
        removed++;
    }

    state.files = reports;
    state.conflicts = conflicts;
    state.removed = removed;
    state.lastSync = new Date().toISOString();
    if (removed || reports.some((r) => r.routes)) {
        console.log(`[MOCKS-DIR] ${dir}: ${reports.length} file(s), ${keep.size} route(s), ${removed} removed`);
    }
    return status();
}

function sync() {
    if (state.running) {
        state.again = true;
        return state.running;
    }
    state.running = syncNow()
        .catch((e) => {
            console.error(`[MOCKS-DIR] ${e.message}`);
            state.conflicts = [e.message];
            return status();
        })
        .finally(() => {
            state.running = null;
            if (state.again) {
                state.again = false;
                sync();
            }
        });
    return state.running;
}

function schedule() {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => sync(), DEBOUNCE_MS);
    if (state.timer.unref) state.timer.unref();
}

async function start() {
    state.dir = configuredDir();
    if (!state.dir) return status();
    await sync();
    try {
        state.watcher = fs.watch(state.dir, { recursive: true }, () => schedule());
        state.watcher.on('error', () => {});
    } catch (e) {
        console.log(`[MOCKS-DIR] Watching is not available here (${e.message}); polling instead`);
    }
    const seconds = pollSeconds();
    if (seconds > 0) {
        state.poller = setInterval(() => {
            if (signatureOf(scan(state.dir)) !== state.signature) schedule();
        }, seconds * 1000);
        if (state.poller.unref) state.poller.unref();
    }
    return status();
}

function stop() {
    if (state.watcher) state.watcher.close();
    clearInterval(state.poller);
    clearTimeout(state.timer);
    Object.assign(state, { watcher: null, poller: null, timer: null });
}

function status() {
    return {
        enabled: Boolean(state.dir),
        dir: state.dir,
        last_sync: state.lastSync,
        files: state.files,
        conflicts: state.conflicts,
        removed_last_sync: state.removed
    };
}

module.exports = { keyOf, normalizeSpec, parseFile, start, status, stop, sync };
