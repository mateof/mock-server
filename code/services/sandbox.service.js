const { newQuickJSWASMModuleFromVariant } = require('quickjs-emscripten-core');

const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const STACK_LIMIT_BYTES = 1024 * 1024;
const COLLECT_GRACE_MS = 200;
const SETUP_LIMIT_MS = 2000;

let engine = null;
let loading = null;

function ready() {
    if (!loading) {
        const base = require('@jitl/quickjs-wasmfile-release-sync');
        const variant = {
            ...(base.default || base),
            importModuleLoader: () => Promise.resolve(require('@jitl/quickjs-wasmfile-release-sync/emscripten-module'))
        };
        loading = newQuickJSWASMModuleFromVariant(variant).then((module) => {
            engine = module;
            return module;
        });
    }
    return loading;
}

function isReady() {
    return engine !== null;
}

function describeError(dumped, { timedOut, timeoutMs }) {
    if (timedOut) return `Script execution timed out after ${timeoutMs}ms`;
    if (dumped && typeof dumped === 'object') {
        if (/out of memory/i.test(String(dumped.message))) return 'The script ran out of memory and was stopped';
        if (dumped.message) return String(dumped.message);
    }
    return typeof dumped === 'string' ? dumped : 'Unknown error';
}

function evalIn(ctx, code, filename) {
    const result = ctx.evalCode(code, filename);
    if (result.error) {
        const error = ctx.dump(result.error);
        result.error.dispose();
        return { error };
    }
    const value = ctx.dump(result.value);
    result.value.dispose();
    return { value };
}

function evaluate({ setup = '', code, collect = null, input = null, timeoutMs = 1000 }) {
    if (!engine) {
        return { ok: false, error: 'The script engine is still starting, try again in a moment', thrown: null, collected: null };
    }
    const runtime = engine.newRuntime();
    runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
    runtime.setMaxStackSize(STACK_LIMIT_BYTES);
    let deadline = Date.now() + SETUP_LIMIT_MS;
    runtime.setInterruptHandler(() => Date.now() > deadline);
    const ctx = runtime.newContext();
    try {
        const text = ctx.newString(JSON.stringify(input));
        ctx.setProp(ctx.global, '__inputText', text);
        text.dispose();

        if (setup) {
            const prepared = evalIn(ctx, setup, 'setup.js');
            if (prepared.error) throw new Error(`Sandbox setup failed: ${describeError(prepared.error, {})}`);
        }

        deadline = Date.now() + timeoutMs;
        const outcome = evalIn(ctx, code, 'script.js');
        const timedOut = Boolean(outcome.error) && /interrupted/i.test(String(outcome.error.message || outcome.error));

        let collected = null;
        if (collect) {
            deadline = Date.now() + COLLECT_GRACE_MS;
            const gathered = evalIn(ctx, collect, 'collect.js');
            collected = gathered.error ? null : gathered.value;
        }

        if (outcome.error) {
            return { ok: false, error: describeError(outcome.error, { timedOut, timeoutMs }), thrown: outcome.error, collected };
        }
        return { ok: true, value: outcome.value, collected };
    } finally {
        ctx.dispose();
        runtime.dispose();
    }
}

function preludeSource(fn, ...extra) {
    return `${extra.join('\n')}\n(${fn.toString()})(JSON.parse(globalThis.__inputText));`;
}

module.exports = { evaluate, isReady, preludeSource, ready };
