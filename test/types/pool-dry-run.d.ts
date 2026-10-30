// Types for the Mac pool dry-run script, imported by its offline test.
declare module '*pool-dry-run.mjs' {
  export function parseArgs(argv: string[]): { address: string; rpc: string; amount: string; side: 'PDEX' | 'USDT'; percent: number; shares: string | null; protectionBps: number; errors: string[] };
  export function dryRunReport(session: unknown, opts: { address: string; amount: string; side: 'PDEX' | 'USDT'; percent: number; shares: string | null; protectionBps: number }, hash: (d: Uint8Array) => Uint8Array): Promise<{ ok: boolean; lines: string[]; addPlan?: unknown; removePlan?: unknown; addIssue?: { code: string } | null; removeIssue?: { code: string } | null }>;
  export function tryDryRun(api: unknown, address: string, plan: unknown): Promise<string>;
}
