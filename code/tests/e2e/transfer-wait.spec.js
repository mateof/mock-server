const { test, expect, request: peticiones } = require('@playwright/test');
const unzipper = require('unzipper');

const V1 = '/api/v1';

test.describe('exportar con ficheros y espera activa con límites', () => {

    test.afterAll(async () => {
        const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
        await api.post(`${V1}/routes/delete`, { data: { path_contains: '/e2e-fix/' } });
        await api.dispose();
    });

    test('un fichero exportado viaja en el zip y la ruta importada lo sirve', async ({ request }) => {
        const creada = await request.post(`${V1}/routes`, {
            multipart: {
                method: 'get', path: '/e2e-fix/fichero', status_code: '200', response_type: 'file',
                file: { name: 'datos.json', mimeType: 'application/json', buffer: Buffer.from('{"viaja":true}') }
            }
        });
        expect(creada.status(), await creada.text()).toBe(201);
        const id = (await creada.json()).route.id;

        const exportado = await request.get(`/api/export?includeFiles=true&ids=${id}`);
        expect(exportado.ok()).toBeTruthy();
        const zip = await exportado.body();
        const nombres = (await unzipper.Open.buffer(zip)).files.map((f) => f.path);
        expect(nombres.some((n) => n.startsWith('uploads/'))).toBe(true);

        const importado = await request.post('/api/import', {
            multipart: {
                conflictStrategy: 'duplicate',
                importFiles: 'true',
                file: { name: 'export.zip', mimeType: 'application/zip', buffer: zip }
            }
        });
        const resultado = (await importado.json()).results;
        expect(resultado.files.imported).toBe(1);

        const rutas = (await (await request.get(`${V1}/routes?search=fichero_imported_`)).json()).routes;
        expect(rutas).toHaveLength(1);
        const servida = await request.get(rutas[0].path);
        expect(servida.status()).toBe(200);
        expect(await servida.json()).toEqual({ viaja: true });
    });

    test('una espera activa con tope se suelta sola con su respuesta', async ({ request }) => {
        const creada = await request.post(`${V1}/routes`, {
            data: { method: 'get', path: '/e2e-fix/espera', status_code: '200', response_type: 'json', response: '{"suelta":true}', wait_mode: true, wait_timeout_ms: 400 }
        });
        expect(creada.status(), await creada.text()).toBe(201);
        expect((await creada.json()).route.wait_timeout_ms).toBe(400);

        const inicio = Date.now();
        const respuesta = await request.get('/e2e-fix/espera');
        expect(respuesta.status()).toBe(200);
        expect(await respuesta.json()).toEqual({ suelta: true });
        expect(Date.now() - inicio).toBeGreaterThanOrEqual(350);
        expect((await (await request.get(`${V1}/waiting`)).json()).count).toBe(0);
    });

    test('si el cliente se va, la petición sale de pendientes en vez de quedarse para siempre', async ({ request }) => {
        await request.post(`${V1}/routes`, {
            data: { method: 'get', path: '/e2e-fix/abandonada', status_code: '200', response_type: 'json', response: '{}', wait_mode: true }
        });

        await expect(request.get('/e2e-fix/abandonada', { timeout: 500 })).rejects.toThrow();

        await expect.poll(async () => (await (await request.get(`${V1}/waiting`)).json()).count).toBe(0);
    });
});
