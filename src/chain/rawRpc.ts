// A small JSON-RPC client over one WebSocket, for the independent cross-check
// endpoints (LLD 3.5a). It needs no metadata: reserves are read with a raw
// state_call of AssetConversionApi_get_reserves, encoded and decoded by the
// hand-written SCALE code in core (tested against the testnet bytes). The
// WebSocket constructor and timers are injected so tests use fakes; natives
// are called unbound (explorer 2026-10-22 rule).

export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'error' | 'close', cb: (ev: { data?: unknown }) => void): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface RawRpcDeps {
  socket: SocketFactory;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  timeoutMs?: number;
}

export interface RawRpc {
  readonly url: string;
  call<T = unknown>(method: string, params?: unknown[]): Promise<T>;
  /** False once the socket errored or closed; the owner opens a new client (no silent freeze, UX rule 7.2e). */
  alive(): boolean;
  close(): void;
}

export class RpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RpcError';
  }
}

export function rawRpc(url: string, deps: RawRpcDeps): RawRpc {
  const { setTimeout: later, clearTimeout: cancel } = deps;
  const ms = deps.timeoutMs ?? 8000;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: unknown; method: string }>();
  let nextId = 1;
  let closed = false;
  let dead: string | null = null; // set once the socket errors or closes: later calls fail at once, never hang
  let ws: SocketLike;
  const failAll = (why: string): void => {
    for (const [id, p] of pending) { cancel(p.timer); p.reject(new RpcError(`${p.method}: ${why}`)); pending.delete(id); }
  };
  const opened = new Promise<void>((resolve, reject) => {
    try {
      ws = deps.socket(url);
    } catch (e) {
      reject(new RpcError(`could not open ${url}: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    const t = later(() => reject(new RpcError(`no connection to ${url} within ${ms} ms`)), ms);
    ws.addEventListener('open', () => { cancel(t); resolve(); });
    ws.addEventListener('error', () => { cancel(t); dead = 'connection error'; reject(new RpcError(`connection error ${url}`)); failAll(dead); });
    ws.addEventListener('close', () => { cancel(t); dead = dead ?? 'connection closed'; reject(new RpcError(`connection closed ${url}`)); failAll(dead); });
    ws.addEventListener('message', (ev) => {
      let msg: { id?: unknown; result?: unknown; error?: { message?: string } };
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (typeof msg.id !== 'number') return;
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      cancel(p.timer);
      if (msg.error) p.reject(new RpcError(`${p.method}: ${msg.error.message ?? 'error'}`));
      else p.resolve(msg.result);
    });
  });
  // An unhandled rejection here would be noise: every call awaits `opened` and sees the error.
  opened.catch(() => {});

  return {
    url,
    async call<T>(method: string, params: unknown[] = []): Promise<T> {
      if (closed) throw new RpcError(`${method}: client closed`);
      await opened;
      if (dead) throw new RpcError(`${method}: ${dead}`);
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = later(() => { pending.delete(id); reject(new RpcError(`${method}: no answer within ${ms} ms`)); }, ms);
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, method });
        try {
          ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
        } catch (e) {
          pending.delete(id);
          cancel(timer);
          reject(new RpcError(`${method}: send failed: ${e instanceof Error ? e.message : String(e)}`));
        }
      });
    },
    alive: () => !closed && dead === null,
    close(): void {
      closed = true;
      failAll('client closed');
      try { ws?.close(); } catch { /* ignore */ }
    },
  };
}
