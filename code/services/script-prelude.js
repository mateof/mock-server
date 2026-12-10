function msPrelude(input) {
    const MAX_LOGS = 100;
    const MAX_LOG_LENGTH = 2000;
    const state = { logs: [], envSets: [], shortCircuit: null };

    const keyValues = (store, lowercase) => {
        const normalize = (key) => {
            const k = String(key == null ? '' : key);
            return lowercase ? k.toLowerCase() : k;
        };
        const api = {
            get(key) {
                const value = store[normalize(key)];
                return value === undefined ? null : value;
            },
            has(key) {
                return Object.prototype.hasOwnProperty.call(store, normalize(key));
            },
            set(key, value) {
                store[normalize(key)] = value == null ? '' : String(value);
                return api;
            },
            add(item, maybeValue) {
                if (item && typeof item === 'object') return api.set(item.key, item.value);
                return api.set(item, maybeValue);
            },
            upsert(item, maybeValue) {
                return api.add(item, maybeValue);
            },
            remove(key) {
                delete store[normalize(key)];
                return api;
            },
            clear() {
                Object.keys(store).forEach((k) => delete store[k]);
                return api;
            },
            all() {
                return Object.keys(store).map((key) => ({ key, value: store[key] }));
            },
            toObject() {
                return Object.assign({}, store);
            },
            each(fn) {
                api.all().forEach((item) => fn(item));
                return api;
            },
            count() {
                return Object.keys(store).length;
            }
        };
        return api;
    };

    const bodyOf = (rawText) => {
        const body = { text: rawText == null ? '' : String(rawText), explicitlySet: false, jsonCache: undefined, jsonSnapshot: null, parseError: null };
        const api = {
            text() {
                return body.explicitlySet || body.jsonCache === undefined ? body.text : JSON.stringify(body.jsonCache);
            },
            json() {
                if (body.jsonCache === undefined) {
                    try {
                        body.jsonCache = body.text === '' ? null : JSON.parse(body.text);
                        body.jsonSnapshot = JSON.stringify(body.jsonCache);
                    } catch (e) {
                        body.jsonCache = null;
                        body.jsonSnapshot = 'null';
                        body.parseError = e.message;
                    }
                }
                return body.jsonCache;
            },
            set(value) {
                body.explicitlySet = true;
                body.jsonCache = undefined;
                body.jsonSnapshot = null;
                body.text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
                return api;
            },
            isJson() {
                api.json();
                return body.parseError === null && body.jsonCache !== null;
            }
        };
        const resolve = () => {
            if (body.explicitlySet) return { changed: true, text: body.text };
            if (body.jsonCache !== undefined) {
                const now = JSON.stringify(body.jsonCache);
                if (now !== body.jsonSnapshot) return { changed: true, text: now === undefined ? '' : now };
            }
            return { changed: false, text: body.text };
        };
        return { api, resolve };
    };

    const write = (level) => (...args) => {
        if (state.logs.length >= MAX_LOGS) return;
        const message = args.map((a) => {
            if (typeof a === 'string') return a;
            try {
                return JSON.stringify(a);
            } catch (e) {
                return String(a);
            }
        }).join(' ');
        state.logs.push({ level, message: message.substring(0, MAX_LOG_LENGTH) });
    };
    const consoleApi = { log: write('log'), info: write('info'), warn: write('warn'), error: write('error'), debug: write('log') };

    const envVars = Object.assign({}, (input.env && input.env.vars) || {});
    const env = {
        get(key) {
            return Object.prototype.hasOwnProperty.call(envVars, key) ? envVars[key] : null;
        },
        has(key) {
            return Object.prototype.hasOwnProperty.call(envVars, key);
        },
        set(key, value) {
            const text = value == null ? '' : String(value);
            envVars[key] = text;
            state.envSets.push({ key: String(key), value: text });
            return value;
        },
        name() {
            return (input.env && input.env.name) || null;
        },
        all() {
            return Object.assign({}, envVars);
        }
    };

    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const btoa = (value) => {
        const text = String(value);
        let out = '';
        for (let i = 0; i < text.length; i += 3) {
            const codes = [text.charCodeAt(i), text.charCodeAt(i + 1), text.charCodeAt(i + 2)];
            if (codes.some((c) => c > 255)) throw new Error('btoa: the text has characters outside Latin1');
            const n = (codes[0] << 16) | ((codes[1] || 0) << 8) | (codes[2] || 0);
            out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
            out += i + 1 < text.length ? B64[(n >> 6) & 63] : '=';
            out += i + 2 < text.length ? B64[n & 63] : '=';
        }
        return out;
    };
    const atob = (value) => {
        const clean = String(value).replace(/[\s=]+/g, '');
        if (/[^A-Za-z0-9+/]/.test(clean)) throw new Error('atob: the text is not valid Base64');
        let out = '';
        let buffer = 0;
        let bits = 0;
        for (const ch of clean) {
            buffer = (buffer << 6) | B64.indexOf(ch);
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out += String.fromCharCode((buffer >> bits) & 255);
            }
        }
        return out;
    };

    const vars = Object.assign({}, input.vars || {});

    const store = { values: {}, collections: {} };
    if (input.store && typeof input.store === 'object') {
        store.values = input.store.values || {};
        store.collections = input.store.collections || {};
    }
    const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
    const sameId = (item, id) => String(item.id) === String(id);
    const collectionOf = (name) => {
        const key = String(name);
        const peek = () => store.collections[key] || { seq: 0, items: [] };
        const data = () => {
            if (!store.collections[key]) store.collections[key] = { seq: 0, items: [] };
            return store.collections[key];
        };
        const save = (index, item) => {
            data().items[index] = clone(item);
            return clone(item);
        };
        return {
            list() {
                return clone(peek().items);
            },
            get(id) {
                const item = peek().items.find((i) => sameId(i, id));
                return item ? clone(item) : null;
            },
            find(predicate) {
                return clone(peek().items.filter((item) => predicate(clone(item))));
            },
            count() {
                return peek().items.length;
            },
            insert(value) {
                const d = data();
                const item = Object.assign({}, value);
                if (item.id === undefined || item.id === null || item.id === '') {
                    d.seq += 1;
                    item.id = d.seq;
                } else if (typeof item.id === 'number' && item.id > d.seq) {
                    d.seq = item.id;
                }
                if (d.items.some((i) => sameId(i, item.id))) {
                    throw new Error(`"${key}" already has an item with id ${item.id}`);
                }
                d.items.push(clone(item));
                return clone(item);
            },
            update(id, patch) {
                const index = peek().items.findIndex((i) => sameId(i, id));
                if (index < 0) return null;
                const current = data().items[index];
                return save(index, Object.assign({}, current, patch, { id: current.id }));
            },
            replace(id, value) {
                const index = peek().items.findIndex((i) => sameId(i, id));
                if (index < 0) return null;
                return save(index, Object.assign({}, value, { id: data().items[index].id }));
            },
            remove(id) {
                const d = data();
                const before = d.items.length;
                d.items = d.items.filter((i) => !sameId(i, id));
                return d.items.length < before;
            },
            clear() {
                store.collections[key] = { seq: 0, items: [] };
            }
        };
    };
    const storeApi = {
        get(key) {
            return Object.prototype.hasOwnProperty.call(store.values, key) ? clone(store.values[key]) : null;
        },
        set(key, value) {
            store.values[String(key)] = clone(value === undefined ? null : value);
            return value;
        },
        has(key) {
            return Object.prototype.hasOwnProperty.call(store.values, key);
        },
        remove(key) {
            const existed = Object.prototype.hasOwnProperty.call(store.values, key);
            delete store.values[key];
            return existed;
        },
        keys() {
            return Object.keys(store.values);
        },
        all() {
            return clone(store.values);
        },
        clear() {
            store.values = {};
            store.collections = {};
        },
        collection: collectionOf
    };
    const respond = (code, body, headers) => {
        state.shortCircuit = {
            code: Number(code) || 200,
            body: body === undefined ? null : body,
            headers: headers && typeof headers === 'object' ? headers : {}
        };
        throw { __msShortCircuit: true };
    };

    let collect;
    if (input.mode === 'request') {
        const headers = Object.assign({}, input.headers || {});
        const query = Object.assign({}, input.query || {});
        const body = bodyOf(input.bodyText);
        const req = { method: String(input.method || 'GET').toUpperCase(), path: input.path || '/' };
        globalThis.ms = {
            request: {
                get method() { return req.method; },
                set method(v) { req.method = String(v || '').toUpperCase(); },
                get path() { return req.path; },
                set path(v) { req.path = String(v == null ? '' : v); },
                url: {
                    get path() { return req.path; },
                    set path(v) { req.path = String(v == null ? '' : v); },
                    query: keyValues(query, false)
                },
                headers: keyValues(headers, true),
                body: body.api
            },
            variables: keyValues(vars, false),
            env,
            store: storeApi,
            session: input.session || 'default',
            respond,
            console: consoleApi
        };
        globalThis.respond = respond;
        collect = () => ({ method: req.method, path: req.path, query, headers, body: body.resolve(), vars });
    } else {
        const headers = Object.assign({}, input.headers || {});
        const body = bodyOf(input.bodyText);
        const res = { code: Number(input.status) || 200 };
        const request = input.request || {};
        const requestBody = bodyOf(request.bodyText);
        globalThis.ms = {
            response: {
                get code() { return res.code; },
                set code(v) { res.code = Number(v) || res.code; },
                get status() { return res.code; },
                set status(v) { res.code = Number(v) || res.code; },
                headers: keyValues(headers, true),
                json: () => body.api.json(),
                text: () => body.api.text(),
                setBody: (v) => body.api.set(v),
                body: body.api
            },
            request: {
                method: request.method || 'GET',
                path: request.path || '/',
                headers: keyValues(Object.assign({}, request.headers || {}), true),
                url: { path: request.path || '/', query: keyValues(Object.assign({}, request.query || {}), false) },
                json: () => requestBody.api.json(),
                text: () => requestBody.api.text()
            },
            variables: keyValues(vars, false),
            env,
            store: storeApi,
            session: input.session || 'default',
            console: consoleApi
        };
        collect = () => ({ status: res.code, headers, body: body.resolve(), vars });
    }

    globalThis.console = consoleApi;
    globalThis.atob = atob;
    globalThis.btoa = btoa;
    globalThis.__msCollect = () => Object.assign({ logs: state.logs, envSets: state.envSets, shortCircuit: state.shortCircuit, store }, collect());
}

function criteriaPrelude(input) {
    globalThis.headers = Object.freeze(input.headers || {});
    globalThis.body = input.body == null ? {} : input.body;
    globalThis.path = input.path || '';
    globalThis.query = Object.freeze(input.query || {});
    globalThis.params = Object.freeze(input.params || {});
    globalThis.method = String(input.method || '').toLowerCase();
    globalThis.callCount = Number(input.callCount) || 0;
}

module.exports = { criteriaPrelude, msPrelude };
