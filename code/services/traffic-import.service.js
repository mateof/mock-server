const recordingService = require('./recording.service');
const routesService = require('./routes.service');
const sqliteService = require('./sqlite.service');

const FORMATS = ['har', 'postman', 'curl'];
const STATIC_EXTENSIONS = /\.(js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|eot|mp4|webm|mp3)$/i;
const STATIC_TYPES = /^(text\/css|text\/javascript|application\/javascript|image\/|font\/|video\/|audio\/)/i;
const MAX_ENTRIES = 2000;

class TrafficImportError extends Error {
    constructor(message) {
        super(message);
        this.validation = true;
    }
}

function parseJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function detectFormat(text) {
    const trimmed = String(text || '').trim();
    if (/^curl\s/i.test(trimmed)) return 'curl';
    const json = parseJson(trimmed);
    if (json && json.log && Array.isArray(json.log.entries)) return 'har';
    if (json && json.info && (json.info._postman_id || /postman/i.test(String(json.info.schema || ''))) && Array.isArray(json.item)) return 'postman';
    return null;
}

function headersObject(list) {
    const out = {};
    for (const h of Array.isArray(list) ? list : []) {
        if (!h || !h.name && !h.key) continue;
        if (h.disabled) continue;
        out[String(h.name || h.key)] = h.value == null ? '' : String(h.value);
    }
    return out;
}

function pathOf(url) {
    try {
        return new URL(url).pathname || '/';
    } catch {
        return recordingService.caminoDeUrl(url);
    }
}

function hostOf(url) {
    try {
        return new URL(url).host;
    } catch {
        return '';
    }
}

function fromHar(doc, options) {
    const exchanges = [];
    const skipped = [];
    const entries = doc.log.entries.slice(0, MAX_ENTRIES);
    for (const entry of entries) {
        const request = entry.request || {};
        const response = entry.response || {};
        const url = request.url || '';
        const path = pathOf(url);
        const content = response.content || {};
        const mime = content.mimeType || '';
        if (options.host && hostOf(url) !== options.host) {
            skipped.push({ method: request.method, path, reason: 'other_host' });
            continue;
        }
        if (options.path_prefix && !path.startsWith(options.path_prefix)) {
            skipped.push({ method: request.method, path, reason: 'outside_prefix' });
            continue;
        }
        if (options.exclude_static !== false && (STATIC_EXTENSIONS.test(path) || STATIC_TYPES.test(mime))) {
            skipped.push({ method: request.method, path, reason: 'static' });
            continue;
        }
        if (!response.status) {
            skipped.push({ method: request.method, path, reason: 'no_response' });
            continue;
        }
        let body = content.text == null ? '' : String(content.text);
        if (content.encoding === 'base64') {
            const decoded = Buffer.from(body, 'base64');
            if (decoded.includes(0)) {
                skipped.push({ method: request.method, path, reason: 'binary' });
                continue;
            }
            body = decoded.toString('utf8');
        }
        const headers = headersObject(response.headers);
        if (mime && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['content-type'] = mime;
        exchanges.push({
            method: String(request.method || 'GET').toLowerCase(),
            url: path,
            status: response.status,
            responseHeaders: headers,
            responseBody: body,
            truncated: false
        });
    }
    const latest = new Map();
    for (const exchange of exchanges) latest.set(`${exchange.method} ${exchange.url}`, exchange);
    return { exchanges: Array.from(latest.values()), skipped, examined: entries.length };
}

function postmanPath(url) {
    let raw;
    let segments = null;
    if (typeof url === 'string') raw = url;
    else if (url && typeof url === 'object') {
        if (Array.isArray(url.path)) segments = url.path.map(String);
        raw = url.raw || '';
    }
    if (!segments) {
        let rest = String(raw || '').split('?')[0].replace(/^\{\{[^}]+\}\}/, '');
        rest = rest.replace(/^[a-z]+:\/\/[^/]+/i, '');
        segments = rest.split('/').filter(Boolean);
    }
    const params = segments.filter((s) => /^:/.test(s) || /^\{\{.+\}\}$/.test(s));
    const path = '/' + segments.join('/');
    if (params.length === 0) return { path, isRegex: false };
    const regex = '^/' + segments.map((s) => (/^:/.test(s) || /^\{\{.+\}\}$/.test(s) ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/') + '$';
    return { path: regex, isRegex: true, display: path };
}

function walkPostman(items, folder, out) {
    for (const item of items || []) {
        if (Array.isArray(item.item)) {
            walkPostman(item.item, folder ? `${folder} / ${item.name}` : item.name, out);
        } else if (item.request) {
            out.push({ item, folder });
        }
    }
    return out;
}

function fromPostman(doc, options) {
    const exchanges = [];
    const skipped = [];
    const requests = walkPostman(doc.item, '', []).slice(0, MAX_ENTRIES);
    for (const { item, folder } of requests) {
        const request = typeof item.request === 'string' ? { method: 'GET', url: item.request } : item.request;
        const method = String(request.method || 'GET').toLowerCase();
        const { path, isRegex, display } = postmanPath(request.url);
        const examples = Array.isArray(item.response) ? item.response : [];
        const example = examples.find((e) => e && e.code >= 200 && e.code < 300) || examples[0];
        if (!example && !options.include_without_examples) {
            skipped.push({ method, path: display || path, reason: 'no_example', name: item.name });
            continue;
        }
        const headers = example ? headersObject(example.header) : { 'content-type': 'application/json' };
        exchanges.push({
            method,
            url: path,
            isRegex,
            status: example ? example.code || 200 : 200,
            responseHeaders: headers,
            responseBody: example ? example.body || '' : '{}',
            truncated: false,
            summary: [folder, item.name].filter(Boolean).join(' / ') || null
        });
    }
    return { exchanges, skipped, examined: requests.length };
}

function shellWords(text) {
    const words = [];
    let current = '';
    let quote = null;
    let any = false;
    const input = String(text).replace(/\\\r?\n/g, ' ');
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            if (ch === quote) quote = null;
            else if (ch === '\\' && quote === '"' && i + 1 < input.length) current += input[++i];
            else current += ch;
        } else if (ch === "'" || ch === '"') {
            quote = ch;
            any = true;
        } else if (/\s/.test(ch)) {
            if (current || any) words.push(current);
            current = '';
            any = false;
        } else if (ch === '\\' && i + 1 < input.length) {
            current += input[++i];
        } else {
            current += ch;
        }
    }
    if (quote) throw new TrafficImportError('The curl command has an unclosed quote');
    if (current || any) words.push(current);
    return words;
}

function parseCurl(text) {
    const words = shellWords(text);
    if (!words.length || words[0] !== 'curl') throw new TrafficImportError('This is not a curl command');
    let method = null;
    let url = null;
    let body = null;
    const headers = {};
    const takes = new Set(['-X', '--request', '-H', '--header', '-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode', '--json', '-u', '--user', '-b', '--cookie', '-A', '--user-agent', '-e', '--referer', '-o', '--output', '-m', '--max-time', '--connect-timeout', '-F', '--form', '--url']);
    for (let i = 1; i < words.length; i++) {
        const word = words[i];
        const next = () => words[++i];
        if (word === '-X' || word === '--request') method = next();
        else if (word === '-H' || word === '--header') {
            const header = next() || '';
            const cut = header.indexOf(':');
            if (cut > 0) headers[header.slice(0, cut).trim().toLowerCase()] = header.slice(cut + 1).trim();
        } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode'].includes(word)) {
            body = body ? `${body}&${next()}` : next();
        } else if (word === '--json') {
            body = next();
            headers['content-type'] = headers['content-type'] || 'application/json';
        } else if (word === '--url') url = next();
        else if (takes.has(word)) next();
        else if (word === '-I' || word === '--head') method = method || 'HEAD';
        else if (!word.startsWith('-') && !url) url = word;
    }
    if (!url) throw new TrafficImportError('The curl command has no URL');
    return { method: String(method || (body ? 'POST' : 'GET')).toUpperCase(), url, headers, body };
}

function fromCurl(text, options) {
    const request = parseCurl(text);
    const response = options.response === undefined ? '{}' : typeof options.response === 'string' ? options.response : JSON.stringify(options.response);
    return {
        exchanges: [{
            method: request.method.toLowerCase(),
            url: pathOf(request.url),
            status: options.status || 200,
            responseHeaders: { 'content-type': /^\s*[[{]/.test(response) ? 'application/json' : 'text/plain' },
            responseBody: response,
            truncated: false,
            summary: `From curl ${request.method} ${pathOf(request.url)}`,
            requestBody: request.body,
            requestHeaders: request.headers
        }],
        skipped: [],
        examined: 1,
        request
    };
}

async function ensureTag(name) {
    if (!name) return;
    try {
        await sqliteService.getOrCreateTag(name, '#0ea5e9');
    } catch {
        return;
    }
}

async function importTraffic(content, options = {}) {
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    if (!text || !text.trim()) throw new TrafficImportError('Nothing to import: content is empty');
    const format = options.format && options.format !== 'auto' ? options.format : detectFormat(text);
    if (!FORMATS.includes(format)) {
        throw new TrafficImportError('Could not tell the format: expected a HAR file, a Postman collection (v2.x) or a curl command');
    }
    let parsed;
    if (format === 'curl') parsed = fromCurl(text, options);
    else {
        const doc = parseJson(text);
        if (!doc) throw new TrafficImportError(`This ${format === 'har' ? 'HAR' : 'Postman collection'} is not valid JSON`);
        parsed = format === 'har' ? fromHar(doc, options) : fromPostman(doc, options);
    }

    const tag = options.tag === undefined ? `imported-${format}` : options.tag;
    const tags = tag ? [String(tag)] : [];
    const results = [];
    const counts = { created: 0, updated: 0, skipped: 0 };

    for (const skip of parsed.skipped) {
        results.push({ action: 'skipped', ...skip });
        counts.skipped++;
    }
    if (!options.dry_run) await ensureTag(tags[0]);

    for (const exchange of parsed.exchanges) {
        const translated = recordingService.intercambioAPayload(exchange, {
            tag: false,
            tags,
            activo: options.activate !== false,
            summary: exchange.summary || `Imported from ${format.toUpperCase()}: ${exchange.method.toUpperCase()} ${exchange.url}`
        });
        if (!translated.ok) {
            results.push({ action: 'skipped', method: exchange.method, path: exchange.url, reason: translated.reason });
            counts.skipped++;
            continue;
        }
        const payload = translated.payload;
        if (exchange.isRegex) {
            payload.isRegex = true;
            payload.ruta = exchange.url;
        }
        if (exchange.requestBody) payload.requestBodyExample = exchange.requestBody;
        const preview = { method: payload.tipo, path: payload.ruta, status: payload.codigo, response_type: payload.tiporespuesta, is_regex: !!payload.isRegex };
        if (options.dry_run) {
            results.push({ action: 'would_import', ...preview });
            continue;
        }
        try {
            const existing = (await routesService.listRoutes({})).find((r) =>
                r.tiporespuesta !== 'proxy' && r.ruta === payload.ruta && String(r.tipo).toLowerCase() === payload.tipo);
            if (existing && options.mode === 'skip') {
                results.push({ action: 'skipped', reason: 'exists', id: existing.id, ...preview });
                counts.skipped++;
            } else if (existing) {
                await routesService.updateRoute(existing.id, { ...payload, activo: existing.activo === 1 ? true : payload.activo }, { file: 'keep' });
                results.push({ action: 'updated', id: existing.id, ...preview });
                counts.updated++;
            } else {
                const id = await routesService.createRoute(payload);
                results.push({ action: 'created', id, ...preview });
                counts.created++;
            }
        } catch (e) {
            results.push({ action: 'skipped', reason: e.message, ...preview });
            counts.skipped++;
        }
    }

    return {
        format,
        dry_run: !!options.dry_run,
        examined: parsed.examined,
        ...counts,
        would_import: options.dry_run ? results.filter((r) => r.action === 'would_import').length : undefined,
        request: format === 'curl' ? parsed.request : undefined,
        results
    };
}

module.exports = { FORMATS, TrafficImportError, detectFormat, importTraffic, parseCurl, postmanPath };
