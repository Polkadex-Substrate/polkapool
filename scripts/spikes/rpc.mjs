// Minimal JSON-RPC over WebSocket for the spike scripts. Node 22 has a global
// WebSocket. Read-only use only: these scripts never sign or submit.

/**
 * @param {string} url
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {{ call: (method: string, params?: unknown[]) => Promise<unknown>, close: () => void }}
 */
export function rpcClient(url, { timeoutMs = 20000 } = {}) {
    if (typeof WebSocket !== 'function') {
        throw new Error(`This script needs a global WebSocket (Node 22 or newer). Found Node ${process.version}.`);
    }
    const ws = new WebSocket(url);
    let nextId = 1;
    /** @type {Error | null} */
    let stopped = null;
    /** @type {Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void, timer: ReturnType<typeof setTimeout>, method: string }>} */
    const pending = new Map();
    /** @type {(error: Error) => void} */
    let rejectOpen;
    /** @type {ReturnType<typeof setTimeout>} */
    let openTimer;
    /** @param {Error} error @param {boolean} [closeSocket] */
    function stop(error, closeSocket = true) {
        if (stopped) return;
        stopped = error;
        clearTimeout(openTimer);
        rejectOpen(error);
        for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); }
        pending.clear();
        if (closeSocket) { try { ws.close(); } catch { /* already closing */ } }
    }
    /** @type {Promise<void>} */
    const opened = new Promise((resolve, reject) => {
        rejectOpen = reject;
        openTimer = setTimeout(() => stop(new Error(`connection timed out after ${timeoutMs} ms`)), timeoutMs);
        ws.addEventListener('open', () => { if (!stopped) { clearTimeout(openTimer); resolve(); } });
    });
    // Shutdown may happen before a caller starts a read. The original promise
    // still rejects for callers, while this handler prevents an idle rejection.
    void opened.catch(() => {});
    ws.addEventListener('error', () => stop(new Error(`could not connect to ${url}`)));
    ws.addEventListener('close', () => stop(new Error('connection closed'), false));
    ws.addEventListener('message', (ev) => {
        /** @type {any} */
        let msg;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
        else p.resolve(msg.result);
    });
    /** @param {string} method @param {unknown[]} [params] @returns {Promise<unknown>} */
    async function call(method, params = []) {
        await opened;
        if (stopped) throw stopped;
        const id = nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method}: timed out after ${timeoutMs} ms`)); }, timeoutMs);
            pending.set(id, { resolve, reject, timer, method });
            try { ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })); }
            catch (error) { pending.delete(id); clearTimeout(timer); reject(error); }
        });
    }
    function close() { stop(new Error('connection closed')); }
    return { call, close };
}

/** @param {string} hex */
export function hexToBytes(hex) {
    const s = hex.replace(/^0x/, '');
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
    return out;
}

/** @param {Uint8Array} u8a */
export function bytesToHex(u8a) {
    return '0x' + Buffer.from(u8a).toString('hex');
}

/**
 * The byte at an index; a compact value cut short is an error, not zeros.
 * @param {Uint8Array} u8a @param {number} i
 */
export function byteAt(u8a, i) {
    const b = u8a[i];
    if (b === undefined) throw new RangeError(`compact value cut short at byte ${i}`);
    return b;
}

/**
 * Reads a SCALE compact integer. Returns [bytes used, value].
 * @param {Uint8Array} u8a @param {number} [at]
 * @returns {[number, number]}
 */
export function readCompact(u8a, at = 0) {
    const b = byteAt(u8a, at), mode = b & 3;
    if (mode === 0) return [1, b >> 2];
    if (mode === 1) return [2, (b | (byteAt(u8a, at + 1) << 8)) >> 2];
    if (mode === 2) return [4, Math.floor(((b | (byteAt(u8a, at + 1) << 8) | (byteAt(u8a, at + 2) << 16)) + byteAt(u8a, at + 3) * 0x1000000) / 4)];
    const n = (b >> 2) + 4;
    let v = 0n;
    for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(byteAt(u8a, at + 1 + i));
    return [1 + n, Number(v)];
}

/** @param {number} n */
export function u32le(n) {
    return '0x' + [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// The testnet values the app is configured with (src/config/networks.ts).
// test/unit/spikes.test.ts checks these stay equal to the config.
export const TESTNET_RPC = 'wss://polkadex-testnet.polkadex.ee';
export const TESTNET_GENESIS = '0xc8e4ae0edf9fb6ce7432ea680038880d10ed34723e86f3982b1c6be911e35880';
export const TESTNET_SPEC = 393;
