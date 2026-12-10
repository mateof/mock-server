const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const unzipper = require('unzipper');
const { XMLParser } = require('fast-xml-parser');
const sqliteService = require('./sqlite.service');
const { UPLOADS_DIR } = require('./paths');

const EXPORT_VERSION = '1.1.0';
const STRATEGIES = ['skip', 'overwrite', 'duplicate'];
const FILE_COLUMNS = ['fileName', 'filePath', 'fileMimeType'];
const LOCAL_COLUMNS = ['source_file', 'source_hash'];

const CHILDREN = [
    { key: 'conditions', table: 'conditional_responses', element: 'condition', foreignKey: 'route_id' },
    { key: 'sequence', table: 'route_sequences', element: 'step', foreignKey: 'route_id' },
    {
        key: 'fallbacks',
        table: 'proxy_fallbacks',
        element: 'fallback',
        foreignKey: 'route_id',
        nested: { key: 'conditions', table: 'proxy_fallback_conditions', element: 'condition', foreignKey: 'fallback_id' }
    },
    { key: 'graphqlOperations', table: 'graphql_operations', element: 'operation', foreignKey: 'route_id' },
    { key: 'websocketMessages', table: 'websocket_messages', element: 'wsMessage', foreignKey: 'route_id' },
    { key: 'callbacks', table: 'route_callbacks', element: 'callback', foreignKey: 'route_id' }
];

const ARRAY_ELEMENTS = new Set(['route', 'tag', 'file', 'condition', 'step', 'fallback', 'operation', 'wsMessage', 'callback']);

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

const columnCache = new Map();

async function columnsOf(table) {
    if (!columnCache.has(table)) {
        const info = await all(`PRAGMA table_info(${table})`);
        columnCache.set(table, info.map((c) => ({ name: c.name, integer: /INT/i.test(c.type || '') })));
    }
    return columnCache.get(table);
}

function storedNameOf(filePath) {
    return filePath ? path.basename(String(filePath)) : null;
}

function uploadedFileOf(route) {
    const stored = storedNameOf(route.filePath);
    if (!stored) return null;
    const full = path.join(UPLOADS_DIR, stored);
    return fs.existsSync(full) ? full : null;
}

async function childrenOf(spec, parentId) {
    const rows = await all(`SELECT * FROM ${spec.table} WHERE ${spec.foreignKey} = ? ORDER BY orden ASC, id ASC`, [parentId]);
    if (spec.nested) {
        for (const row of rows) {
            const nested = await childrenOf(spec.nested, row.id);
            if (nested.length > 0) row[spec.nested.key] = nested;
        }
    }
    return rows;
}

async function buildExport({ ids = null, includeFiles = false } = {}) {
    const routes = ids && ids.length > 0
        ? await all(`SELECT * FROM rutas WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY orden ASC`, ids)
        : await all('SELECT * FROM rutas ORDER BY orden ASC');

    for (const route of routes) {
        for (const spec of CHILDREN) {
            const rows = await childrenOf(spec, route.id);
            if (rows.length > 0) route[spec.key] = rows;
        }
    }

    const files = [];
    if (includeFiles) {
        for (const route of routes) {
            const full = uploadedFileOf(route);
            if (!full) continue;
            files.push({
                originalName: route.fileName || storedNameOf(route.filePath),
                storedName: storedNameOf(route.filePath),
                mimeType: route.fileMimeType,
                routeId: route.id,
                fullPath: full
            });
        }
    }

    const tags = await all('SELECT * FROM tags');
    return {
        version: EXPORT_VERSION,
        exportDate: new Date().toISOString(),
        routes,
        tags,
        files
    };
}

function publicFiles(files) {
    return files.map(({ fullPath, ...rest }) => rest);
}

function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function recordToXml(record, element, indent, specs) {
    const pad = ' '.repeat(indent);
    let xml = `${pad}<${element}>\n`;
    for (const [key, value] of Object.entries(record)) {
        const spec = specs.find((s) => s.key === key);
        if (spec && Array.isArray(value)) {
            if (value.length === 0) continue;
            xml += `${pad}  <${key}>\n`;
            for (const child of value) xml += recordToXml(child, spec.element, indent + 4, spec.nested ? [spec.nested] : []);
            xml += `${pad}  </${key}>\n`;
        } else if (value !== null && value !== undefined && typeof value !== 'object') {
            xml += `${pad}  <${key}>${escapeXml(value)}</${key}>\n`;
        }
    }
    return `${xml}${pad}</${element}>\n`;
}

function toXml(data) {
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += `<mockServerExport version="${EXPORT_VERSION}">\n`;
    xml += `<metadata>\n  <exportDate>${escapeXml(data.exportDate)}</exportDate>\n  <version>${EXPORT_VERSION}</version>\n</metadata>\n`;
    xml += '<routes>\n';
    for (const route of data.routes) xml += recordToXml(route, 'route', 2, CHILDREN);
    xml += '</routes>\n<tags>\n';
    for (const tag of data.tags) xml += recordToXml(tag, 'tag', 2, []);
    xml += '</tags>\n';
    if (data.files && data.files.length > 0) {
        xml += '<files>\n';
        for (const file of publicFiles(data.files)) xml += recordToXml(file, 'file', 2, []);
        xml += '</files>\n';
    }
    return `${xml}</mockServerExport>`;
}

function listOf(container, element) {
    if (!container || typeof container !== 'object') return [];
    const items = container[element];
    if (!items) return [];
    return Array.isArray(items) ? items : [items];
}

function plainRecord(node, specs) {
    const record = {};
    for (const [key, value] of Object.entries(node || {})) {
        const spec = specs.find((s) => s.key === key);
        if (spec) {
            record[key] = listOf(value, spec.element).map((child) => plainRecord(child, spec.nested ? [spec.nested] : []));
        } else if (typeof value !== 'object') {
            record[key] = value;
        }
    }
    return record;
}

function parseXml(content) {
    const parser = new XMLParser({
        ignoreAttributes: true,
        parseTagValue: false,
        trimValues: true,
        isArray: (name) => ARRAY_ELEMENTS.has(name)
    });
    const root = parser.parse(content).mockServerExport;
    if (!root) throw new Error('This XML is not a Mock Server export');
    return {
        routes: listOf(root.routes, 'route').map((r) => plainRecord(r, CHILDREN)),
        tags: listOf(root.tags, 'tag').map((t) => plainRecord(t, [])),
        files: listOf(root.files, 'file').map((f) => plainRecord(f, []))
    };
}

function parseExport(format, content) {
    if (format === 'xml') return parseXml(String(content));
    const data = JSON.parse(String(content));
    if (!data || typeof data !== 'object' || !Array.isArray(data.routes)) {
        throw new Error('This JSON is not a Mock Server export: it has no routes list');
    }
    return data;
}

function coerce(column, value) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (column.integer) {
        if (typeof value === 'boolean') return value ? 1 : 0;
        if (value === '') return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : value;
    }
    if (typeof value === 'object') return JSON.stringify(value);
    return value;
}

async function valuesFor(table, record, { skip = [] } = {}) {
    const columns = await columnsOf(table);
    const names = [];
    const values = [];
    for (const column of columns) {
        if (column.name === 'id' || skip.includes(column.name) || LOCAL_COLUMNS.includes(column.name)) continue;
        let value = record[column.name];
        if (column.name === 'criteria' && value === undefined) value = record.criterio;
        const coerced = coerce(column, value);
        if (coerced === undefined) continue;
        names.push(column.name);
        values.push(coerced);
    }
    return { names, values };
}

async function insert(table, record, fixed = {}, options = {}) {
    const { names, values } = await valuesFor(table, { ...record, ...fixed }, options);
    const result = await run(
        `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        values
    );
    return result.lastID;
}

async function deleteChildren(routeId) {
    return deleteRouteChildren(routeId);
}

async function deleteRouteChildren(routeId) {
    for (const spec of CHILDREN) {
        if (spec.nested) {
            await run(
                `DELETE FROM ${spec.nested.table} WHERE ${spec.nested.foreignKey} IN (SELECT id FROM ${spec.table} WHERE ${spec.foreignKey} = ?)`,
                [routeId]
            );
        }
        await run(`DELETE FROM ${spec.table} WHERE ${spec.foreignKey} = ?`, [routeId]);
    }
}

async function insertChildren(routeId, route, results) {
    for (const spec of CHILDREN) {
        for (const child of route[spec.key] || []) {
            const childId = await insert(spec.table, child, { [spec.foreignKey]: routeId });
            results.children[spec.key] = (results.children[spec.key] || 0) + 1;
            if (!spec.nested) continue;
            for (const nested of child[spec.nested.key] || []) {
                await insert(spec.nested.table, nested, { [spec.nested.foreignKey]: childId });
            }
        }
    }
}

function newStoredName(originalName) {
    return `${Date.now()}-${crypto.randomInt(1e9)}${path.extname(String(originalName || ''))}`;
}

async function importData(data, { conflictStrategy = 'skip', readFile = null, reloadProxy = true } = {}) {
    const strategy = STRATEGIES.includes(conflictStrategy) ? conflictStrategy : 'skip';
    const results = {
        routes: { imported: 0, skipped: 0, updated: 0 },
        tags: { imported: 0, skipped: 0 },
        children: {},
        files: { imported: 0, skipped: 0 },
        ids: []
    };
    const receivers = {};

    for (const tag of data.tags || []) {
        if (!tag || !tag.name) continue;
        const existing = await get('SELECT id FROM tags WHERE name = ? COLLATE NOCASE', [tag.name]);
        if (existing) {
            results.tags.skipped++;
            continue;
        }
        await run('INSERT INTO tags (id, name, color) VALUES (?, ?, ?)', [tag.id || crypto.randomUUID(), tag.name, tag.color || '#6366f1']);
        results.tags.imported++;
    }

    let maxOrder = (await get('SELECT MAX(orden) AS maxOrder FROM rutas'))?.maxOrder || 0;

    for (const route of data.routes || []) {
        if (!route || !route.ruta || !route.tipo) continue;
        const existing = await get('SELECT id FROM rutas WHERE ruta = ? AND tipo = ?', [route.ruta, route.tipo]);
        let routeId;

        if (existing && strategy === 'skip') {
            results.routes.skipped++;
            continue;
        }

        if (existing && strategy === 'overwrite') {
            const { names, values } = await valuesFor('rutas', route, { skip: ['orden', ...FILE_COLUMNS] });
            await run(`UPDATE rutas SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, [...values, existing.id]);
            await deleteChildren(existing.id);
            routeId = existing.id;
            results.routes.updated++;
        } else {
            maxOrder++;
            const ruta = existing ? `${route.ruta}_imported_${Date.now()}` : route.ruta;
            routeId = await insert('rutas', route, { ruta, orden: maxOrder }, { skip: FILE_COLUMNS });
            results.routes.imported++;
        }

        await insertChildren(routeId, route, results);
        receivers[route.id] = routeId;
        results.ids.push(routeId);
    }

    for (const file of data.files || []) {
        const routeId = receivers[file.routeId];
        const content = routeId && readFile ? await readFile(file.storedName) : null;
        if (!content) {
            results.files.skipped++;
            continue;
        }
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
        const stored = newStoredName(file.originalName || file.storedName);
        fs.writeFileSync(path.join(UPLOADS_DIR, stored), content);
        await run('UPDATE rutas SET fileName = ?, filePath = ?, fileMimeType = ? WHERE id = ?', [
            file.originalName || file.storedName,
            stored,
            file.mimeType || null,
            routeId
        ]);
        results.files.imported++;
    }

    results.conditions = { imported: results.children.conditions || 0 };

    if (reloadProxy && (results.routes.imported > 0 || results.routes.updated > 0)) {
        await require('../middlewares/proxy.middleware').reloadProxyConfigs();
    }

    return results;
}

async function readZip(buffer) {
    const directory = await unzipper.Open.buffer(buffer);
    const find = (name) => directory.files.find((f) => f.path === name);
    const manifestFile = find('manifest.json');
    if (!manifestFile) throw new Error('Invalid export file: manifest.json not found');
    const manifest = JSON.parse((await manifestFile.buffer()).toString());
    const format = manifest.format === 'xml' ? 'xml' : 'json';
    const dataFile = find(format === 'xml' ? 'data.xml' : 'data.json');
    if (!dataFile) throw new Error(`Invalid export file: data.${format} not found`);
    const data = parseExport(format, (await dataFile.buffer()).toString());
    const readFile = async (storedName) => {
        const entry = storedName && find(`uploads/${path.basename(storedName)}`);
        return entry ? entry.buffer() : null;
    };
    return { manifest, data, readFile };
}

async function importZip(buffer, { conflictStrategy, importFiles = true } = {}) {
    const { data, readFile } = await readZip(buffer);
    return importData(data, { conflictStrategy, readFile: importFiles ? readFile : null });
}

function manifestFor(data, format, includeFiles) {
    return {
        version: EXPORT_VERSION,
        format,
        exportDate: data.exportDate,
        routesCount: data.routes.length,
        tagsCount: data.tags.length,
        filesIncluded: includeFiles,
        filesCount: data.files.length
    };
}

module.exports = {
    CHILDREN,
    EXPORT_VERSION,
    deleteRouteChildren,
    buildExport,
    importData,
    importZip,
    manifestFor,
    parseExport,
    publicFiles,
    readZip,
    toXml
};
