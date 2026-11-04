// Types for the Mac fee-in-USDT script, imported by its offline test.
declare module '*fee-in-usdt-check.mjs' {
  export function parseArgs(argv: string[], env: Record<string, string | undefined>): { rpc: string; amount: string; from: 'PDEX' | 'USDT'; protectionBps: number; submit: boolean; suri: string; errors: string[] };
  export function feeCheck(
    input: { api: unknown; pair: unknown; address: string; plan: unknown; assetId: unknown; submit: boolean },
    deps?: { check: (registry: unknown) => unknown },
  ): Promise<{ ok: boolean; steps: Array<{ name: string; ok: boolean }>; lines: string[] }>;
}
