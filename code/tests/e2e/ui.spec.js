const { test, expect } = require('@playwright/test');

async function crearRuta(request, ruta, tipo = 'get') {
    const form = new URLSearchParams({
        tipo,
        ruta,
        codigo: '200',
        tiporespuesta: 'json',
        respuesta: '{"ok":true}',
        activo: 'true',
        rutaActiva: 'true'
    });
    const r = await request.post('/api/create', {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: form.toString()
    });
    expect(r.ok()).toBeTruthy();
}

test.describe('apariencia', () => {
    test('el tema elegido sobrevive a recargar y gana al del sistema', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        await page.goto('/');
        await page.click('.appearance-trigger');
        await page.click('#appearancePanel [data-scheme="dark"]');
        await page.reload();

        const estado = await page.evaluate(() => ({
            esquema: getComputedStyle(document.documentElement).colorScheme,
            bootstrap: document.documentElement.dataset.bsTheme
        }));
        expect(estado).toEqual({ esquema: 'dark', bootstrap: 'dark' });
    });

    test('volver a "Sistema" deja de forzar el tema y sigue al sistema operativo', async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.goto('/');
        await page.click('.appearance-trigger');
        await page.click('#appearancePanel [data-scheme="light"]');
        await page.click('#appearancePanel [data-scheme="system"]');

        await expect(page.locator('#appearancePanel [data-scheme="system"]')).toHaveAttribute('aria-checked', 'true');
        expect(await page.evaluate(() => localStorage.getItem('mock-server-color-scheme'))).toBeNull();
        expect(await page.evaluate(() => document.documentElement.dataset.bsTheme)).toBe('dark');
    });

    test('el acento cambia el color principal en toda la página', async ({ page }) => {
        await page.goto('/');
        const antes = await page.evaluate(() => getComputedStyle(document.querySelector('.btn-new-route')).backgroundImage);
        await page.click('.appearance-trigger');
        await page.click('#appearancePanel [data-accent="rose"]');

        await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.btn-new-route')).backgroundImage)).not.toBe(antes);
    });
});

test.describe('paleta de comandos', () => {
    test('con Ctrl+K se busca una ruta y Enter abre su edición', async ({ page, request }) => {
        await crearRuta(request, '/e2e/paleta-destino');
        await page.goto('/');
        await expect(page.locator('#dtList')).toContainText('/e2e/paleta-destino');

        await page.keyboard.press('Control+k');
        await expect(page.locator('#commandPalette')).toBeVisible();
        await page.keyboard.type('paleta-destino');
        await page.keyboard.press('Enter');

        await expect(page.locator('#routesModal')).toBeVisible();
        await expect(page.locator('#commandPalette')).toBeHidden();
    });

    test('las herramientas del menú también se lanzan desde la paleta', async ({ page }) => {
        await page.goto('/');
        await page.click('.app-search-trigger');
        await page.keyboard.type('MCP');

        await expect(page.locator('#paletteList .palette-item').first()).toContainText('MCP');
    });

    test('lo que no coincide con nada lo dice en vez de dejar la lista en blanco', async ({ page }) => {
        await page.goto('/');
        await page.click('.app-search-trigger');
        await page.keyboard.type('zzzz-no-existe-zzzz');

        await expect(page.locator('#paletteList .palette-empty')).toContainText('zzzz-no-existe-zzzz');
    });
});

test.describe('lista de rutas', () => {
    test('los filtros secundarios van plegados y el botón cuenta los que están puestos', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('#filterMethod')).toBeHidden();

        await page.click('#moreFiltersToggle');
        await page.selectOption('#filterMethod', 'post');
        await expect(page.locator('#moreFiltersCount')).toHaveText('1');

        await page.click('.btn-filter-clear');
        await expect(page.locator('#moreFiltersCount')).toBeHidden();
    });

    test('doble clic en una fila abre su edición', async ({ page, request }) => {
        await crearRuta(request, '/e2e/doble-clic');
        await page.goto('/');
        await page.fill('#filterRouteValue', '/e2e/doble-clic');
        await page.locator('#dtList tbody tr', { hasText: '/e2e/doble-clic' }).locator('.route-path').dblclick();

        await expect(page.locator('#routesModal')).toBeVisible();
    });

    test('la tecla "/" lleva a la búsqueda y "n" a una ruta nueva', async ({ page }) => {
        await page.goto('/');
        await page.locator('body').click({ position: { x: 5, y: 400 } });
        await page.keyboard.press('/');
        await expect(page.locator('#filterRouteValue')).toBeFocused();

        await page.keyboard.press('Escape');
        await page.locator('body').click({ position: { x: 5, y: 400 } });
        await page.keyboard.press('n');
        await expect(page.locator('#routesModal')).toBeVisible();
    });

    test('el título dice cuántas rutas se ven de cuántas hay', async ({ page, request }) => {
        await crearRuta(request, '/e2e/contador-unica');
        await page.goto('/');
        await page.fill('#filterRouteValue', '/e2e/contador-unica');

        await expect(page.locator('#routesCount')).toHaveText(/^1 (de|of) \d+$/);
    });
});
