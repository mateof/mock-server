const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { CARPETA_DE_MOCKS } = require('../../playwright.config');

const FICHERO = path.join(CARPETA_DE_MOCKS, 'e2e-carpeta.yaml');

test.afterAll(() => fs.rmSync(FICHERO, { force: true }));

test('la carpeta de mocks manda: escribir, cambiar y borrar el fichero cambia lo que responde el servidor', async ({ request }) => {
    fs.writeFileSync(FICHERO, 'routes:\n  - method: get\n    path: /e2e-carpeta/saludo\n    response: { hola: mundo }\n');
    await expect.poll(async () => (await request.get('/e2e-carpeta/saludo')).status(), { timeout: 10000 }).toBe(200);
    expect(await (await request.get('/e2e-carpeta/saludo')).json()).toEqual({ hola: 'mundo' });

    const estado = await (await request.get('/api/v1/mocks-dir')).json();
    expect(estado.files).toContainEqual({ file: 'e2e-carpeta.yaml', routes: 1, error: null });

    fs.writeFileSync(FICHERO, 'routes:\n  - method: get\n    path: /e2e-carpeta/saludo\n    status: 418\n    response: { hola: tetera }\n');
    await expect.poll(async () => (await request.get('/e2e-carpeta/saludo')).status(), { timeout: 10000 }).toBe(418);

    fs.rmSync(FICHERO);
    await expect.poll(async () => (await request.get('/e2e-carpeta/saludo')).status(), { timeout: 10000 }).toBe(404);
    expect(fs.existsSync(CARPETA_DE_MOCKS)).toBe(true);
});
