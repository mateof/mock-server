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
    test('con Ctrl+K se encuentra una ruta aunque no esté en la página visible de la tabla, y Enter abre su edición', async ({ page, request }) => {
        await crearRuta(request, '/e2e/paleta-destino');
        await page.goto('/');
        await page.waitForFunction(() => $('#dtList').DataTable().rows().data().toArray().some((r) => r.ruta === '/e2e/paleta-destino'));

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

    test('la lista del filtro de tags se puede recorrer con la rueda sin que vuelva arriba', async ({ page, request }) => {
        for (let i = 0; i < 40; i++) {
            await request.post('/api/tags', { data: { name: `e2e-rueda-${String(i).padStart(2, '0')}` } });
        }
        await page.setViewportSize({ width: 1280, height: 700 });
        await page.goto('/');
        await page.click('#tagsFilterDropdown .tags-filter-button');
        const lista = page.locator('#tagsFilterMenu .tags-filter-options');
        await expect(lista).toBeVisible();
        const caja = await lista.boundingBox();
        await page.mouse.move(caja.x + 40, caja.y + 60);
        await page.mouse.wheel(0, 400);

        await expect.poll(() => lista.evaluate((l) => l.scrollTop)).toBeGreaterThan(100);
    });

    test('desplazar la página con el filtro de tags abierto no devuelve su lista arriba', async ({ page, request }) => {
        for (let i = 0; i < 40; i++) {
            await request.post('/api/tags', { data: { name: `e2e-pagina-${String(i).padStart(2, '0')}` } });
        }
        await page.setViewportSize({ width: 1280, height: 700 });
        await page.goto('/');
        await page.click('#tagsFilterDropdown .tags-filter-button');
        const lista = page.locator('#tagsFilterMenu .tags-filter-options');
        await expect(lista).toBeVisible();
        await lista.evaluate((l) => { l.scrollTop = 300; });
        await page.evaluate(() => window.scrollBy(0, 40));

        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        expect(await lista.evaluate((l) => l.scrollTop)).toBeGreaterThan(250);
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

test.describe('editor de ruta', () => {
    test('la cabecera enseña el método y la ruta entera aunque el índice la corte', async ({ page, request }) => {
        const larga = '/e2e/cabecera/plataforma-co/api/wallet/online/players/profile/details';
        await crearRuta(request, larga, 'post');
        await page.goto('/');
        await page.fill('#filterRouteValue', larga);
        await page.locator('#dtList tbody tr', { hasText: larga }).locator('.btn-icon-warning').click();

        await expect(page.locator('#routeModalPath .route-modal-path-text')).toHaveText(larga);
        await expect(page.locator('#routeModalPath .badge-modern')).toHaveText('POST');
    });

    test('el índice se ensancha arrastrando su borde y recuerda el ancho al volver a abrir', async ({ page }) => {
        await page.goto('/');
        await page.click('.btn-new-route');
        const panel = page.locator('#routeNavPanel');
        await expect(panel).toBeVisible();
        const antes = (await panel.boundingBox()).width;
        const asa = await page.locator('#routeNavResizer').boundingBox();
        await page.mouse.move(asa.x + asa.width / 2, asa.y + 100);
        await page.mouse.down();
        await page.mouse.move(asa.x + asa.width / 2 + 150, asa.y + 100, { steps: 5 });
        await page.mouse.up();
        const despues = (await panel.boundingBox()).width;
        expect(despues).toBeGreaterThan(antes + 100);

        await page.reload();
        await page.click('.btn-new-route');
        await expect(panel).toBeVisible();
        await expect.poll(async () => Math.round((await panel.boundingBox()).width)).toBe(Math.round(despues));
    });

    test('la respuesta se colorea y lo escrito sigue siendo el valor del campo', async ({ page }) => {
        await page.goto('/');
        await page.click('.btn-new-route');
        await page.fill('#respuesta', '{"clave": 1}');

        await expect(page.locator('.code-field:has(#respuesta) .tk-key')).toHaveText('"clave"');
        await expect(page.locator('.code-field:has(#respuesta) .tk-number')).toHaveText('1');
        expect(await page.inputValue('#respuesta')).toBe('{"clave": 1}');
    });

    test('un valor puesto desde el código, como al formatear, también se colorea', async ({ page }) => {
        await page.goto('/');
        await page.click('.btn-new-route');
        await page.fill('#respuesta', '{"a":true}');
        await page.click('#btnFormatJson');

        await expect(page.locator('.code-field:has(#respuesta) .code-highlight')).toContainText('"a": true');
        await expect(page.locator('.code-field:has(#respuesta) .tk-keyword')).toHaveText('true');
    });

    test('ampliar un campo lo pone por encima de todo y Esc lo devuelve sin cerrar el modal', async ({ page }) => {
        await page.goto('/');
        await page.click('.btn-new-route');
        await page.locator('#respuesta').hover();
        await page.click('.code-field:has(#respuesta) .code-field-expand');

        await expect(page.locator('.code-field:has(#respuesta)')).toHaveClass(/is-maximized/);
        await expect(page.locator('#respuesta')).toBeFocused();
        await page.keyboard.press('Escape');

        await expect(page.locator('.code-field:has(#respuesta)')).not.toHaveClass(/is-maximized/);
        await expect(page.locator('#routesModal')).toBeVisible();
    });
});

test.describe('gestor de tags', () => {
    async function crearTag(request, name, color = '#6366f1') {
        const r = await request.post('/api/tags', { data: { name, color } });
        return (await r.json()).tag;
    }

    async function crearRutaConTags(request, ruta, tags) {
        const form = new URLSearchParams({
            tipo: 'get', ruta, codigo: '200', tiporespuesta: 'json', respuesta: '{}',
            activo: 'true', rutaActiva: 'true', tags: JSON.stringify(tags)
        });
        const r = await request.post('/api/create', {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            data: form.toString()
        });
        expect(r.ok()).toBeTruthy();
    }

    async function tagsDeRuta(request, ruta) {
        const datos = await (await request.get('/api/routes')).json();
        const fila = (Array.isArray(datos) ? datos : datos.routes).find((r) => r.ruta === ruta);
        return JSON.parse(fila.tags || '[]');
    }

    async function abrirGestor(page) {
        await page.goto('/');
        await page.evaluate(() => openTagManager());
        await expect(page.locator('#tagManagerModal')).toBeVisible();
    }

    function fila(page, nombre) {
        return page.locator('#tagManagerList .tag-row', { has: page.locator('.badge-tag', { hasText: new RegExp(`^${nombre}$`) }) });
    }

    test('el buscador deja solo los tags que coinciden, sin importar mayúsculas ni tildes', async ({ page, request }) => {
        await crearTag(request, 'e2e-Pagos-Tarjeta');
        await crearTag(request, 'e2e-envíos');
        await abrirGestor(page);
        await page.fill('#tagManagerSearch', 'ENVIOS');

        await expect(page.locator('#tagManagerList .tag-row')).toHaveCount(1);
        await expect(page.locator('#tagManagerList .tag-row mark')).toHaveText('envíos');
    });

    test('Enter en el buscador crea el tag si no existe', async ({ page, request }) => {
        await abrirGestor(page);
        await page.fill('#tagManagerSearch', 'e2e-creado-desde-buscador');
        await expect(page.locator('.tag-row-create')).toBeVisible();
        await page.keyboard.press('Enter');

        await expect(page.locator('#tagManagerSearch')).toHaveValue('');
        const { tags } = await (await request.get('/api/tags')).json();
        expect(tags.some((t) => t.name === 'e2e-creado-desde-buscador')).toBe(true);
    });

    test('cada tag dice cuántas rutas lo llevan y el filtro "Sin usar" deja los huérfanos', async ({ page, request }) => {
        const usado = await crearTag(request, 'e2e-uso-usado');
        await crearTag(request, 'e2e-uso-huerfano');
        await crearRutaConTags(request, '/e2e/uso/a', [usado]);
        await crearRutaConTags(request, '/e2e/uso/b', [usado]);
        await abrirGestor(page);
        await page.fill('#tagManagerSearch', 'e2e-uso-');

        await expect(fila(page, 'e2e-uso-usado').locator('.tag-row-usage')).toHaveText(/^2 (rutas|routes)$/);
        await page.click('.tag-manager-segment [data-uso="unused"]');
        await expect(page.locator('#tagManagerList .tag-row')).toHaveCount(1);
        await expect(fila(page, 'e2e-uso-huerfano')).toBeVisible();
    });

    test('pulsar el contador cierra el gestor y filtra la tabla por ese tag', async ({ page, request }) => {
        const tag = await crearTag(request, 'e2e-ver-rutas');
        await crearRutaConTags(request, '/e2e/ver-rutas/una', [tag]);
        await abrirGestor(page);
        await page.fill('#tagManagerSearch', 'e2e-ver-rutas');
        await fila(page, 'e2e-ver-rutas').locator('.tag-row-usage').click();

        await expect(page.locator('#tagManagerModal')).toBeHidden();
        await expect(page.locator('#tagsFilterLabel')).toHaveText('e2e-ver-rutas');
        await expect(page.locator('#dtList tbody tr')).toHaveCount(1);
        await expect(page.locator('#dtList tbody')).toContainText('/e2e/ver-rutas/una');
    });

    test('renombrar un tag cambia también el nombre en las rutas que lo llevan', async ({ page, request }) => {
        const tag = await crearTag(request, 'e2e-nombre-viejo');
        await crearRutaConTags(request, '/e2e/renombrar', [tag]);
        await abrirGestor(page);
        await page.fill('#tagManagerSearch', 'e2e-nombre-viejo');
        await fila(page, 'e2e-nombre-viejo').locator('.tag-row-name').dblclick();
        await page.locator('.tag-row-rename').fill('e2e-nombre-nuevo');
        await page.keyboard.press('Enter');

        await expect.poll(async () => (await tagsDeRuta(request, '/e2e/renombrar'))[0].name).toBe('e2e-nombre-nuevo');
        expect((await tagsDeRuta(request, '/e2e/renombrar'))[0].id).toBe(tag.id);
    });

    test('no se puede renombrar un tag al nombre de otro que ya existe', async ({ request }) => {
        await crearTag(request, 'e2e-ocupado');
        const tag = await crearTag(request, 'e2e-libre');
        const r = await request.put(`/api/tags/${tag.id}`, { data: { name: 'E2E-OCUPADO' } });

        expect(r.status()).toBe(409);
    });

    test('cambiar el color llega a las rutas, que guardan su propia copia del tag', async ({ request }) => {
        const tag = await crearTag(request, 'e2e-color', '#6366f1');
        await crearRutaConTags(request, '/e2e/color', [tag]);
        await request.put(`/api/tags/${tag.id}`, { data: { color: '#ef4444' } });

        expect((await tagsDeRuta(request, '/e2e/color'))[0].color).toBe('#ef4444');
    });

    test('fusionar deja el tag destino una sola vez en cada ruta y borra los demás', async ({ page, request }) => {
        const destino = await crearTag(request, 'e2e-fus-destino');
        const origen = await crearTag(request, 'e2e-fus-origen');
        await crearRutaConTags(request, '/e2e/fusion/solo-origen', [origen]);
        await crearRutaConTags(request, '/e2e/fusion/ambos', [origen, destino]);
        await crearRutaConTags(request, '/e2e/fusion/destino-mas', [destino]);
        await abrirGestor(page);
        await page.fill('#tagManagerSearch', 'e2e-fus-');
        await fila(page, 'e2e-fus-origen').locator('.tag-row-check').check();
        await fila(page, 'e2e-fus-destino').locator('.tag-row-check').check();

        await page.selectOption('#tagManagerMergeTarget', destino.id);
        await page.click('#tagManagerMerge');
        await page.click('#appDialogOk');

        await expect(page.locator('#tagManagerList .tag-row')).toHaveCount(1);
        expect((await tagsDeRuta(request, '/e2e/fusion/solo-origen')).map((t) => t.id)).toEqual([destino.id]);
        expect((await tagsDeRuta(request, '/e2e/fusion/ambos')).map((t) => t.id)).toEqual([destino.id]);
        const { tags } = await (await request.get('/api/tags')).json();
        expect(tags.some((t) => t.id === origen.id)).toBe(false);
    });

    test('"Eliminar sin usar" borra solo los tags que no lleva ninguna ruta', async ({ page, request }) => {
        const usado = await crearTag(request, 'e2e-purga-usado');
        await crearTag(request, 'e2e-purga-huerfano');
        await crearRutaConTags(request, '/e2e/purga', [usado]);
        await abrirGestor(page);
        await page.click('#tagManagerPurge');
        await page.click('#appDialogOk');

        await expect(page.locator('#tagManagerPurge')).toBeHidden();
        const { tags } = await (await request.get('/api/tags')).json();
        expect(tags.map((t) => t.name)).toContain('e2e-purga-usado');
        expect(tags.every((t) => t.routes > 0)).toBe(true);
    });
});
