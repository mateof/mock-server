const { test, expect, request: peticiones } = require('@playwright/test');

const V1 = '/api/v1';
const CONTRATO = JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'Contrato e2e', version: '1' },
    paths: {
        '/e2e-contract/orders': {
            post: {
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { type: 'object', required: ['qty'], properties: { qty: { type: 'integer', minimum: 1 } } } } }
                },
                responses: {
                    '201': { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } } } } }
                }
            }
        }
    }
});

test.describe('contratos OpenAPI', () => {
    let id;

    test.beforeAll(async () => {
        const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
        const r = await api.post(`${V1}/routes`, {
            data: { method: 'post', path: '/e2e-contract/orders', status_code: '201', response_type: 'json', response: '{"id":"no-es-numero"}' }
        });
        expect(r.status(), await r.text()).toBe(201);
        const c = await api.post(`${V1}/contracts`, { data: { name: 'e2e', content: CONTRATO, mode: 'report', base_path: '/' } });
        expect(c.status(), await c.text()).toBe(201);
        id = (await c.json()).contract.id;
        await api.dispose();
    });

    test.afterAll(async () => {
        const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
        await api.post(`${V1}/routes/delete`, { data: { path_contains: '/e2e-contract/' } });
        for (const c of (await (await api.get(`${V1}/contracts`)).json()).contracts) await api.delete(`${V1}/contracts/${c.id}`);
        await api.dispose();
    });

    test('en report responde igual pero avisa de lo que no cumple, en la petición y en la respuesta', async ({ request }) => {
        const r = await request.post('/e2e-contract/orders', { data: { qty: 0 } });
        expect(r.status()).toBe(201);
        expect(r.headers()['x-mock-contract']).toBe('request=1, response=1');

        await expect.poll(async () => {
            const traza = await request.get(`${V1}/logs/traces/${r.headers()['x-mock-trace-id']}`);
            if (!traza.ok()) return null;
            return (await traza.json()).entries.filter((e) => e.step === 'contract').map((e) => e.level);
        }).toEqual(['warning', 'warning']);
    });

    test('en enforce devuelve el 400 que daría la API, con cada violación', async ({ request }) => {
        await request.patch(`${V1}/contracts/${id}`, { data: { mode: 'enforce' } });

        const r = await request.post('/e2e-contract/orders', { data: { qty: 'muchos' } });
        expect(r.status()).toBe(400);
        const cuerpo = await r.json();
        expect(cuerpo.code).toBe('contract_violation');
        expect(cuerpo.violations[0]).toMatchObject({ where: 'body', path: '/qty' });

        expect((await request.post('/e2e-contract/orders', { data: { qty: 2 } })).status()).toBe(201);
    });

    test('una petición o una ruta pueden saltarse el contrato para probar lo que la API no permite', async ({ request }) => {
        await request.patch(`${V1}/contracts/${id}`, { data: { mode: 'enforce' } });

        const saltada = await request.post('/e2e-contract/orders', { data: {}, headers: { 'X-Mock-Contract': 'off' } });
        expect(saltada.status()).toBe(201);
        expect(saltada.headers()['x-mock-contract']).toBeUndefined();

        const ruta = (await (await request.get(`${V1}/routes?search=e2e-contract`)).json()).routes[0];
        await request.patch(`${V1}/routes/${ruta.id}`, { data: { contract_validation: 'off' } });
        expect((await request.post('/e2e-contract/orders', { data: {} })).status()).toBe(201);
        await request.patch(`${V1}/routes/${ruta.id}`, { data: { contract_validation: 'inherit' } });
        expect((await request.post('/e2e-contract/orders', { data: {} })).status()).toBe(400);
    });

    test('la prueba en seco no envía nada y dice si se bloquearía', async ({ request }) => {
        const r = await (await request.post(`${V1}/contracts/validate`, {
            data: { method: 'POST', path: '/e2e-contract/orders', body: { qty: 5 }, status: 201, response: { id: 1 } }
        })).json();
        expect(r).toMatchObject({ matched: true, request: { valid: true }, response: { valid: true } });
    });

    test('desde el panel se añade un contrato pegándolo y se cambia de modo', async ({ page, request }) => {
        await page.goto('/');
        await page.click('button:has-text("Herramientas"), button:has-text("Tools")');
        await page.locator('#toolsDropdownMenu').getByText(/Contratos OpenAPI|OpenAPI contracts/).click();
        await expect(page.locator('#contractsModal')).toBeVisible();

        const contrato = CONTRATO.replace('Contrato e2e', 'Desde el panel').replace('/e2e-contract/orders', '/e2e-contract/panel');
        if (!(await page.locator('#contractsAdd').getAttribute('open'))) await page.click('#contractsAdd summary');
        await page.fill('#contractName', 'Desde el panel');
        await page.fill('#contractContent', contrato);
        await page.click('#contractCreate');

        const tarjeta = page.locator('.contract-card', { hasText: 'Desde el panel' });
        await expect(tarjeta).toBeVisible();
        await expect(tarjeta).toContainText(/1 (operaciones|operations)/);

        await tarjeta.locator('select').selectOption('enforce');
        await expect.poll(async () => {
            const lista = (await (await request.get(`${V1}/contracts`)).json()).contracts;
            return lista.find((c) => c.name === 'Desde el panel').mode;
        }).toBe('enforce');
    });
});
