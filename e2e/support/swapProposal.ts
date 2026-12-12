import type { COPY } from '../../src/copy/en.ts';

// A detached, inert copy for design review only. This must never run in the app.
export function swapProposal({ source, copy }: { source: HTMLElement; copy: typeof COPY }) {
  void copy;
  return source.cloneNode(true) as HTMLElement;
}
