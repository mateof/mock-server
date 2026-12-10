const http = require('http');
const { test, expect, request: peticiones } = require('@playwright/test');

const V1 = '/api/v1';

test.describe('callbacks después de responder', () => {
    let receptor;
    let destino;
    const recibidas = [];

    test.beforeAll(async () => {
        receptor = http.createServer((req, res) => {
            let body = '';
            req.on('data', (c) => (body += c));
            req.on('end', () => {
                recibidas.push({ url: req.url, body });
                res.writeHead(204).end();
            });
        });
        await new Promise((r) => receptor.listen(0, '127.0.0.1', r));
        destino = `http://127.0.0.1:${receptor.address().port}`;
    });

    test.afterAll(async () => {
        receptor.close();
        const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
        await api.post(`${V1}/routes/delete`, { data: { path_contains: '/e2e-callback/' } });
        await api.dispose();
    });

    test('la ruta responde y después confirma con el id que acaba de dar', async ({ request }) => {
        const creada = await request.post(`${V1}/routes`, {
            data: { method: 'post', path: '/e2e-callback/payments', status_code: '201', response_type: 'json', response: '{"id": 4242}' }
        });
        const ruta = (await creada.json()).route;
        const conf = await request.put(`${V1}/routes/${ruta.id}/callbacks`, {
            data: { callbacks: [{ name: 'confirmacion', url: `${destino}/webhooks/payments`, delay_ms: 200, body: '{"paymentId": {{response.body.id}}, "order": "{{body.order}}"}' }] }
        });
        expect(conf.status(), await conf.text()).toBe(200);
        expect((await conf.json()).route.callbacks).toHaveLength(1);

        const pago = await request.post('/e2e-callback/payments', { data: { order: 'A-1' } });
        expect(pago.status()).toBe(201);

        await expect.poll(() => recibidas.length).toBe(1);
        expect(recibidas[0].url).toBe('/webhooks/payments');
        expect(JSON.parse(recibidas[0].body)).toEqual({ paymentId: 4242, order: 'A-1' });

        const lista = await (await request.get(`${V1}/callbacks?route_id=${ruta.id}`)).json();
        expect(lista.recent[0]).toMatchObject({ state: 'delivered', status: 204, name: 'confirmacion' });

        await expect.poll(async () => {
            const traza = await request.get(`${V1}/logs/traces/${pago.headers()['x-mock-trace-id']}`);
            if (!traza.ok()) return [];
            const pasos = (await traza.json()).entries.map((e) => e.step);
            return pasos.slice(-1);
        }).toEqual(['callback']);
    });

    test('se configura desde el formulario de la ruta y se conserva al reabrirla', async ({ page, request }) => {
        const creada = await request.post(`${V1}/routes`, {
            data: { method: 'get', path: '/e2e-callback/panel', status_code: '200', response_type: 'json', response: '{}' }
        });
        const ruta = (await creada.json()).route;

        await page.goto('/');
        await page.fill('#filterRouteValue', '/e2e-callback/panel');
        await expect(page.locator('#dtList')).toContainText('/e2e-callback/panel');
        await page.locator('#dtList tr', { hasText: '/e2e-callback/panel' })
            .locator('button[title*="dit"], button[title*="ditar"]').first().click();
        await expect(page.locator('#routesModal')).toBeVisible();

        await page.click('.route-nav-section[data-section-key="comportamiento"]');
        await page.locator('#divCallbacks .collapsible-header button').click();
        await page.fill('[id^="callback-url-"]', `${destino}/desde-panel`);
        await page.fill('[id^="callback-name-"]', 'del panel');
        await page.click('#botoneditar');

        await expect.poll(async () => {
            const detalle = await (await request.get(`${V1}/routes/${ruta.id}`)).json();
            return (detalle.callbacks || []).map((c) => c.name);
        }).toEqual(['del panel']);

        await page.fill('#filterRouteValue', '/e2e-callback/panel');
        await page.locator('#dtList tr', { hasText: '/e2e-callback/panel' })
            .locator('button[title*="dit"], button[title*="ditar"]').first().click();
        await page.click('.route-nav-section[data-section-key="comportamiento"]');
        await expect(page.locator('#callbacksBadge')).toHaveText('1');
        await expect(page.locator('[id^="callback-name-"]')).toHaveValue('del panel');
    });
});
