// Starts `vite preview` on a built folder and waits until it answers.
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

export interface Preview { url: string; stop(): Promise<void> }

export async function startPreview(repoRoot: string, appRoot: string, distDir: string, port: number): Promise<Preview> {
  const url = `http://127.0.0.1:${port}/`;
  // Something already answering would make the wait below succeed against the
  // wrong server while ours exits with EADDRINUSE.
  const taken = await fetch(url).then(() => true, () => false);
  if (taken) throw new Error(`port ${port} is already in use; stop whatever is serving it and run again`);
  const vite = join(repoRoot, 'node_modules/vite/bin/vite.js');
  const child: ChildProcess = spawn(process.execPath, [vite, 'preview', '--outDir', distDir, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (d: Buffer) => { log += d.toString(); });
  child.stderr?.on('data', (d: Buffer) => { log += d.toString(); });
  let exited = false;
  child.on('exit', () => { exited = true; });
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (exited) throw new Error(`vite preview exited early:\n${log}`);
    try {
      const r = await fetch(url);
      if (r.ok) break;
    } catch { /* not listening yet */ }
    if (Date.now() > deadline) { child.kill('SIGKILL'); throw new Error(`vite preview did not answer within 30 s:\n${log}`); }
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    url,
    stop: () => new Promise<void>((resolve) => {
      if (exited) { resolve(); return; }
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    }),
  };
}
