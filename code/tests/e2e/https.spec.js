const https = require('https');
const { test, expect, request: peticiones } = require('@playwright/test');

const PUERTO_HTTPS = Number(process.env.E2E_HTTPS_PORT || 3897);

function pedir(ruta, ca) {
    return new Promise((resolve, reject) => {
        https.get({ host: '127.0.0.1', port: PUERTO_HTTPS, path: ruta, ca, servername: 'localhost', agent: false }, (res) => {
            let cuerpo = '';
            res.on('data', (c) => (cuerpo += c));
            res.on('end', () => resolve({ status: res.statusCode, cuerpo }));
        }).on('error', reject);
    });
}

test.afterAll(async () => {
    const api = await peticiones.newContext({ baseURL: test.info().project.use.baseURL });
    await api.put('/api/v1/https', { data: { enabled: false } });
    await api.delete('/api/v1/https/certificate');
    await api.delete('/api/v1/https/ca');
    await api.post('/api/v1/routes/delete', { data: { path_contains: '/e2e-https/' } });
    await api.dispose();
});

test('desde el panel se crea la CA, se emite el certificado y los mocks responden por HTTPS', async ({ page, request }) => {
    await request.post('/api/v1/routes', { data: { method: 'get', path: '/e2e-https/hola', status_code: '200', response_type: 'json', response: '{"seguro":true}' } });

    await page.goto('/');
    await page.click('button:has-text("Herramientas"), button:has-text("Tools")');
    await page.locator('#toolsDropdownMenu').getByText(/HTTPS/).click();
    await expect(page.locator('#httpsModal')).toBeVisible();

    await page.locator('#httpsCa button', { hasText: /CA/ }).click();
    await expect(page.locator('#httpsCa')).toContainText('SHA-256');

    await expect(page.locator('#httpsIssueBox')).toHaveAttribute('open', '');
    await page.locator('#httpsIssueBox button').click();
    await expect(page.locator('#httpsCert')).toContainText('localhost');

    await page.check('#httpsEnabled');
    await page.fill('#httpsPort', String(PUERTO_HTTPS));
    await page.click('#httpsSave');
    await expect(page.locator('#httpsUrls')).toContainText(`https://localhost:${PUERTO_HTTPS}`);

    const ca = await (await request.get('/api/v1/https/download/ca.pem')).text();
    const respuesta = await pedir('/e2e-https/hola', ca);
    expect(respuesta.status).toBe(200);
    expect(JSON.parse(respuesta.cuerpo)).toEqual({ seguro: true });
});
