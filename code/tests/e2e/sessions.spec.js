const { test, expect, request: peticiones } = require('@playwright/test');

const V1 = '/api/v1';
const A = { 'X-Mock-Session': 'e2e-a' };
const B = { 'X-Mock-Session': 'e2e-b' };

async function crear(request, datos) {
    const r = await request.post(`${V1}/routes`, { data: datos });
    expect(r.status(), await r.text()).toBe(201);
    return (await r.json()).route;
}

test.describe('sesiones: tests en paralelo contra un solo servidor', () => {

    test.beforeAll(async () => {
        const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
        await api.post(`${V1}/reset`);
        await api.dispose();
    });

    test.afterAll(async () => {
        const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
        await api.post(`${V1}/routes/delete`, { data: { path_contains: '/e2e-sess/' } });
        await api.post(`${V1}/reset`);
        await api.dispose();
    });

    test('cada sesión avanza su propio escenario', async ({ request }) => {
        const ruta = await crear(request, { method: 'get', path: '/e2e-sess/poll', status_code: '200', response_type: 'json', response: '{}' });
        await request.put(`${V1}/routes/${ruta.id}/sequence`, {
            data: { sequence: [{ response: '{"s":"pending"}' }, { response: '{"s":"done"}' }] }
        });

        expect(await (await request.get('/e2e-sess/poll', { headers: A })).json()).toEqual({ s: 'pending' });
        expect(await (await request.get('/e2e-sess/poll', { headers: A })).json()).toEqual({ s: 'done' });
        expect(await (await request.get('/e2e-sess/poll', { headers: B })).json()).toEqual({ s: 'pending' });
        expect(await (await request.get('/e2e-sess/poll')).json()).toEqual({ s: 'pending' });
    });

    test('una sesión cambia al mock de error sin que las demás lo noten', async ({ request }) => {
        await crear(request, { method: 'get', path: '/e2e-sess/pay', status_code: '200', response_type: 'json', response: '{"ok":true}', tags: [{ name: 'e2e-sess-ok' }] });
        await crear(request, { method: 'get', path: '/e2e-sess/pay', status_code: '503', response_type: 'json', response: '{"ok":false}', active: false, tags: [{ name: 'e2e-sess-down' }] });

        const cambio = await request.post(`${V1}/sessions/e2e-a/routes/activate`, { data: { tag: 'e2e-sess-down', exclusive: true } });
        expect((await cambio.json()).deactivated).toHaveLength(1);

        expect((await request.get('/e2e-sess/pay', { headers: A })).status()).toBe(503);
        expect((await request.get('/e2e-sess/pay', { headers: B })).status()).toBe(200);
        expect((await request.get('/e2e-sess/pay')).status()).toBe(200);

        await request.delete(`${V1}/sessions/e2e-a/routes`);
        expect((await request.get('/e2e-sess/pay', { headers: A })).status()).toBe(200);
    });

    test('un CRUD con ms.store guarda lo de cada sesión entre peticiones', async ({ request }) => {
        await crear(request, {
            method: 'post', path: '/e2e-sess/orders', status_code: '201', response_type: 'json', response: '{}',
            mock_script: "ms.response.setBody(ms.store.collection('orders').insert(ms.request.json()));"
        });
        await crear(request, {
            method: 'get', path: '/e2e-sess/orders', status_code: '200', response_type: 'json', response: '[]',
            mock_script: "ms.response.setBody(ms.store.collection('orders').list());"
        });

        const alta = await request.post('/e2e-sess/orders', { headers: A, data: { item: 'libro' } });
        expect(alta.status()).toBe(201);
        expect(await alta.json()).toEqual({ item: 'libro', id: 1 });

        expect(await (await request.get('/e2e-sess/orders', { headers: A })).json()).toEqual([{ item: 'libro', id: 1 }]);
        expect(await (await request.get('/e2e-sess/orders', { headers: B })).json()).toEqual([]);

        await request.put(`${V1}/sessions/e2e-b/store`, { data: { collections: { orders: [{ item: 'semilla' }] } } });
        expect(await (await request.get('/e2e-sess/orders', { headers: B })).json()).toEqual([{ item: 'semilla', id: 1 }]);

        await request.post(`${V1}/sessions/e2e-a/reset`);
        expect(await (await request.get('/e2e-sess/orders', { headers: A })).json()).toEqual([]);
    });

    test('verify_calls cuenta solo las llamadas de la sesión que pregunta', async ({ request }) => {
        await crear(request, { method: 'get', path: '/e2e-sess/ping', status_code: '200', response_type: 'json', response: '{}' });
        await request.get('/e2e-sess/ping', { headers: A });
        await request.get('/e2e-sess/ping', { headers: A });
        await request.get('/e2e-sess/ping', { headers: B });

        await expect.poll(async () => {
            const r = await request.post(`${V1}/verify/calls`, { data: { path: '/e2e-sess/ping', session: 'e2e-a', times: 2 } });
            return (await r.json()).passed;
        }).toBe(true);
        const deB = await (await request.post(`${V1}/verify/calls`, { data: { path: '/e2e-sess/ping', session: 'e2e-b' } })).json();
        expect(deB.matched).toBe(1);
    });

    test('la sesión aparece en la lista con lo que lleva dentro', async ({ request }) => {
        await request.get('/e2e-sess/ping', { headers: { 'X-Mock-Session': 'e2e-visible' } });
        const lista = await (await request.get(`${V1}/sessions`)).json();
        expect(lista.sessions.map((s) => s.id)).toContain('e2e-visible');
        expect((await request.get(`${V1}/sessions/no-existe`)).status()).toBe(404);
    });
});
