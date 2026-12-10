const crypto = require('crypto');
const sqliteService = require('./sqlite.service');
const templateService = require('./template.service');
const envService = require('./environment.service');
const criteriaService = require('./criteria-evaluator.service');
const logService = require('./log.service');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MAX_DELAY_MS = 60 * 60 * 1000;
const MAX_TIMEOUT_MS = 120000;
const MAX_RETRIES = 10;
const HISTORY = 200;
const MAX_BODY_LOG = 4000;
const AFTER_RESPONSE_SEQ = 1000000;

const pending = new Map();
const history = [];

class CallbackValidationError extends Error {
    constructor(message) {
        super(message);
        this.validation = true;
    }
}

function db() {
    return sqliteService.getDatabase();
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => db().all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || []))));
}

function clamp(value, min, max, fallback) {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

function headerList(value) {
    if (!value) return [];
    let parsed = value;
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value);
        } catch {
            return [];
        }
    }
    if (Array.isArray(parsed)) return parsed.filter((h) => h && h.name).map((h) => ({ name: String(h.name), value: h.value == null ? '' : String(h.value) }));
    if (parsed && typeof parsed === 'object') return Object.entries(parsed).map(([name, v]) => ({ name, value: v == null ? '' : String(v) }));
    return [];
}

function normalize(callback, index) {
    const where = `Callback ${index + 1}`;
    const method = String(callback.method || 'POST').toUpperCase();
    if (!METHODS.includes(method)) throw new CallbackValidationError(`${where}: method must be one of ${METHODS.join(', ')}`);
    const url = String(callback.url || '').trim();
    if (!url) throw new CallbackValidationError(`${where}: url is required`);
    if (!/^https?:\/\//i.test(url) && !/^(\$\{|\{\{)/.test(url)) {
        throw new CallbackValidationError(`${where}: url must start with http:// or https:// (or a variable that gives one)`);
    }
    const criteria = callback.when !== undefined ? callback.when : callback.criteria;
    if (criteria) {
        const check = criteriaService.validateCriteria(String(criteria));
        if (!check.valid) throw new CallbackValidationError(`${where}: when: ${check.error}`);
    }
    const body = callback.body === undefined || callback.body === null
        ? null
        : typeof callback.body === 'string' ? callback.body : JSON.stringify(callback.body);
    return {
        nombre: callback.name !== undefined ? callback.name : callback.nombre || null,
        activo: callback.active === false || callback.activo === 0 || callback.activo === false ? 0 : 1,
        method,
        url,
        headers: JSON.stringify(headerList(callback.headers)),
        body,
        delay_ms: clamp(callback.delay_ms, 0, MAX_DELAY_MS, 0),
        timeout_ms: clamp(callback.timeout_ms, 100, MAX_TIMEOUT_MS, 10000),
        retries: clamp(callback.retries, 0, MAX_RETRIES, 0),
        retry_delay_ms: clamp(callback.retry_delay_ms, 0, MAX_DELAY_MS, 1000),
        criteria: criteria ? String(criteria) : null
    };
}

async function listFor(routeId) {
    return all('SELECT * FROM route_callbacks WHERE route_id = ? ORDER BY orden ASC, id ASC', [Number(routeId)]);
}

async function save(routeId, callbacks) {
    if (!Array.isArray(callbacks)) throw new CallbackValidationError('callbacks must be an array');
    const rows = callbacks.map(normalize);
    const id = Number(routeId);
    await new Promise((resolve, reject) => {
        const conexion = db();
        conexion.serialize(() => {
            conexion.run('BEGIN TRANSACTION');
            conexion.run('DELETE FROM route_callbacks WHERE route_id = ?', [id]);
            rows.forEach((row, i) => conexion.run(
                `INSERT INTO route_callbacks (route_id, orden, nombre, activo, method, url, headers, body, delay_ms, timeout_ms, retries, retry_delay_ms, criteria)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                [id, i, row.nombre, row.activo, row.method, row.url, row.headers, row.body, row.delay_ms, row.timeout_ms, row.retries, row.retry_delay_ms, row.criteria]
            ));
            conexion.run('COMMIT', (err) => {
                if (!err) return resolve();
                conexion.run('ROLLBACK', () => reject(err));
            });
        });
    });
    return rows.length;
}

function toView(row) {
    return {
        id: row.id,
        name: row.nombre || null,
        active: row.activo !== 0,
        method: row.method,
        url: row.url,
        headers: headerList(row.headers),
        body: row.body,
        delay_ms: row.delay_ms || 0,
        timeout_ms: row.timeout_ms || 10000,
        retries: row.retries || 0,
        retry_delay_ms: row.retry_delay_ms || 0,
        when: row.criteria || null
    };
}

function parseBody(text) {
    if (text === null || text === undefined) return null;
    if (typeof text !== 'string') return text;
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function render(text, context, json) {
    if (text === null || text === undefined) return text;
    let out = templateService.tienePlantilla(text) ? templateService.render(text, context, { json }) : text;
    if (envService.tieneVariables(out)) out = envService.sustituir(out).texto;
    return out;
}

function remember(entry) {
    history.unshift(entry);
    if (history.length > HISTORY) history.length = HISTORY;
}

function truncate(text) {
    if (text === null || text === undefined) return null;
    const value = String(text);
    return value.length > MAX_BODY_LOG ? `${value.slice(0, MAX_BODY_LOG)}…` : value;
}

async function attempt(request, timeoutMs) {
    const started = Date.now();
    try {
        const response = await fetch(request.url, {
            method: request.method,
            headers: request.headers,
            body: ['GET', 'DELETE'].includes(request.method) && !request.body ? undefined : request.body,
            signal: AbortSignal.timeout(timeoutMs),
            redirect: 'manual'
        });
        const text = await response.text().catch(() => '');
        return { status: response.status, body: text, duration: Date.now() - started };
    } catch (e) {
        const message = e && e.name === 'TimeoutError' ? `no answer in ${timeoutMs} ms` : (e && e.cause && e.cause.code) || (e && e.message) || 'request failed';
        return { error: message, duration: Date.now() - started };
    }
}

async function deliver(job) {
    pending.delete(job.id);
    const { callback, request } = job;
    const entry = { ...job.summary, state: 'sending', sent_at: new Date().toISOString(), attempts: 0 };
    remember(entry);
    let outcome = null;
    for (let i = 0; i <= callback.retries; i++) {
        if (job.cancelled) break;
        if (i > 0 && callback.retry_delay_ms) await new Promise((r) => setTimeout(r, callback.retry_delay_ms));
        entry.attempts = i + 1;
        outcome = await attempt(request, callback.timeout_ms);
        if (!outcome.error && outcome.status < 500) break;
    }
    const ok = outcome && !outcome.error && outcome.status < 400;
    Object.assign(entry, {
        state: ok ? 'delivered' : 'failed',
        status: outcome ? outcome.status || null : null,
        error: outcome ? outcome.error || null : 'cancelled',
        duration: outcome ? outcome.duration : 0,
        response_body: truncate(outcome && outcome.body)
    });
    logService.record({
        type: 'callback',
        level: ok ? 'success' : 'error',
        method: request.method,
        url: request.url,
        status: entry.status,
        duration: entry.duration,
        routeId: job.summary.route_id,
        traceId: job.summary.trace_id,
        session: job.summary.session,
        step: 'callback',
        seq: AFTER_RESPONSE_SEQ,
        message: ok
            ? `Callback ${callback.nombre || ''} ${request.method} ${request.url} → ${entry.status}`.replace(/\s+/g, ' ')
            : `Callback ${callback.nombre || ''} ${request.method} ${request.url} failed after ${entry.attempts} attempt(s): ${entry.error || `HTTP ${entry.status}`}`.replace(/\s+/g, ' '),
        details: { callback_id: callback.id, attempts: entry.attempts, request_body: entry.request_body, response_body: entry.response_body }
    });
    return entry;
}

async function schedule({ routeId, req, params = {}, response = {}, session = 'default', traceId = null, callCount = 0 }) {
    const callbacks = (await listFor(routeId)).filter((c) => c.activo !== 0);
    if (callbacks.length === 0) return [];
    const context = templateService.contextoDePeticion(req, params);
    context.callCount = callCount;
    context.session = session;
    context.response = { status: response.status, headers: response.headers || {}, body: parseBody(response.body) };

    const scheduled = [];
    for (const callback of callbacks) {
        if (callback.criteria) {
            const decision = criteriaService.evaluateCriteria(callback.criteria, { ...context, callCount });
            if (!decision.success || !decision.result) continue;
        }
        const body = callback.body ? render(callback.body, context, /^\s*[[{]/.test(callback.body)) : null;
        const headers = {};
        for (const h of headerList(callback.headers)) headers[h.name.toLowerCase()] = render(h.value, context, false);
        if (body && !headers['content-type']) headers['content-type'] = /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain';
        const request = { method: callback.method, url: render(callback.url, context, false), headers, body };

        const id = crypto.randomUUID();
        const due = Date.now() + (callback.delay_ms || 0);
        const summary = {
            id,
            route_id: Number(routeId),
            callback_id: callback.id,
            name: callback.nombre || null,
            method: request.method,
            url: request.url,
            request_body: truncate(body),
            session,
            trace_id: traceId,
            scheduled_at: new Date().toISOString(),
            due_at: new Date(due).toISOString()
        };
        const job = { id, callback, request, summary, cancelled: false };
        job.timer = setTimeout(() => deliver(job).catch((e) => console.error(`[CALLBACK] ${e.message}`)), callback.delay_ms || 0);
        if (job.timer.unref) job.timer.unref();
        pending.set(id, job);
        scheduled.push(summary);
    }
    return scheduled;
}

function list({ route_id } = {}) {
    const filter = (e) => route_id === undefined || route_id === null || e.route_id === Number(route_id);
    return {
        pending: Array.from(pending.values(), (j) => ({ ...j.summary, state: 'pending' })).filter(filter),
        recent: history.filter(filter)
    };
}

function cancel(id) {
    const ids = id ? [id] : Array.from(pending.keys());
    let cancelled = 0;
    for (const key of ids) {
        const job = pending.get(key);
        if (!job) continue;
        clearTimeout(job.timer);
        job.cancelled = true;
        pending.delete(key);
        remember({ ...job.summary, state: 'cancelled' });
        cancelled++;
    }
    return cancelled;
}

module.exports = {
    CallbackValidationError,
    METHODS,
    cancel,
    deliver,
    list,
    listFor,
    save,
    schedule,
    toView
};
