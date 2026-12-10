const { test, expect, request: peticiones } = require('@playwright/test');

const HAR = JSON.stringify({
    log: {
        entries: [{
            request: { method: 'GET', url: 'https://api.example.com/e2e-har/profile', headers: [] },
            response: { status: 200, headers: [], content: { mimeType: 'application/json', text: '{"name":"Ana"}' } }
        }]
    }
});

test.afterAll(async () => {
    const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
    await api.post('/api/v1/routes/delete', { data: { path_contains: '/e2e-har/' } });
    await api.dispose();
});

test('un HAR pegado en el panel se previsualiza, se importa y el mock responde', async ({ page, request }) => {
    await page.goto('/');
    await page.click('button:has-text("Herramientas"), button:has-text("Tools")');
    await page.locator('#toolsDropdownMenu').getByText(/HAR, Postman, curl/).click();
    await expect(page.locator('#importTrafficModal')).toBeVisible();

    await page.fill('#trafficContent', HAR);
    await page.click('#trafficPreviewBtn');
    await expect(page.locator('#trafficResults tr')).toHaveCount(1);
    await expect(page.locator('#trafficSummary')).toContainText('HAR');
    expect((await request.get('/e2e-har/profile')).status()).toBe(404);

    await page.click('#trafficImportBtn');
    await expect(page.locator('#trafficResults')).toContainText(/Creada|Created/);
    const respuesta = await request.get('/e2e-har/profile');
    expect(respuesta.status()).toBe(200);
    expect(await respuesta.json()).toEqual({ name: 'Ana' });
});
