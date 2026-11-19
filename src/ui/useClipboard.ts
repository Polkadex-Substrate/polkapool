import { useEffect, useRef, useState } from 'react';

/** The caller keys its copy control by record identity and value. */
export function useClipboard(value: string) {
  const field = useRef<HTMLTextAreaElement>(null), generation = useRef(0);
  const busy = useRef(false);
  const focusOwner = useRef<Element | null>(null);
  // A new attempt also restores selection after repeated synchronous failures.
  const [state, setState] = useState<{ phase: 'idle' | 'pending' | 'copied' | 'failed'; request: number }>({ phase: 'idle', request: 0 });
  useEffect(() => () => { generation.current++; }, []);
  // A changed value starts fresh feedback without remounting the control (a background update must not move focus).
  useEffect(() => { generation.current++; busy.current = false; setState((s) => (s.phase === 'idle' ? s : { phase: 'idle', request: 0 })); }, [value]);
  useEffect(() => {
    if (state.phase === 'failed' && document.activeElement === focusOwner.current) { field.current!.focus(); field.current!.select(); }
  }, [state]);

  async function copy() {
    // Keep the button focusable with aria-disabled. A synchronous guard also
    // blocks repeated keyboard/click events before React renders progress.
    if (busy.current) return;
    busy.current = true;
    // A delayed rejection must not take focus back from another control.
    focusOwner.current = document.activeElement;
    const request = ++generation.current;
    setState({ phase: 'pending', request });
    try {
      await navigator.clipboard.writeText(value);
      if (request === generation.current) setState({ phase: 'copied', request });
    } catch {
      if (request === generation.current) setState({ phase: 'failed', request });
    } finally { if (request === generation.current) busy.current = false; }
  }
  return { phase: state.phase, field, copy };
}
