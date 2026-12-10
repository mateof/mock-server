const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

process.env.MOCK_SERVER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-callback-'));

jest.mock('../../services/environment.service', () => ({
    tieneVariables: (t) => typeof t === 'string' && t.includes('${'),
    sustituir: (t) => ({ texto: t.replace(/\$\{APP_URL\}/g, global.__appUrl), indefinidas: [] }),
    activo: () => ({ name: 'test', vars: {} })
}));

const sqlite = require('../../services/sqlite.service');
const callbacks = require('../../services/callback.service');

function receptor() {
    const recibidas = [];
    let respuestas = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
            recibidas.push({ method: req.method, url: req.url, headers: req.headers, body });
            const status = respuestas.length ? respuestas.shift() : 200;
            res.writeHead(status).end('{"ack":true}');
        });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
        server,
        url: `http://127.0.0.1:${server.address().port}`,
        recibidas,
        responder: (lista) => { respuestas = lista; }
    })));
}

const esperar = (cond, ms = 3000) => new Promise((resolve, reject) => {
    const inicio = Date.now();
    const mirar = () => {
        if (cond()) return resolve();
        if (Date.now() - inicio > ms) return reject(new Error('timeout'));
        setTimeout(mirar, 20);
    };
    mirar();
});

const peticion = (body) => ({ method: 'POST', path: '/payments', originalUrl: '/payments?x=1', query: { x: '1' }, headers: { 'x-tenant': 'acme' }, body });

describe('callback.service: llamadas que la ruta hace después de responder', () => {
    let app;
    let rutaId = 0;

    beforeAll(async () => {
        await sqlite.initSql();
        await require('../../services/sandbox.service').ready();
        app = await receptor();
        global.__appUrl = app.url;
    });
    afterAll(() => app.server.close());
    beforeEach(() => {
        rutaId++;
        app.recibidas.length = 0;
    });

    test('rechaza lo que no puede enviarse, diciendo cuál y por qué', async () => {
        await expect(callbacks.save(rutaId, [{ url: 'ftp://x' }])).rejects.toThrow(/Callback 1: url must start with http/);
        await expect(callbacks.save(rutaId, [{ url: 'http://x', method: 'TRACE' }])).rejects.toThrow(/method must be one of/);
        await expect(callbacks.save(rutaId, [{ url: 'http://x', when: 'body.a >' }])).rejects.toThrow(/when:/);
    });

    test('envía con la petición y la respuesta en la plantilla, y las variables del entorno en la URL', async () => {
        await callbacks.save(rutaId, [{
            url: '${APP_URL}/hooks/{{params.kind}}',
            headers: [{ name: 'X-Tenant', value: '{{headers.x-tenant}}' }],
            body: '{"paymentId": {{response.body.id}}, "amount": {{body.amount}}, "status": "CONFIRMED"}'
        }]);
        await callbacks.schedule({
            routeId: rutaId,
            req: peticion({ amount: 30 }),
            params: { kind: 'card' },
            response: { status: 201, body: '{"id": 77}' }
        });
        await esperar(() => app.recibidas.length === 1);
        const llegada = app.recibidas[0];
        expect(llegada.url).toBe('/hooks/card');
        expect(llegada.headers['x-tenant']).toBe('acme');
        expect(llegada.headers['content-type']).toBe('application/json');
        expect(JSON.parse(llegada.body)).toEqual({ paymentId: 77, amount: 30, status: 'CONFIRMED' });
    });

    test('reintenta los 5xx y deja constancia de los intentos', async () => {
        app.responder([503, 502, 200]);
        await callbacks.save(rutaId, [{ name: 'con reintentos', url: `${app.url}/r`, retries: 3, retry_delay_ms: 10 }]);
        await callbacks.schedule({ routeId: rutaId, req: peticion({}) });
        await esperar(() => callbacks.list({ route_id: rutaId }).recent.some((e) => e.state === 'delivered'));
        expect(app.recibidas).toHaveLength(3);
        expect(callbacks.list({ route_id: rutaId }).recent[0]).toMatchObject({ state: 'delivered', attempts: 3, status: 200 });
    });

    test('un 4xx no se reintenta: la app contestó que no, no que falló', async () => {
        app.responder([404]);
        await callbacks.save(rutaId, [{ url: `${app.url}/r`, retries: 3, retry_delay_ms: 10 }]);
        await callbacks.schedule({ routeId: rutaId, req: peticion({}) });
        await esperar(() => callbacks.list({ route_id: rutaId }).recent.some((e) => e.state === 'failed'));
        expect(app.recibidas).toHaveLength(1);
    });

    test('la condición decide si se envía', async () => {
        await callbacks.save(rutaId, [{ url: `${app.url}/grande`, when: 'body.amount > 100' }]);
        expect(await callbacks.schedule({ routeId: rutaId, req: peticion({ amount: 5 }) })).toHaveLength(0);
        expect(await callbacks.schedule({ routeId: rutaId, req: peticion({ amount: 500 }) })).toHaveLength(1);
    });

    test('uno con retardo se puede cancelar antes de que salga', async () => {
        await callbacks.save(rutaId, [{ url: `${app.url}/tarde`, delay_ms: 60000 }]);
        const [programado] = await callbacks.schedule({ routeId: rutaId, req: peticion({}) });
        expect(callbacks.list({ route_id: rutaId }).pending.map((p) => p.id)).toEqual([programado.id]);
        expect(callbacks.cancel(programado.id)).toBe(1);
        expect(callbacks.list({ route_id: rutaId }).pending).toHaveLength(0);
        expect(callbacks.list({ route_id: rutaId }).recent[0].state).toBe('cancelled');
    });

    test('uno apagado no se envía', async () => {
        await callbacks.save(rutaId, [{ url: `${app.url}/off`, active: false }]);
        expect(await callbacks.schedule({ routeId: rutaId, req: peticion({}) })).toHaveLength(0);
    });

    test('un destino que no contesta queda como fallido con el motivo', async () => {
        await callbacks.save(rutaId, [{ url: 'http://127.0.0.1:1/nadie', timeout_ms: 500 }]);
        await callbacks.schedule({ routeId: rutaId, req: peticion({}) });
        await esperar(() => callbacks.list({ route_id: rutaId }).recent.some((e) => e.state === 'failed'));
        expect(callbacks.list({ route_id: rutaId }).recent[0].error).toMatch(/ECONNREFUSED|fetch failed|failed/);
    });
});
