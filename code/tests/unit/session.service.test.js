const sessions = require('../../services/session.service');

const peticion = (cabecera) => ({ headers: cabecera === undefined ? {} : { 'x-mock-session': cabecera } });

describe('session.service', () => {
    beforeEach(() => sessions.resetAll());

    test('sin cabecera todo va a la sesión default, que es como funcionaba el servidor', () => {
        expect(sessions.fromRequest(peticion())).toBe('default');
        expect(sessions.fromRequest(peticion('  '))).toBe('default');
        expect(sessions.fromRequest(peticion('DEFAULT'))).toBe('default');
    });

    test('cada sesión cuenta sus llamadas por separado, para que dos tests en paralelo no se adelanten el escenario', () => {
        sessions.registerCall('test-a', 7);
        sessions.registerCall('test-a', 7);
        sessions.registerCall('test-b', 7);
        expect(sessions.calls('test-a', 7)).toBe(2);
        expect(sessions.calls('test-b', 7)).toBe(1);
        expect(sessions.calls('default', 7)).toBe(0);
    });

    test('reiniciar los contadores sin sesión los reinicia en todas, como al cambiar los pasos de una ruta', () => {
        sessions.registerCall('test-a', 7);
        sessions.registerCall('test-b', 7);
        sessions.registerCall('test-b', 8);
        sessions.resetCounters(undefined, 7);
        expect(sessions.calls('test-a', 7)).toBe(0);
        expect(sessions.calls('test-b', 7)).toBe(0);
        expect(sessions.calls('test-b', 8)).toBe(1);
    });

    test('una ruta encendida o apagada para una sesión solo cambia para ella', () => {
        sessions.setOverrides('test-a', [3], false);
        const ruta = { id: 3, activo: 1 };
        expect(sessions.isActive(ruta, sessions.overridesOf('test-a'))).toBe(false);
        expect(sessions.isActive(ruta, sessions.overridesOf('test-b'))).toBe(true);
        expect(sessions.isActive({ id: 4, activo: 0 }, sessions.overridesOf('test-a'))).toBe(false);
    });

    test('sin cambios propios no hay mapa de activaciones, así que la búsqueda de rutas sigue igual que siempre', () => {
        expect(sessions.overridesOf('nueva')).toBeNull();
    });

    test('el almacén no deja crecer una sesión por encima del límite y conserva lo que tenía', () => {
        sessions.setValue('grande', 'a', 1);
        const enorme = 'x'.repeat(sessions.MAX_STORE_BYTES);
        expect(() => sessions.setValue('grande', 'b', enorme)).toThrow(/exceed/);
        expect(sessions.storeOf('grande').values).toEqual({ a: 1 });
    });

    test('reiniciar una sesión vacía sus contadores, activaciones y almacén', () => {
        sessions.registerCall('s', 1);
        sessions.setOverrides('s', [1], false);
        sessions.setValue('s', 'k', 'v');
        sessions.reset('s');
        expect(sessions.describe('s')).toMatchObject({ counters: 0, overrides: 0, store_keys: 0 });
    });

    test('las sesiones sin uso caducan, pero la default no', () => {
        const anterior = process.env.MOCK_SERVER_SESSION_TTL_MINUTES;
        process.env.MOCK_SERVER_SESSION_TTL_MINUTES = '1';
        const ahora = Date.now();
        jest.spyOn(Date, 'now').mockReturnValue(ahora);
        sessions.fromRequest(peticion('efimera'));
        sessions.fromRequest(peticion());
        Date.now.mockReturnValue(ahora + 2 * 60 * 1000);
        expect(sessions.list().map((s) => s.id)).toEqual(['default']);
        Date.now.mockRestore();
        if (anterior === undefined) delete process.env.MOCK_SERVER_SESSION_TTL_MINUTES;
        else process.env.MOCK_SERVER_SESSION_TTL_MINUTES = anterior;
    });

    test('recorta un id desmesurado en vez de guardar lo que llegue', () => {
        expect(sessions.fromRequest(peticion('x'.repeat(500)))).toHaveLength(128);
    });
});
