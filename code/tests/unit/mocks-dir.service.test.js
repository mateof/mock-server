const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MOCK_SERVER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-mocksdir-data-'));
const CARPETA = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-mocksdir-'));
process.env.MOCK_SERVER_MOCKS_DIR = CARPETA;
process.env.MOCK_SERVER_MOCKS_POLL_SECONDS = '0';

jest.mock('../../services/socket.service', () => {
    const nada = () => {};
    const log = new Proxy({}, { get: () => nada });
    return { init: nada, sendData: nada, emitLog: nada, log, LogType: {} };
});

jest.mock('../../middlewares/proxy.middleware', () => ({
    configureProxy: jest.fn(),
    reloadProxyConfigs: jest.fn().mockResolvedValue(undefined)
}));

const sqlite = require('../../services/sqlite.service');
const routesService = require('../../services/routes.service');
const mocksDir = require('../../services/mocks-dir.service');

const escribir = (nombre, texto) => {
    fs.mkdirSync(path.dirname(path.join(CARPETA, nombre)), { recursive: true });
    fs.writeFileSync(path.join(CARPETA, nombre), texto);
};

async function rutas() {
    return routesService.listRoutes({});
}

async function completa(ruta, metodo = 'get') {
    const fila = (await rutas()).find((r) => r.ruta === ruta && r.tipo === metodo);
    return fila ? routesService.getRoute(fila.id) : null;
}

const PEDIDOS = `
routes:
  - method: get
    path: /orders
    response: [{ id: 1 }]
    sequence:
      - response: '{"s":"pending"}'
      - response: '{"s":"done"}'
  - method: post
    path: /orders
    status: 201
    response: { created: true }
    callbacks:
      - url: http://127.0.0.1:9/hook
`;

describe('carpeta de mocks como fuente de verdad', () => {
    beforeAll(async () => {
        await sqlite.initSql();
        await mocksDir.start();
    });
    afterAll(() => mocksDir.stop());

    test('un YAML crea sus rutas, con escenario y callbacks, marcadas con su fichero', async () => {
        escribir('tienda/pedidos.yaml', PEDIDOS);
        const estado = await mocksDir.sync();
        expect(estado.files).toEqual([{ file: 'tienda/pedidos.yaml', routes: 2, error: null }]);

        const lista = await completa('/orders');
        expect(JSON.parse(lista.respuesta)).toEqual([{ id: 1 }]);
        expect(lista.source_file).toBe('tienda/pedidos.yaml');
        expect(lista.sequence).toHaveLength(2);
        const alta = await completa('/orders', 'post');
        expect(alta.codigo).toBe('201');
        expect(alta.callbacks).toHaveLength(1);
    });

    test('editar el fichero cambia la ruta, y lo que no cambió no se reescribe', async () => {
        const antes = await completa('/orders', 'post');
        escribir('tienda/pedidos.yaml', PEDIDOS.replace('response: [{ id: 1 }]', 'response: [{ id: 2 }]'));
        await mocksDir.sync();
        expect(JSON.parse((await completa('/orders')).respuesta)).toEqual([{ id: 2 }]);
        expect((await completa('/orders', 'post')).source_hash).toBe(antes.source_hash);
    });

    test('quitar una ruta del fichero la borra; las hechas a mano no se tocan', async () => {
        await routesService.createRoute({ tipo: 'get', ruta: '/a-mano', codigo: '200', tiporespuesta: 'json', respuesta: '{}' });
        escribir('tienda/pedidos.yaml', PEDIDOS.split('  - method: post')[0]);
        const estado = await mocksDir.sync();
        expect(estado.removed_last_sync).toBe(1);
        expect(await completa('/orders', 'post')).toBeNull();
        expect(await completa('/a-mano')).not.toBeNull();
    });

    test('un fichero que no se puede leer conserva sus rutas y dice por qué', async () => {
        escribir('tienda/pedidos.yaml', 'routes: [ {');
        const estado = await mocksDir.sync();
        expect(estado.files[0].error).toBeTruthy();
        expect(await completa('/orders')).not.toBeNull();
        escribir('tienda/pedidos.yaml', PEDIDOS);
        await mocksDir.sync();
    });

    test('no duplica una ruta que alguien creó a mano: lo cuenta como conflicto', async () => {
        escribir('mano.json', JSON.stringify([{ method: 'get', path: '/a-mano', response: { desde: 'fichero' } }]));
        const estado = await mocksDir.sync();
        expect(estado.conflicts.join(' ')).toMatch(/GET \/a-mano already exists as route \d+, created by hand/);
        expect((await rutas()).filter((r) => r.ruta === '/a-mano')).toHaveLength(1);
        fs.unlinkSync(path.join(CARPETA, 'mano.json'));
    });

    test('borrar el fichero borra sus rutas, y el servidor nunca toca la carpeta', async () => {
        const ficheros = () => fs.readdirSync(path.join(CARPETA, 'tienda'));
        expect(ficheros()).toEqual(['pedidos.yaml']);
        fs.unlinkSync(path.join(CARPETA, 'tienda/pedidos.yaml'));
        await mocksDir.sync();
        expect(await completa('/orders')).toBeNull();
        expect((await rutas()).filter((r) => r.source_file)).toHaveLength(0);
    });

    test('también lee una exportación de Mock Server dejada en la carpeta', async () => {
        escribir('export/data.json', JSON.stringify({
            version: '1.1.0',
            routes: [{ id: 9, tipo: 'get', ruta: '/exportada', codigo: '200', tiporespuesta: 'json', respuesta: '{"x":1}', latency_mode: 'fixed', latency_ms: 50 }],
            tags: []
        }));
        await mocksDir.sync();
        expect(await completa('/exportada')).toMatchObject({ source_file: 'export/data.json', latency_ms: 50 });
    });

    test('rechaza un documento que no describe rutas', () => {
        escribir('raro.yaml', 'hola: mundo');
        expect(() => mocksDir.parseFile({ full: path.join(CARPETA, 'raro.yaml') })).toThrow(/Expected a list of routes/);
        fs.unlinkSync(path.join(CARPETA, 'raro.yaml'));
    });

    test('la exportación no se lleva de qué fichero viene cada ruta, que solo vale en este servidor', async () => {
        const transfer = require('../../services/transfer.service');
        const exportado = await transfer.buildExport();
        const ruta = exportado.routes.find((r) => r.ruta === '/exportada');
        await transfer.importData({ routes: [{ ...ruta, ruta: '/copia' }] });
        expect((await completa('/copia')).source_file).toBeNull();
    });
});
