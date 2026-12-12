import type { COPY } from '../../src/copy/en.ts';

export type State = 'deposit' | 'withdrawal' | 'incoming' | 'outgoing';

// A detached copy for design comparison. Never change the mounted form.
export function layoutProposal({ source }: { source: HTMLElement; state: State; copy: typeof COPY }) {
  return source.cloneNode(true) as HTMLElement;
}
