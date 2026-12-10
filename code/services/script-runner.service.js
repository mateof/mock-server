/**
 * Script Runner Service
 *
 * Ejecuta los scripts de transformación de las rutas proxy dentro de un
 * sandbox `vm`, con una API inspirada en la pestaña Scripts de Postman (`ms.*`).
 *
 * Hay dos momentos:
 *   - pre-request : transforma la petición antes de enviarla al backend y
 *                   puede cortocircuitarla con ms.respond(...)
 *   - post-response: transforma la respuesta del backend antes de devolverla
 *
 * Las mismas advertencias que en criteria-evaluator.service.js: `vm` no es un
 * sandbox de seguridad, es un aislamiento de conveniencia. La lista negra de
 * patrones y el timeout limitan los accidentes, no a un atacante decidido.
 * Quien puede escribir scripts aquí es quien tiene acceso al panel.
 */

const vm = require('vm');
const sandbox = require('./sandbox.service');
const { msPrelude } = require('./script-prelude');
const sessionService = require('./session.service');
const traceContext = require('./trace-context');

const SCRIPT_TIMEOUT_MS = 1000;
const MAX_SCRIPT_LENGTH = 20000;
const PRELUDE = sandbox.preludeSource(msPrelude);

function validateScript(script) {
    if (script === null || script === undefined || script === '') {
        return { valid: true, empty: true };
    }
    if (typeof script !== 'string') {
        return { valid: false, error: 'El script debe ser texto' };
    }
    const trimmed = script.trim();
    if (trimmed.length === 0) {
        return { valid: true, empty: true };
    }
    if (trimmed.length > MAX_SCRIPT_LENGTH) {
        return { valid: false, error: `El script excede el límite de ${MAX_SCRIPT_LENGTH} caracteres` };
    }
    try {
        new vm.Script(trimmed);
    } catch (e) {
        return { valid: false, error: `Error de sintaxis: ${e.message}` };
    }
    return { valid: true, empty: false };
}

let environmentService = null;

function environment() {
    if (!environmentService) {
        try {
            environmentService = require('./environment.service');
        } catch (e) {
            environmentService = { activo: () => ({ name: null, vars: {} }), fijar: async () => {} };
        }
    }
    return environmentService;
}

function envSnapshot() {
    const activo = environment().activo() || {};
    return { name: activo.name || null, vars: { ...(activo.vars || {}) } };
}

function applyEnvSets(sets) {
    for (const { key, value } of sets || []) {
        environment().fijar(key, value).catch(e =>
            console.error(`[ENV] No se pudo guardar ${key}: ${e.message}`));
    }
}

function syncVars(target, source) {
    if (!target || !source) return;
    for (const key of Object.keys(target)) {
        if (!Object.prototype.hasOwnProperty.call(source, key)) delete target[key];
    }
    Object.assign(target, source);
}

function sessionFor(ctx) {
    return sessionService.normalize(ctx.session || traceContext.session());
}

function saveStore(session, before, after) {
    if (!after) return null;
    if (JSON.stringify(after) === before) return null;
    try {
        sessionService.replaceStore(session, after);
        return null;
    } catch (e) {
        return e.message;
    }
}

function execute(script, input) {
    const before = JSON.stringify(input.store);
    const run = sandbox.evaluate({
        setup: PRELUDE,
        code: script,
        collect: 'JSON.stringify(globalThis.__msCollect())',
        input,
        timeoutMs: SCRIPT_TIMEOUT_MS
    });
    const state = run.collected ? JSON.parse(run.collected) : null;
    if (state) applyEnvSets(state.envSets);
    const completed = run.ok || Boolean(state && state.shortCircuit);
    const storeError = state && completed ? saveStore(input.session, before, state.store) : null;
    if (storeError) {
        return { success: false, error: storeError, logs: state.logs };
    }
    if (state && state.shortCircuit) {
        return { success: true, logs: state.logs, shortCircuit: state.shortCircuit, state };
    }
    if (!run.ok) {
        return { success: false, error: run.error, logs: state ? state.logs : [] };
    }
    return { success: true, logs: state.logs, state };
}

function runRequestScript(script, ctx) {
    const validation = validateScript(script);
    if (!validation.valid) {
        return { success: false, error: validation.error, logs: [] };
    }
    if (validation.empty) {
        return { success: true, logs: [], result: null };
    }

    const outcome = execute(script, {
        mode: 'request',
        session: sessionFor(ctx),
        store: sessionService.storeOf(sessionFor(ctx)),
        method: ctx.method,
        path: ctx.path,
        query: ctx.query || {},
        headers: ctx.headers || {},
        bodyText: ctx.bodyText == null ? '' : String(ctx.bodyText),
        vars: ctx.vars || {},
        env: envSnapshot()
    });
    if (outcome.state) syncVars(ctx.vars, outcome.state.vars);
    if (!outcome.success) return outcome;
    if (outcome.shortCircuit) return { success: true, logs: outcome.logs, shortCircuit: outcome.shortCircuit };

    const { method, path, query, headers, body, vars } = outcome.state;
    return { success: true, logs: outcome.logs, result: { method, path, query, headers, body, vars: ctx.vars || vars } };
}

function runResponseScript(script, ctx) {
    const validation = validateScript(script);
    if (!validation.valid) {
        return { success: false, error: validation.error, logs: [] };
    }
    if (validation.empty) {
        return { success: true, logs: [], result: null };
    }

    const request = ctx.request || {};
    const outcome = execute(script, {
        mode: 'response',
        session: sessionFor(ctx),
        store: sessionService.storeOf(sessionFor(ctx)),
        status: ctx.status,
        headers: ctx.headers || {},
        bodyText: ctx.bodyText == null ? '' : String(ctx.bodyText),
        request: {
            method: request.method,
            path: request.path,
            headers: request.headers || {},
            query: request.query || {},
            bodyText: request.bodyText == null ? '' : String(request.bodyText)
        },
        vars: ctx.vars || {},
        env: envSnapshot()
    });
    if (outcome.state) syncVars(ctx.vars, outcome.state.vars);
    if (!outcome.success) return outcome;

    const { status, headers, body, vars } = outcome.state;
    return { success: true, logs: outcome.logs, result: { status, headers, body, vars: ctx.vars || vars } };
}

/**
 * Aplica una lista declarativa [{action:'set'|'remove', name, value}] sobre un
 * objeto de cabeceras o de parámetros. Devuelve el número de cambios.
 */
function applyKeyValueRules(target, rules, { lowercase = false } = {}) {
    if (!rules) return 0;

    let parsed = rules;
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch (e) {
            return 0;
        }
    }
    if (!Array.isArray(parsed)) return 0;

    let changes = 0;
    for (const rule of parsed) {
        if (!rule || !rule.name) continue;
        const name = lowercase ? String(rule.name).toLowerCase() : String(rule.name);
        if (rule.action === 'remove') {
            if (Object.prototype.hasOwnProperty.call(target, name)) {
                delete target[name];
                changes++;
            }
        } else if (rule.action === 'set') {
            target[name] = rule.value == null ? '' : String(rule.value);
            changes++;
        }
    }
    return changes;
}

/**
 * Documentación de la API disponible, para el modal de ayuda del panel.
 *
 * Solo devuelve la firma de cada llamada y la clave de traducción: el panel
 * está en tres idiomas y una tabla escrita aquí saldría siempre en el mismo.
 */
function getApiReference() {
    return {
        request: [
            { call: 'ms.request.method', key: 'apiReqMethod' },
            { call: 'ms.request.path', key: 'apiReqPath' },
            { call: 'ms.request.headers.get(k) / .has(k)', key: 'apiReqHeaderGet' },
            { call: 'ms.request.headers.add({key, value})', key: 'apiReqHeaderAdd' },
            { call: 'ms.request.headers.remove(k)', key: 'apiReqHeaderRemove' },
            { call: 'ms.request.headers.all() / .toObject()', key: 'apiReqHeaderAll' },
            { call: 'ms.request.url.query.add({key, value})', key: 'apiReqQueryAdd' },
            { call: 'ms.request.url.query.remove(k)', key: 'apiReqQueryRemove' },
            { call: 'ms.request.body.json()', key: 'apiReqBodyJson' },
            { call: 'ms.request.body.text()', key: 'apiReqBodyText' },
            { call: 'ms.request.body.set(v)', key: 'apiReqBodySet' },
            { call: 'ms.respond(code, body, headers)', key: 'apiRespond' }
        ],
        response: [
            { call: 'ms.response.code', key: 'apiResCode' },
            { call: 'ms.response.json()', key: 'apiResJson' },
            { call: 'ms.response.text()', key: 'apiResText' },
            { call: 'ms.response.setBody(v)', key: 'apiResSetBody' },
            { call: 'ms.response.headers.add({key, value})', key: 'apiResHeaderAdd' },
            { call: 'ms.response.headers.remove(k)', key: 'apiResHeaderRemove' },
            { call: 'ms.request.*', key: 'apiResRequest' }
        ],
        shared: [
            { call: 'ms.variables.set(k, v) / .get(k)', key: 'apiVariables' },
            { call: 'ms.store.set(k, v) / .get(k)', key: 'apiStore' },
            { call: "ms.store.collection('orders').insert(obj)", key: 'apiStoreCollection' },
            { call: 'ms.session', key: 'apiSession' },
            { call: 'console.log(...)', key: 'apiConsole' },
            { call: 'atob() / btoa()', key: 'apiBase64' }
        ]
    };
}

/**
 * Definiciones TypeScript del API, para el autocompletado del editor.
 *
 * Viven aquí, pegadas a la implementación del sandbox, y no en el frontend:
 * quien añada un método a `ms` tiene el tipo tres pantallas más arriba y no en
 * otro fichero que se olvidará de tocar.
 *
 * Solo se declara lo que el sandbox ofrece de verdad. El editor se configura
 * sin la librería del DOM, así que no sugerirá `document`, `fetch` ni
 * `setTimeout`, que aquí no existen.
 */
function getTypeDefinitions() {
    return `
/** Lista de pares clave/valor (cabeceras o parámetros de query) */
interface MsKeyValueList {
    /** Devuelve el valor, o null si no está */
    get(key: string): string | null;
    /** ¿Existe la clave? */
    has(key: string): boolean;
    /** Fija el valor, creándolo si no existía */
    set(key: string, value: string): MsKeyValueList;
    /** Añade o sustituye. Al estilo Postman: add({ key, value }) */
    add(item: { key: string; value: string }): MsKeyValueList;
    add(key: string, value: string): MsKeyValueList;
    /** Igual que add */
    upsert(item: { key: string; value: string }): MsKeyValueList;
    /** Elimina la clave */
    remove(key: string): MsKeyValueList;
    /** Vacía la lista entera */
    clear(): MsKeyValueList;
    /** Todas las entradas */
    all(): Array<{ key: string; value: string }>;
    /** Todas las entradas como objeto */
    toObject(): { [key: string]: string };
    /** Recorre las entradas */
    each(fn: (item: { key: string; value: string }) => void): MsKeyValueList;
    /** Número de entradas */
    count(): number;
}

/** Cuerpo de la petición o de la respuesta */
interface MsBody {
    /** El cuerpo como texto */
    text(): string;
    /** El cuerpo parseado, o null si no es JSON. Modificar el objeto devuelto cambia el cuerpo */
    json(): any;
    /** Sustituye el cuerpo entero. Un objeto se serializa como JSON */
    set(value: any): MsBody;
    /** ¿El cuerpo es JSON válido? */
    isJson(): boolean;
}

/** La petición que se enviará al backend */
interface MsRequest {
    /** Método HTTP en mayúsculas. Se puede cambiar */
    method: string;
    /** Path que se enviará, sin query string. Se puede cambiar */
    path: string;
    url: {
        path: string;
        /** Parámetros de query */
        query: MsKeyValueList;
    };
    /** Cabeceras de la petición. No distinguen mayúsculas */
    headers: MsKeyValueList;
    /** Cuerpo de la petición. Solo se reserializa si lo tocas */
    body: MsBody;
    /** El cuerpo de la petición ya parseado. Solo en el script de respuesta */
    json?(): any;
    /** El cuerpo de la petición como texto. Solo en el script de respuesta */
    text?(): string;
}

/** La respuesta del backend. Solo en el script de respuesta */
interface MsResponse {
    /** Código de estado. Se puede cambiar */
    code: number;
    /** Alias de code */
    status: number;
    /** Cabeceras de la respuesta */
    headers: MsKeyValueList;
    /** El cuerpo parseado. Modificar el objeto devuelto cambia la respuesta */
    json(): any;
    /** El cuerpo como texto */
    text(): string;
    /** Sustituye el cuerpo entero */
    setBody(value: any): MsBody;
    /** El cuerpo, con la misma API que el de la petición */
    body: MsBody;
}

interface MsConsole {
    log(...args: any[]): void;
    info(...args: any[]): void;
    warn(...args: any[]): void;
    error(...args: any[]): void;
}

/** Variables del entorno activo. Editables desde el panel y desde aquí. */
interface MsEnv {
    /** Valor de la variable, o null si no está definida en el entorno activo */
    get(key: string): string | null;
    /** ¿Está definida? */
    has(key: string): boolean;
    /** La fija en el entorno activo. Persiste: la siguiente ruta la verá */
    set(key: string, value: string): string;
    /** Nombre del entorno activo */
    name(): string | null;
    /** Todas las variables del entorno activo */
    all(): { [key: string]: string };
}

/** Una colección guardada en el almacén: los elementos llevan un id */
interface MsCollection {
    /** Todos los elementos */
    list(): any[];
    /** El elemento con ese id, o null */
    get(id: string | number): any | null;
    /** Los elementos que cumplen la condición */
    find(predicate: (item: any) => boolean): any[];
    /** Número de elementos */
    count(): number;
    /** Añade un elemento. Sin id, se le da el siguiente número. Devuelve el elemento guardado */
    insert(item: any): any;
    /** Mezcla los campos en el elemento. Devuelve el resultado, o null si no existe */
    update(id: string | number, patch: any): any | null;
    /** Sustituye el elemento conservando su id. Devuelve el resultado, o null si no existe */
    replace(id: string | number, item: any): any | null;
    /** Borra el elemento. true si existía */
    remove(id: string | number): boolean;
    /** Vacía la colección */
    clear(): void;
}

/** Almacén que dura entre peticiones, uno por sesión (cabecera X-Mock-Session) */
interface MsStore {
    /** Valor guardado, o null */
    get(key: string): any;
    /** Guarda un valor (cualquier cosa que se pueda pasar a JSON) */
    set(key: string, value: any): any;
    has(key: string): boolean;
    /** Borra el valor. true si existía */
    remove(key: string): boolean;
    keys(): string[];
    all(): { [key: string]: any };
    /** Vacía los valores y las colecciones de la sesión */
    clear(): void;
    /** Colección con nombre, para montar un CRUD */
    collection(name: string): MsCollection;
}

interface Ms {
    /** La petición. En el script de respuesta es de solo lectura */
    request: MsRequest;
    /** La respuesta del backend. SOLO disponible en el script de respuesta */
    response: MsResponse;
    /** Datos compartidos entre el script de petición y el de respuesta */
    variables: MsKeyValueList;
    /** Variables del entorno activo */
    env: MsEnv;
    /** Almacén de la sesión: sobrevive entre peticiones */
    store: MsStore;
    /** Sesión de la petición (cabecera X-Mock-Session), o 'default' */
    session: string;
    /** Escribe en la consola del panel */
    console: MsConsole;
    /**
     * Responde sin llamar al backend y corta la ejecución.
     * SOLO disponible en el script de petición.
     * No lo envuelvas en try/catch: corta lanzando una marca interna.
     */
    respond(code: number, body?: any, headers?: { [key: string]: string }): never;
}

declare const ms: Ms;

/** Atajo de ms.respond. Solo en el script de petición */
declare function respond(code: number, body?: any, headers?: { [key: string]: string }): never;

/** Escribe en la consola del panel */
declare const console: MsConsole;

/** Decodifica Base64 */
declare function atob(encoded: string): string;
/** Codifica en Base64 */
declare function btoa(text: string): string;
`.trim();
}

module.exports = {
    validateScript,
    runRequestScript,
    runResponseScript,
    applyKeyValueRules,
    getApiReference,
    getTypeDefinitions,
    SCRIPT_TIMEOUT_MS,
    MAX_SCRIPT_LENGTH
};
