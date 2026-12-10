const { test, expect } = require('@playwright/test');
test('editar una ruta desde el panel conserva su escenario y sus callbacks', async ({ page, request }) => {
    const r = await request.post('/api/v1/routes', { data: { method: 'get', path: '/e2e-repro/escenario', status_code: '200', response_type: 'json', response: '{}' } });
    const ruta = (await r.json()).route;
    await request.put(`/api/v1/routes/${ruta.id}/sequence`, { data: { sequence: [{ response: '{"s":1}' }, { response: '{"s":2}' }] } });
    await request.put(`/api/v1/routes/${ruta.id}/callbacks`, { data: { callbacks: [{ name: 'aviso', url: 'http://127.0.0.1:9/x' }] } });
    await page.goto('/');
    await page.fill('#filterRouteValue', '/e2e-repro/escenario');
    await page.locator('#dtList tr', { hasText: '/e2e-repro/escenario' }).locator('button[title*="dit"], button[title*="ditar"]').first().click();
    await page.fill('#respuesta', '{"editado":true}');
    await page.click('#botoneditar');
    await expect(page.locator('#routesModal')).toBeHidden();
    const detalle = await (await request.get(`/api/v1/routes/${ruta.id}`)).json();
    await request.delete(`/api/v1/routes/${ruta.id}`);
    expect((detalle.sequence || []).length).toBe(2);
    expect((detalle.callbacks || []).map((c) => c.name)).toEqual(['aviso']);
});
