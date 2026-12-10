const crypto = require('crypto');

const RELEASED = 'released';
const TIMEOUT = 'timeout';
const DISCONNECTED = 'disconnected';

let waiting = new Map();

const init = () => {
    for (const { finish } of waiting.values()) finish(DISCONNECTED);
    waiting = new Map();
};

const defaultTimeoutMs = () => Math.max(0, parseInt(process.env.MOCK_SERVER_WAIT_TIMEOUT_MS, 10) || 0);

const addToListAndWait = (element, { timeoutMs = 0, signal } = {}) => new Promise((resolve) => {
    let timer = null;
    const finish = (reason) => {
        if (!waiting.has(element.id)) return;
        waiting.delete(element.id);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        element.sleep = false;
        element.releasedBy = reason;
        resolve(reason);
    };
    const onAbort = () => finish(DISCONNECTED);

    element.sleep = true;
    element.timeoutMs = timeoutMs > 0 ? timeoutMs : 0;
    element.expiresAt = timeoutMs > 0 ? new Date(Date.now() + timeoutMs).toISOString() : null;
    waiting.set(element.id, { element, finish });

    if (signal?.aborted) return finish(DISCONNECTED);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs > 0) timer = setTimeout(() => finish(TIMEOUT), timeoutMs);
});

const wakeUp = (id, customResponse = null) => {
    const entry = waiting.get(id);
    if (!entry) return false;
    if (customResponse !== null) entry.element.customResponse = customResponse;
    entry.finish(RELEASED);
    return true;
};

const getList = () => Array.from(waiting.values(), ({ element }) => element);

const generateUUID = () => crypto.randomUUID();

module.exports = {
    DISCONNECTED,
    RELEASED,
    TIMEOUT,
    addToListAndWait,
    defaultTimeoutMs,
    generateUUID,
    getList,
    init,
    wakeUp
};
