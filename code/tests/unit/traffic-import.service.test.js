const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MOCK_SERVER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-traffic-'));

jest.mock('../../middlewares/proxy.middleware', () => ({
    configureProxy: jest.fn(),
    reloadProxyConfigs: jest.fn().mockResolvedValue(undefined)
}));

const sqlite = require('../../services/sqlite.service');
const routesService = require('../../services/routes.service');
const traffic = require('../../services/traffic-import.service');

const entrada = (method, url, status, mime, text, extra = {}) => ({
    request: { method, url, headers: [] },
    response: { status, headers: [{ name: 'Content-Type', value: mime }], content: { mimeType: mime, text, ...extra } }
});

const HAR = JSON.stringify({
    log: {
        entries: [
            entrada('GET', 'https://api.example.com/v1/orders?page=1', 200, 'application/json', '[{"id":1}]'),
            entrada('GET', 'https://api.example.com/v1/orders?page=2', 200, 'application/json', '[{"id":2}]'),
            entrada('POST', 'https://api.example.com/v1/orders', 201, 'application/json', '{"id":3}'),
            entrada('GET', 'https://api.example.com/static/app.js', 200, 'application/javascript', 'console.log(1)'),
            entrada('GET', 'https://cdn.other.com/v1/logo', 200, 'application/json', '{}'),
            entrada('GET', 'https://api.example.com/v1/avatar', 200, 'image/png', 'iVBORw0K', { encoding: 'base64' }),
            entrada('GET', 'https://api.example.com/v1/blob', 200, 'application/octet-stream', Buffer.from([137, 80, 0, 1]).toString('base64'), { encoding: 'base64' })
        ]
    }
});

const POSTMAN = JSON.stringify({
    info: { _postman_id: 'x', name: 'Tienda', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: [{
        name: 'Usuarios',
        item: [
            {
                name: 'Ver usuario',
                request: { method: 'GET', url: { raw: '{{baseUrl}}/users/:id', path: ['users', ':id'] } },
                response: [
                    { name: 'no existe', code: 404, header: [{ key: 'Content-Type', value: 'application/json' }], body: '{"error":"nope"}' },
                    { name: 'ok', code: 200, header: [{ key: 'Content-Type', value: 'application/json' }], body: '{"id":7}' }
                ]
            },
            { name: 'Sin ejemplo', request: { method: 'DELETE', url: '{{baseUrl}}/users/{{id}}' } }
        ]
    }]
});

async function porRuta(ruta, tipo) {
    return (await routesService.listRoutes({})).find((r) => r.ruta === ruta && r.tipo === tipo);
}

describe('importar tráfico', () => {
    beforeAll(() => sqlite.initSql());

    describe('curl', () => {
        test('entiende comillas, saltos de línea con barra y cabeceras', () => {
            const r = traffic.parseCurl(`curl -X PUT 'https://api.example.com/v1/users/7?x=1' \\
  -H "Authorization: Bearer abc" \\
  -H 'Content-Type: application/json' \\
  --data-raw "{\\"name\\": \\"Ana O'Neil\\"}"`);
            expect(r).toEqual({
                method: 'PUT',
                url: 'https://api.example.com/v1/users/7?x=1',
                headers: { authorization: 'Bearer abc', 'content-type': 'application/json' },
                body: `{"name": "Ana O'Neil"}`
            });
        });

        test('con cuerpo y sin -X es un POST, como en curl', () => {
            expect(traffic.parseCurl('curl https://x.es/a --json \'{"a":1}\'').method).toBe('POST');
            expect(traffic.parseCurl('curl https://x.es/a').method).toBe('GET');
        });

        test('rechaza lo que no es un curl o no lleva URL', () => {
            expect(() => traffic.parseCurl('wget https://x')).toThrow(/not a curl/);
            expect(() => traffic.parseCurl('curl -H "a: b"')).toThrow(/no URL/);
            expect(() => traffic.parseCurl("curl 'https://x")).toThrow(/unclosed quote/);
        });

        test('crea el esqueleto de la ruta con la respuesta que se le da', async () => {
            const r = await traffic.importTraffic('curl https://api.example.com/v1/ping', { response: '{"pong":true}' });
            expect(r).toMatchObject({ format: 'curl', created: 1 });
            expect((await porRuta('/v1/ping', 'get')).respuesta).toContain('"pong": true');
        });
    });

    describe('Postman', () => {
        test('los parámetros :id y {{id}} se convierten en rutas regex, sin el {{baseUrl}}', () => {
            expect(traffic.postmanPath({ path: ['users', ':id'] })).toMatchObject({ path: '^/users/[^/]+$', isRegex: true });
            expect(traffic.postmanPath('{{baseUrl}}/users/{{id}}/orders')).toMatchObject({ path: '^/users/[^/]+/orders$', isRegex: true });
            expect(traffic.postmanPath('https://x.es/health')).toEqual({ path: '/health', isRegex: false });
        });

        test('usa el ejemplo 2xx y salta las peticiones sin ejemplo, diciendo por qué', async () => {
            const r = await traffic.importTraffic(POSTMAN, {});
            expect(r).toMatchObject({ format: 'postman', created: 1, skipped: 1 });
            expect(r.results.find((x) => x.action === 'skipped')).toMatchObject({ reason: 'no_example', method: 'delete' });
            const ruta = await porRuta('^/users/[^/]+$', 'get');
            expect(ruta).toMatchObject({ codigo: '200', isRegex: 1, summary: 'Usuarios / Ver usuario' });
        });
    });

    describe('HAR', () => {
        test('la previsualización no guarda nada y dice qué saltaría y por qué', async () => {
            const antes = (await routesService.listRoutes({})).length;
            const r = await traffic.importTraffic(HAR, { dry_run: true, host: 'api.example.com' });
            expect((await routesService.listRoutes({})).length).toBe(antes);
            expect(r.would_import).toBe(2);
            const motivos = r.results.filter((x) => x.action === 'skipped').map((x) => x.reason).sort();
            expect(motivos).toEqual(['binary', 'other_host', 'static', 'static']);
        });

        test('se queda con la última respuesta de cada método y ruta, sin la query', async () => {
            const r = await traffic.importTraffic(HAR, { host: 'api.example.com', tag: 'har-test' });
            expect(r).toMatchObject({ created: 2 });
            expect(JSON.parse((await porRuta('/v1/orders', 'get')).respuesta)).toEqual([{ id: 2 }]);
            expect((await porRuta('/v1/orders', 'post')).codigo).toBe('201');
            expect(JSON.parse((await porRuta('/v1/orders', 'get')).tags).map((t) => t.name)).toContain('har-test');
        });

        test('con skip respeta las rutas que ya existen', async () => {
            const r = await traffic.importTraffic(HAR, { host: 'api.example.com', mode: 'skip' });
            expect(r.created + r.updated).toBe(0);
            expect(r.results.filter((x) => x.reason === 'exists')).toHaveLength(2);
        });

        test('sin formato reconocible lo dice en vez de importar a ciegas', async () => {
            await expect(traffic.importTraffic('{"hola":1}')).rejects.toThrow(/Could not tell the format/);
        });
    });
});
