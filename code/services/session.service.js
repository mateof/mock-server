const HEADER = 'x-mock-session';
const DEFAULT = 'default';
const MAX_ID_LENGTH = 128;
const MAX_STORE_BYTES = 5 * 1024 * 1024;

const sessions = new Map();

function ttlMs() {
    const minutes = parseInt(process.env.MOCK_SERVER_SESSION_TTL_MINUTES, 10);
    return (Number.isFinite(minutes) && minutes > 0 ? minutes : 60) * 60 * 1000;
}

function normalize(id) {
    const text = String(id == null ? '' : id).trim();
    if (!text || text.toLowerCase() === DEFAULT) return DEFAULT;
    return text.slice(0, MAX_ID_LENGTH);
}

function emptyStore() {
    return { values: {}, collections: {} };
}

function create(id) {
    const now = Date.now();
    return { id, createdAt: now, lastSeen: now, requests: 0, counters: new Map(), overrides: new Map(), store: emptyStore() };
}

function expire(now = Date.now()) {
    const limit = ttlMs();
    for (const [id, session] of sessions) {
        if (id !== DEFAULT && now - session.lastSeen > limit) sessions.delete(id);
    }
}

function get(id, { create: shouldCreate = true } = {}) {
    const key = normalize(id);
    expire();
    let session = sessions.get(key);
    if (!session && shouldCreate) {
        session = create(key);
        sessions.set(key, session);
    }
    return session || null;
}

function fromRequest(req) {
    const header = req && req.headers ? req.headers[HEADER] : undefined;
    const id = normalize(Array.isArray(header) ? header[0] : header);
    const session = get(id);
    session.lastSeen = Date.now();
    session.requests++;
    return id;
}

function registerCall(id, routeId) {
    const session = get(id);
    const key = Number(routeId);
    const total = (session.counters.get(key) || 0) + 1;
    session.counters.set(key, total);
    return total;
}

function calls(id, routeId) {
    const session = get(id, { create: false });
    return session ? session.counters.get(Number(routeId)) || 0 : 0;
}

function resetCounters(id, routeId) {
    const targets = id === undefined || id === null ? Array.from(sessions.values()) : [get(id, { create: false })].filter(Boolean);
    let cleared = 0;
    for (const session of targets) {
        if (routeId === undefined || routeId === null) {
            cleared += session.counters.size;
            session.counters.clear();
        } else if (session.counters.delete(Number(routeId))) {
            cleared++;
        }
    }
    return cleared;
}

function counters(id) {
    const session = get(id, { create: false });
    if (!session) return [];
    return Array.from(session.counters.entries()).map(([routeId, total]) => ({ route_id: routeId, calls: total }));
}

function setOverrides(id, routeIds, active) {
    const session = get(id);
    for (const routeId of routeIds) session.overrides.set(Number(routeId), Boolean(active));
    return session.overrides.size;
}

function clearOverrides(id) {
    const session = get(id, { create: false });
    if (!session) return 0;
    const total = session.overrides.size;
    session.overrides.clear();
    return total;
}

function overridesOf(id) {
    const session = get(id, { create: false });
    return session && session.overrides.size > 0 ? session.overrides : null;
}

function isActive(route, overrides) {
    if (overrides && overrides.has(Number(route.id))) return overrides.get(Number(route.id));
    return route.activo === null || route.activo === undefined || Number(route.activo) === 1;
}

function storeOf(id) {
    return get(id).store;
}

function replaceStore(id, store) {
    const text = JSON.stringify(store || emptyStore());
    if (Buffer.byteLength(text) > MAX_STORE_BYTES) {
        throw new Error(`The store of session "${normalize(id)}" would exceed ${MAX_STORE_BYTES / 1024 / 1024} MB, so the change was not saved`);
    }
    const parsed = JSON.parse(text);
    get(id).store = { values: parsed.values || {}, collections: parsed.collections || {} };
}

function setValue(id, key, value) {
    const store = JSON.parse(JSON.stringify(storeOf(id)));
    store.values[String(key)] = value;
    replaceStore(id, store);
}

function deleteValue(id, key) {
    const store = storeOf(id);
    const existed = Object.prototype.hasOwnProperty.call(store.values, String(key));
    delete store.values[String(key)];
    return existed;
}

function clearStore(id) {
    const session = get(id, { create: false });
    if (session) session.store = emptyStore();
}

function reset(id) {
    const key = normalize(id);
    const session = sessions.get(key);
    if (!session) return false;
    session.counters.clear();
    session.overrides.clear();
    session.store = emptyStore();
    return true;
}

function remove(id) {
    const key = normalize(id);
    if (key === DEFAULT) return reset(key);
    return sessions.delete(key);
}

function resetAll() {
    const total = sessions.size;
    sessions.clear();
    return total;
}

function summary(session) {
    return {
        id: session.id,
        created_at: new Date(session.createdAt).toISOString(),
        last_seen: new Date(session.lastSeen).toISOString(),
        requests: session.requests,
        counters: session.counters.size,
        overrides: session.overrides.size,
        store_keys: Object.keys(session.store.values).length,
        collections: Object.keys(session.store.collections).length
    };
}

function list() {
    expire();
    return Array.from(sessions.values()).map(summary);
}

function describe(id) {
    const session = get(id, { create: false });
    if (!session) return null;
    return {
        ...summary(session),
        scenario_counters: counters(session.id),
        route_overrides: Array.from(session.overrides.entries()).map(([routeId, active]) => ({ route_id: routeId, active })),
        store: session.store
    };
}

module.exports = {
    DEFAULT,
    HEADER,
    MAX_STORE_BYTES,
    calls,
    clearOverrides,
    clearStore,
    counters,
    deleteValue,
    describe,
    fromRequest,
    isActive,
    list,
    normalize,
    overridesOf,
    registerCall,
    remove,
    replaceStore,
    reset,
    resetAll,
    resetCounters,
    setOverrides,
    setValue,
    storeOf
};
