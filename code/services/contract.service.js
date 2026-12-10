const crypto = require('crypto');
const yaml = require('js-yaml');
const SwaggerParser = require('@apidevtools/swagger-parser');
const Ajv = require('ajv').default;
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats').default;
const sqliteService = require('./sqlite.service');

const MODES = ['off', 'report', 'enforce'];
const SKIP_HEADER = 'x-mock-contract';
const RESULT_HEADER = 'X-Mock-Contract';
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const OPENAPI_FORMATS = ['int32', 'int64', 'float', 'double', 'byte', 'binary', 'password'];
const MAX_VIOLATIONS = 20;

let compiled = [];

class ContractError extends Error {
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

function get(sql, params = []) {
    return new Promise((resolve, reject) => db().get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
}

function run(sql, params = []) {
    return new Promise((resolve, reject) => db().run(sql, params, function (err) {
        if (err) reject(err);
        else resolve(this);
    }));
}

function parseDocument(content) {
    const text = String(content || '').trim();
    if (!text) throw new ContractError('The contract is empty');
    let doc;
    try {
        doc = text.startsWith('{') ? JSON.parse(text) : yaml.load(text);
    } catch (e) {
        throw new ContractError(`The contract is neither valid JSON nor valid YAML: ${e.message}`);
    }
    if (!doc || typeof doc !== 'object' || (!doc.openapi && !doc.swagger)) {
        throw new ContractError('This is not an OpenAPI or Swagger document: it has no "openapi" or "swagger" field');
    }
    if (!doc.paths || typeof doc.paths !== 'object') {
        throw new ContractError('The contract has no paths');
    }
    return doc;
}

function versionOf(doc) {
    if (doc.swagger) return { family: 'swagger2', label: `Swagger ${doc.swagger}` };
    const label = `OpenAPI ${doc.openapi}`;
    return { family: String(doc.openapi).startsWith('3.1') ? 'openapi31' : 'openapi30', label };
}

function basePathOf(doc, explicit) {
    if (explicit !== undefined && explicit !== null) return normalizeBase(explicit);
    if (doc.swagger) return normalizeBase(doc.basePath || '');
    const server = Array.isArray(doc.servers) && doc.servers[0] && doc.servers[0].url;
    if (!server) return '';
    try {
        return normalizeBase(new URL(server.replace(/\{[^}]+\}/g, 'x'), 'http://placeholder').pathname);
    } catch {
        return '';
    }
}

function normalizeBase(value) {
    const text = String(value || '').trim().replace(/\/+$/, '');
    if (!text || text === '/') return '';
    return text.startsWith('/') ? text : `/${text}`;
}

function convertOpenApi30(node) {
    if (Array.isArray(node)) {
        node.forEach(convertOpenApi30);
        return node;
    }
    if (!node || typeof node !== 'object') return node;
    if (node.nullable === true && typeof node.type === 'string') {
        node.type = [node.type, 'null'];
        if (Array.isArray(node.enum) && !node.enum.includes(null)) node.enum = [...node.enum, null];
    }
    if (node.exclusiveMinimum === true && typeof node.minimum === 'number') {
        node.exclusiveMinimum = node.minimum;
        delete node.minimum;
    } else if (node.exclusiveMinimum === false) {
        delete node.exclusiveMinimum;
    }
    if (node.exclusiveMaximum === true && typeof node.maximum === 'number') {
        node.exclusiveMaximum = node.maximum;
        delete node.maximum;
    } else if (node.exclusiveMaximum === false) {
        delete node.exclusiveMaximum;
    }
    for (const value of Object.values(node)) convertOpenApi30(value);
    return node;
}

function pointer(segments) {
    return '#' + segments.map((s) => '/' + encodeURIComponent(String(s).replace(/~/g, '~0').replace(/\//g, '~1'))).join('');
}

function resolve(doc, value, seen = new Set()) {
    if (!value || typeof value !== 'object' || typeof value.$ref !== 'string') return value;
    const ref = value.$ref;
    if (!ref.startsWith('#/') || seen.has(ref)) return value;
    seen.add(ref);
    const target = ref.slice(2).split('/').reduce((acc, part) => {
        const key = decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~');
        return acc && typeof acc === 'object' ? acc[key] : undefined;
    }, doc);
    return target === undefined ? value : resolve(doc, target, seen);
}

function newAjv(family, options) {
    const Engine = family === 'openapi31' ? Ajv2020 : Ajv;
    const ajv = new Engine({ strict: false, allErrors: true, logger: false, validateFormats: true, ...options });
    addFormats(ajv);
    for (const format of OPENAPI_FORMATS) ajv.addFormat(format, true);
    return ajv;
}

function templateRegex(template) {
    const names = [];
    const source = template
        .split(/(\{[^}]+\})/)
        .map((part) => {
            const match = /^\{([^}]+)\}$/.exec(part);
            if (match) {
                names.push(match[1]);
                return '([^/]+)';
            }
            return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('');
    return { regex: new RegExp(`^${source}/?$`), names };
}

function locationOf(raw, segments) {
    if (raw && typeof raw.$ref === 'string' && raw.$ref.startsWith('#/')) {
        return raw.$ref.slice(2).split('/').map((part) => decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~'));
    }
    return segments;
}

function jsonMediaOf(content) {
    if (!content || typeof content !== 'object') return null;
    const types = Object.keys(content);
    const json = types.find((t) => /^application\/(.+\+)?json/i.test(t)) || (types.includes('*/*') ? '*/*' : null);
    return json ? { type: json, media: content[json] } : null;
}

function compileContract(row) {
    const raw = parseDocument(row.source);
    const { family, label } = versionOf(raw);
    const doc = family === 'openapi30' || family === 'swagger2' ? convertOpenApi30(JSON.parse(JSON.stringify(raw))) : raw;
    const bodyAjv = newAjv(family, {});
    const paramAjv = newAjv(family, { coerceTypes: 'array' });
    bodyAjv.addSchema(doc, 'spec');
    paramAjv.addSchema(doc, 'spec');
    const validators = new Map();
    const validatorFor = (ajv, segments) => {
        const key = `${ajv === paramAjv ? 'p' : 'b'}${pointer(segments)}`;
        if (!validators.has(key)) validators.set(key, ajv.compile({ $ref: `spec${pointer(segments)}` }));
        return validators.get(key);
    };

    const operations = [];
    for (const [template, rawItem] of Object.entries(doc.paths || {})) {
        const item = resolve(doc, rawItem);
        if (!item || typeof item !== 'object') continue;
        for (const method of HTTP_METHODS) {
            if (!item[method]) continue;
            const operation = resolve(doc, item[method]);
            const { regex, names } = templateRegex(template);
            operations.push({
                method,
                template,
                regex,
                names,
                literal: names.length === 0,
                specificity: template.replace(/\{[^}]+\}/g, '').length,
                operationId: operation.operationId || null,
                pathSegments: ['paths', template],
                itemParameters: (item.parameters || []).map((p, i) => ({ value: p, segments: ['paths', template, 'parameters', i] })),
                parameters: (operation.parameters || []).map((p, i) => ({ value: p, segments: ['paths', template, method, 'parameters', i] })),
                operation
            });
        }
    }
    operations.sort((a, b) => Number(b.literal) - Number(a.literal) || b.specificity - a.specificity);

    return {
        id: row.id,
        name: row.name,
        mode: MODES.includes(row.mode) ? row.mode : 'report',
        validateResponses: row.validate_responses !== 0,
        basePath: basePathOf(raw, row.base_path),
        family,
        label,
        title: (raw.info && raw.info.title) || row.name,
        version: (raw.info && raw.info.version) || null,
        doc,
        operations,
        validatorFor,
        bodyAjv,
        paramAjv
    };
}

function relativePath(contract, path) {
    if (!contract.basePath) return path;
    if (path === contract.basePath) return '/';
    return path.startsWith(`${contract.basePath}/`) ? path.slice(contract.basePath.length) : null;
}

function findOperation(method, path) {
    const verb = String(method || '').toLowerCase();
    for (const contract of compiled) {
        if (contract.mode === 'off') continue;
        const relative = relativePath(contract, path);
        if (relative === null) continue;
        for (const op of contract.operations) {
            if (op.method !== verb) continue;
            const match = op.regex.exec(relative);
            if (!match) continue;
            const params = {};
            op.names.forEach((name, i) => {
                try {
                    params[name] = decodeURIComponent(match[i + 1]);
                } catch {
                    params[name] = match[i + 1];
                }
            });
            return { contract, op, params };
        }
    }
    return null;
}

function describeErrors(where, errors) {
    return (errors || []).map((e) => ({
        where,
        path: e.instancePath || '',
        message: e.message + (e.params && e.params.additionalProperty ? ` (${e.params.additionalProperty})` : '')
            + (e.params && e.params.allowedValues ? `: ${e.params.allowedValues.join(', ')}` : '')
    }));
}

function parametersOf(contract, op) {
    const byKey = new Map();
    for (const entry of [...op.itemParameters, ...op.parameters]) {
        const value = resolve(contract.doc, entry.value);
        if (!value || !value.name || !value.in) continue;
        byKey.set(`${value.in}:${value.name}`, { value, segments: locationOf(entry.value, entry.segments) });
    }
    return Array.from(byKey.values());
}

function schemaSegmentsOf(contract, param) {
    const { value, segments } = param;
    if (value.schema) return [...segments, 'schema'];
    if (contract.family === 'swagger2' && value.type) return segments;
    return null;
}

function headerValue(headers, name) {
    const value = headers[String(name).toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
}

function validateRequest(match, request) {
    const { contract, op, params } = match;
    const violations = [];
    const query = request.query || {};
    const headers = request.headers || {};
    let requestBody = null;

    for (const param of parametersOf(contract, op)) {
        const { value } = param;
        if (value.in === 'body') {
            requestBody = { swagger: true, param };
            continue;
        }
        if (value.in === 'formData' || value.in === 'cookie') continue;
        const source = value.in === 'path' ? params : value.in === 'query' ? query : value.in === 'header' ? null : undefined;
        if (source === undefined) continue;
        const present = value.in === 'header' ? headerValue(headers, value.name) : source[value.name];
        if (present === undefined || present === '') {
            if (value.required || value.in === 'path') {
                violations.push({ where: value.in, path: value.name, message: `required ${value.in} parameter "${value.name}" is missing` });
            }
            continue;
        }
        const segments = schemaSegmentsOf(contract, param);
        if (!segments) continue;
        const holder = { v: present };
        const validate = contract.validatorFor(contract.paramAjv, segments);
        if (!validate(holder.v)) {
            violations.push(...describeErrors(`${value.in} ${value.name}`, validate.errors));
        }
    }

    const body = request.body;
    const hasBody = body !== undefined && body !== null && !(typeof body === 'object' && Object.keys(body).length === 0 && !request.rawBody);
    if (contract.family === 'swagger2') {
        if (requestBody) {
            const { value, segments } = requestBody.param;
            if (!hasBody && value.required) violations.push({ where: 'body', path: '', message: 'the request body is required' });
            if (hasBody && value.schema) {
                const validate = contract.validatorFor(contract.bodyAjv, [...segments, 'schema']);
                if (!validate(body)) violations.push(...describeErrors('body', validate.errors));
            }
        }
    } else if (op.operation.requestBody) {
        const spec = resolve(contract.doc, op.operation.requestBody);
        if (!hasBody && spec.required) violations.push({ where: 'body', path: '', message: 'the request body is required' });
        const declared = spec.content ? Object.keys(spec.content) : [];
        const contentType = String(headerValue(headers, 'content-type') || '').split(';')[0].trim().toLowerCase();
        if (hasBody && declared.length > 0 && contentType && !declared.some((t) => t === '*/*' || t.toLowerCase() === contentType || (t.endsWith('/*') && contentType.startsWith(t.slice(0, -1))))) {
            violations.push({ where: 'header content-type', path: '', message: `content type ${contentType} is not one of ${declared.join(', ')}` });
        } else if (hasBody) {
            const json = jsonMediaOf(spec.content);
            if (json && json.media && json.media.schema && /json/i.test(contentType || json.type)) {
                const base = locationOf(op.operation.requestBody, [...op.pathSegments, op.method, 'requestBody']);
                const validate = contract.validatorFor(contract.bodyAjv, [...base, 'content', json.type, 'schema']);
                if (!validate(body)) violations.push(...describeErrors('body', validate.errors));
            }
        }
    }

    return violations.slice(0, MAX_VIOLATIONS);
}

function responseFor(operation, status) {
    const responses = operation.responses || {};
    const code = String(status);
    if (responses[code]) return { key: code, value: responses[code] };
    const family = `${code[0]}XX`;
    const wildcard = Object.keys(responses).find((k) => k.toUpperCase() === family);
    if (wildcard) return { key: wildcard, value: responses[wildcard] };
    if (responses.default) return { key: 'default', value: responses.default };
    return null;
}

function validateResponse(match, { status, contentType, body }) {
    const { contract, op } = match;
    const found = responseFor(op.operation, status);
    if (!found) {
        const declared = Object.keys(op.operation.responses || {}).join(', ') || 'none';
        return [{ where: 'response status', path: '', message: `status ${status} is not declared (declared: ${declared})` }];
    }
    const response = resolve(contract.doc, found.value);
    const base = locationOf(found.value, [...op.pathSegments, op.method, 'responses', found.key]);
    let validate = null;
    if (contract.family === 'swagger2') {
        if (response.schema) validate = contract.validatorFor(contract.bodyAjv, [...base, 'schema']);
    } else {
        const json = jsonMediaOf(response.content);
        if (json && json.media && json.media.schema) {
            validate = contract.validatorFor(contract.bodyAjv, [...base, 'content', json.type, 'schema']);
        }
    }
    if (!validate || !/json/i.test(contentType || 'application/json')) return [];
    let parsed = body;
    if (typeof body === 'string') {
        try {
            parsed = body.trim() === '' ? null : JSON.parse(body);
        } catch {
            return [{ where: 'response body', path: '', message: 'the body is not valid JSON' }];
        }
    }
    if (validate(parsed)) return [];
    return describeErrors('response body', validate.errors).slice(0, MAX_VIOLATIONS);
}

function skippedByRequest(req) {
    const value = headerValue(req.headers || {}, SKIP_HEADER);
    return value !== undefined && /^(off|skip|false|0)$/i.test(String(value).trim());
}

function checkRequest(req, { route } = {}) {
    if (compiled.length === 0) return null;
    if (route && route.contract_validation === 'off') return null;
    if (skippedByRequest(req)) return null;
    const path = String(req.originalUrl || req.url || '').split('?')[0];
    const match = findOperation(req.method, path);
    if (!match) return null;
    const violations = validateRequest(match, req);
    return {
        match,
        contract: match.contract.name,
        contractId: match.contract.id,
        operation: `${match.op.method.toUpperCase()} ${match.op.template}`,
        operationId: match.op.operationId,
        mode: match.contract.mode,
        violations,
        blocked: match.contract.mode === 'enforce' && violations.length > 0
    };
}

function checkResponse(check, response) {
    if (!check || !check.match.contract.validateResponses) return [];
    return validateResponse(check.match, response);
}

function headerSummary(requestViolations, responseViolations) {
    const parts = [];
    if (requestViolations) parts.push(`request=${requestViolations}`);
    if (responseViolations) parts.push(`response=${responseViolations}`);
    return parts.length ? parts.join(', ') : 'ok';
}

function blockedBody(check) {
    return {
        error: 'The request does not match the contract',
        code: 'contract_violation',
        contract: check.contract,
        operation: check.operation,
        violations: check.violations
    };
}

function toView(row, contract) {
    return {
        id: row.id,
        name: row.name,
        mode: row.mode,
        validate_responses: row.validate_responses !== 0,
        base_path: contract ? contract.basePath : row.base_path || '',
        title: contract ? contract.title : null,
        version: contract ? contract.version : null,
        format: contract ? contract.label : null,
        operations: contract ? contract.operations.length : 0,
        error: contract ? null : row.error || null,
        created_at: row.created_at,
        updated_at: row.updated_at
    };
}

async function reload() {
    const rows = await all('SELECT * FROM contracts ORDER BY created_at ASC');
    const next = [];
    for (const row of rows) {
        try {
            next.push(compileContract(row));
        } catch (e) {
            console.error(`[CONTRACT] ${row.name} could not be loaded: ${e.message}`);
        }
    }
    compiled = next;
    return compiled.length;
}

async function list() {
    const rows = await all('SELECT * FROM contracts ORDER BY created_at ASC');
    return rows.map((row) => {
        const contract = compiled.find((c) => c.id === row.id);
        if (contract) return toView(row, contract);
        try {
            return toView(row, compileContract(row));
        } catch (e) {
            return toView({ ...row, error: e.message }, null);
        }
    });
}

async function getRow(id) {
    const row = await get('SELECT * FROM contracts WHERE id = ?', [String(id)]);
    if (!row) {
        const error = new Error(`Contract ${id} not found`);
        error.code = 'not_found';
        throw error;
    }
    return row;
}

async function bundled(content) {
    const doc = parseDocument(content);
    try {
        await SwaggerParser.validate(JSON.parse(JSON.stringify(doc)));
    } catch (e) {
        throw new ContractError(`The contract is not a valid OpenAPI document: ${e.message}`);
    }
    return JSON.stringify(await SwaggerParser.bundle(doc));
}

async function create({ name, content, mode = 'report', base_path = '', validate_responses = true }) {
    if (!MODES.includes(mode)) throw new ContractError(`mode must be one of ${MODES.join(', ')}`);
    const source = await bundled(content);
    const doc = JSON.parse(source);
    const now = new Date().toISOString();
    const row = {
        id: crypto.randomUUID(),
        name: String(name || (doc.info && doc.info.title) || 'Contract').slice(0, 200),
        source,
        mode,
        base_path: base_path === undefined || base_path === null || base_path === '' ? null : normalizeBase(base_path),
        validate_responses: validate_responses === false ? 0 : 1,
        created_at: now,
        updated_at: now
    };
    compileContract(row);
    await run(
        'INSERT INTO contracts (id, name, source, mode, base_path, validate_responses, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        [row.id, row.name, row.source, row.mode, row.base_path, row.validate_responses, row.created_at, row.updated_at]
    );
    await reload();
    return (await list()).find((c) => c.id === row.id);
}

async function update(id, changes = {}) {
    const row = await getRow(id);
    if (changes.mode !== undefined && !MODES.includes(changes.mode)) {
        throw new ContractError(`mode must be one of ${MODES.join(', ')}`);
    }
    const next = {
        ...row,
        name: changes.name !== undefined ? String(changes.name).slice(0, 200) : row.name,
        mode: changes.mode !== undefined ? changes.mode : row.mode,
        base_path: changes.base_path !== undefined ? (changes.base_path === null || changes.base_path === '' ? null : normalizeBase(changes.base_path)) : row.base_path,
        validate_responses: changes.validate_responses !== undefined ? (changes.validate_responses ? 1 : 0) : row.validate_responses,
        source: changes.content !== undefined ? await bundled(changes.content) : row.source,
        updated_at: new Date().toISOString()
    };
    compileContract(next);
    await run(
        'UPDATE contracts SET name = ?, source = ?, mode = ?, base_path = ?, validate_responses = ?, updated_at = ? WHERE id = ?',
        [next.name, next.source, next.mode, next.base_path, next.validate_responses, next.updated_at, row.id]
    );
    await reload();
    return (await list()).find((c) => c.id === row.id);
}

async function remove(id) {
    const row = await getRow(id);
    await run('DELETE FROM contracts WHERE id = ?', [row.id]);
    await reload();
    return { deleted: true, id: row.id };
}

async function getSource(id) {
    const row = await getRow(id);
    return { id: row.id, name: row.name, document: JSON.parse(row.source) };
}

function dryRun({ method, path, headers = {}, query = {}, body, status, response, response_content_type } = {}) {
    if (!method || !path) throw new ContractError('method and path are required');
    const lowered = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (body !== undefined && !lowered['content-type']) lowered['content-type'] = 'application/json';
    const check = checkRequest({ method, originalUrl: path, headers: lowered, query, body, rawBody: body === undefined ? undefined : Buffer.from('x') });
    if (!check) return { matched: false, message: 'No active contract describes this operation' };
    const result = {
        matched: true,
        contract: check.contract,
        operation: check.operation,
        operation_id: check.operationId,
        mode: check.mode,
        request: { valid: check.violations.length === 0, violations: check.violations },
        would_block: check.blocked
    };
    if (status !== undefined) {
        const violations = validateResponse(check.match, { status, contentType: response_content_type || 'application/json', body: response });
        result.response = { valid: violations.length === 0, violations };
    }
    return result;
}

module.exports = {
    ContractError,
    MODES,
    RESULT_HEADER,
    SKIP_HEADER,
    blockedBody,
    checkRequest,
    checkResponse,
    create,
    dryRun,
    getSource,
    headerSummary,
    list,
    reload,
    remove,
    update
};
