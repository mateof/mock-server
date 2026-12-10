const fs = require('fs');
const os = require('os');
const path = require('path');

const DATOS = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-server-transfer-'));
process.env.MOCK_SERVER_DATA_DIR = DATOS;

jest.mock('../../middlewares/proxy.middleware', () => ({
    configureProxy: jest.fn(),
    reloadProxyConfigs: jest.fn().mockResolvedValue(undefined)
}));

const proxy = require('../../middlewares/proxy.middleware');
const sqlite = require('../../services/sqlite.service');
const routesService = require('../../services/routes.service');
const transfer = require('../../services/transfer.service');

const UPLOADS = path.join(DATOS, 'uploads');

async function vaciar() {
    for (const ruta of await routesService.listRoutes({})) await routesService.deleteRoute(ruta.id);
}

async function rutaCompleta() {
    fs.mkdirSync(UPLOADS, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS, 'guardado-1.json'), '{"desde":"fichero"}');
    const conTodo = await routesService.createRoute({
        tipo: 'get', ruta: '/transfer/pedidos', codigo: '200', tiporespuesta: 'json', respuesta: '{"ok":true}',
        latencyMode: 'fixed', latencyMs: 250, faultRate: 15, faultType: 'error', faultStatus: '503',
        templating: true, sequenceMode: 'loop', mockScript: "ms.response.headers.add({ key: 'x-a', value: '1' });",
        waitTimeoutMs: 4000,
        conditions: [{ nombre: 'vip', criteria: "headers['x-vip'] === '1'", codigo: '202', tiporespuesta: 'json', respuesta: '{"vip":true}' }],
        sequence: [
            { nombre: 'pendiente', codigo: '202', tiporespuesta: 'json', respuesta: '{"s":"pending"}', repeticiones: 2 },
            { nombre: 'hecho', codigo: '200', tiporespuesta: 'json', respuesta: '{"s":"done"}', repeticiones: 1 }
        ]
    });
    const conFichero = await routesService.createRoute(
        { tipo: 'get', ruta: '/transfer/fichero', codigo: '200', tiporespuesta: 'file', respuesta: '' },
        { file: { fileName: 'datos.json', filePath: 'guardado-1.json', fileMimeType: 'application/json' } }
    );
    return { conTodo, conFichero };
}

async function porRuta(ruta) {
    const [fila] = (await routesService.listRoutes({})).filter((r) => r.ruta === ruta);
    return fila ? routesService.getRoute(fila.id) : null;
}

function lectorDesde(datos) {
    const contenidos = new Map(datos.files.map((f) => [f.storedName, fs.readFileSync(f.fullPath)]));
    return async (nombre) => contenidos.get(nombre) || null;
}

describe('transfer.service: exportar e importar sin perder nada', () => {
    beforeAll(() => sqlite.initSql());
    beforeEach(async () => {
        await vaciar();
        proxy.reloadProxyConfigs.mockClear();
    });

    test.each(['json', 'xml'])('una ruta vuelve igual en %s: latencia, fallos, plantillas, script, espera y pasos de escenario', async (formato) => {
        await rutaCompleta();
        const exportado = await transfer.buildExport({ includeFiles: true });
        const texto = formato === 'xml' ? transfer.toXml(exportado) : JSON.stringify(exportado);
        const leer = lectorDesde(exportado);
        await vaciar();

        const resultado = await transfer.importData(transfer.parseExport(formato, texto), { readFile: leer });

        expect(resultado.routes.imported).toBe(2);
        const ruta = await porRuta('/transfer/pedidos');
        expect(ruta).toMatchObject({
            latency_mode: 'fixed', latency_ms: 250, fault_rate: 15, fault_status: '503',
            templating: 1, sequence_mode: 'loop', wait_timeout_ms: 4000
        });
        expect(ruta.mock_script).toContain("key: 'x-a'");
        expect(ruta.conditions.map((c) => c.nombre)).toEqual(['vip']);
        expect(ruta.sequence.map((p) => [p.nombre, p.repeticiones])).toEqual([['pendiente', 2], ['hecho', 1]]);
    });

    test('el fichero de una ruta file viaja en la exportación y se sirve después de importarla', async () => {
        await rutaCompleta();
        const exportado = await transfer.buildExport({ includeFiles: true });
        expect(exportado.files.map((f) => f.originalName)).toEqual(['datos.json']);
        const leer = lectorDesde(exportado);
        await vaciar();

        const resultado = await transfer.importData(exportado, { readFile: leer });

        expect(resultado.files.imported).toBe(1);
        const ruta = await porRuta('/transfer/fichero');
        expect(ruta.fileName).toBe('datos.json');
        expect(path.dirname(ruta.filePath)).toBe('.');
        expect(fs.readFileSync(path.join(UPLOADS, ruta.filePath), 'utf8')).toBe('{"desde":"fichero"}');
    });

    test('con la estrategia skip no toca la ruta existente ni su fichero', async () => {
        await rutaCompleta();
        const exportado = await transfer.buildExport({ includeFiles: true });
        const antes = await porRuta('/transfer/fichero');

        const resultado = await transfer.importData(exportado, { conflictStrategy: 'skip', readFile: lectorDesde(exportado) });

        expect(resultado.routes).toMatchObject({ imported: 0, skipped: 2 });
        expect(resultado.files).toMatchObject({ imported: 0 });
        expect((await porRuta('/transfer/fichero')).filePath).toBe(antes.filePath);
    });

    test('sobrescribir sustituye las condiciones y los pasos en vez de acumularlos', async () => {
        await rutaCompleta();
        const exportado = await transfer.buildExport();

        await transfer.importData(exportado, { conflictStrategy: 'overwrite' });
        await transfer.importData(exportado, { conflictStrategy: 'overwrite' });

        const ruta = await porRuta('/transfer/pedidos');
        expect(ruta.conditions).toHaveLength(1);
        expect(ruta.sequence).toHaveLength(2);
    });

    test('recarga el proxy al importar, para que una ruta proxy funcione sin reiniciar', async () => {
        await transfer.importData({ routes: [{ id: 1, tipo: 'get', ruta: '/transfer/proxy', codigo: '200', tiporespuesta: 'proxy', respuesta: 'http://x' }] });
        expect(proxy.reloadProxyConfigs).toHaveBeenCalled();
    });

    test('lee las exportaciones XML de la versión anterior, con sus campos de siempre', async () => {
        const antiguo = `<?xml version="1.0" encoding="UTF-8"?>
<mockServerExport version="1.0.0">
<routes>
  <route>
    <id>7</id>
    <tipo>post</tipo>
    <ruta>/transfer/antiguo</ruta>
    <codigo>201</codigo>
    <tiporespuesta>json</tiporespuesta>
    <respuesta>{"a":"&lt;b&gt;"}</respuesta>
    <tags>["legado"]</tags>
    <conditions>
      <condition>
        <nombre>uno</nombre>
        <criteria>body.x &gt; 1</criteria>
        <codigo>400</codigo>
      </condition>
    </conditions>
  </route>
</routes>
<tags>
  <tag><id>t1</id><name>legado</name><color>#123456</color></tag>
</tags>
</mockServerExport>`;

        const resultado = await transfer.importData(transfer.parseExport('xml', antiguo));

        expect(resultado.routes.imported).toBe(1);
        expect(resultado.tags.imported + resultado.tags.skipped).toBe(1);
        const ruta = await porRuta('/transfer/antiguo');
        expect(ruta.respuesta).toBe('{"a":"<b>"}');
        expect(ruta.conditions[0].criteria).toBe('body.x > 1');
    });

    test('rechaza un JSON que no es una exportación en vez de importar nada', () => {
        expect(() => transfer.parseExport('json', '{"hola":1}')).toThrow(/no routes list/);
    });
});
