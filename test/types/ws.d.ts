// Minimal typing for the ws server used by test/chain/spikes-offline.test.ts
// (ws is a transitive dependency of @polkadot/api; no @types/ws installed).
declare module 'ws' {
  export interface ServerSocket {
    on(event: 'message', cb: (data: unknown) => void): void;
    send(data: string): void;
  }
  export class WebSocketServer {
    constructor(opts: { port: number; host: string });
    on(event: 'listening', cb: () => void): void;
    on(event: 'connection', cb: (ws: ServerSocket) => void): void;
    address(): unknown;
    close(): void;
  }
}
