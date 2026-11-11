import { useEffect, useRef, useState } from 'react';

/** The caller keys its copy control by record identity and value. */
export function useClipboard(value: string) {
  const field = useRef<HTMLTextAreaElement>(null), generation = useRef(0);
  const busy = useRef(false);
  // A new attempt also restores selection after repeated synchronous failures.
  const [state, setState] = useState<{ phase: 'idle' | 'pending' | 'copied' | 'failed'; request: number }>({ phase: 'idle', request: 0 });
  useEffect(() => () => { generation.current++; }, []);
  useEffect(() => {
    if (state.phase === 'failed') { field.current!.focus(); field.current!.select(); }
  }, [state]);

  async function copy() {
    // Keep the button focusable with aria-disabled. A synchronous guard also
    // blocks repeated keyboard/click events before React renders progress.
    if (busy.current) return;
    busy.current = true;
    const request = ++generation.current;
    setState({ phase: 'pending', request });
    try {
      await navigator.clipboard.writeText(value);
      if (request === generation.current) setState({ phase: 'copied', request });
    } catch {
      if (request === generation.current) setState({ phase: 'failed', request });
    } finally { busy.current = false; }
  }
  return { phase: state.phase, field, copy };
}
