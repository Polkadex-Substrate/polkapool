// Types for the Mac dry-run script, imported by its offline test.
declare module '*swap-dry-run.mjs' {
  export function parseArgs(argv: string[]): { address: string; rpc: string; amount: string; from: 'PDEX' | 'USDT'; protectionBps: number; errors: string[] };
  export function dryRunReport(session: unknown, opts: { address: string; amount: string; from: 'PDEX' | 'USDT'; protectionBps: number }, hash: (d: Uint8Array) => Uint8Array): Promise<{ ok: boolean; lines: string[]; plan?: unknown; call?: { callHex: string }; fee?: bigint | null; issue?: { code: string } | null }>;
  export function tryDryRun(api: unknown, address: string, plan: unknown): Promise<string>;
}
