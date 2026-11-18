import { useEffect, useRef, useState } from 'react';
import { useAppServices } from './AppServices.tsx';

/** How long "Copied." stays before the region empties (UI-17). */
export const COPIED_HOLD_MS = 5_000;

/**
 * The caller keys its copy control by record identity and value. "Copied" returns to idle after
 * `holdMs` (silently: the region empties, nothing takes focus); a failure never times out, since
 * the person may be selecting the text. `attempt` goes up on every finished copy: callers key
 * their message node by it so a second identical result is announced again.
 */
export function useClipboard(value: string, holdMs: number = COPIED_HOLD_MS) {
  const factories = useAppServices()?.factories;
  const timer = useRef<unknown>(null);
  const clearTimer = (): void => {
    if (timer.current === null) return;
    if (factories?.clearTimeout) factories.clearTimeout(timer.current); else globalThis.clearTimeout(timer.current as ReturnType<typeof setTimeout>);
    timer.current = null;
  };
  const field = useRef<HTMLTextAreaElement>(null), generation = useRef(0);
  const busy = useRef(false);
  const focusOwner = useRef<Element | null>(null);
  // A new attempt also restores selection after repeated synchronous failures.
  const [state, setState] = useState<{ phase: 'idle' | 'pending' | 'copied' | 'failed'; request: number; attempt: number }>({ phase: 'idle', request: 0, attempt: 0 });
  useEffect(() => () => { generation.current++; clearTimer(); }, []);
  // A changed value starts fresh feedback without remounting the control (a background update must not move focus).
  useEffect(() => { generation.current++; busy.current = false; clearTimer(); setState((s) => (s.phase === 'idle' ? s : { phase: 'idle', request: 0, attempt: s.attempt })); }, [value]);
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
    clearTimer();
    setState((s) => ({ phase: 'pending', request, attempt: s.attempt }));
    try {
      await navigator.clipboard.writeText(value);
      if (request === generation.current) {
        setState((s) => ({ phase: 'copied', request, attempt: s.attempt + 1 }));
        const back = (): void => { timer.current = null; setState((s) => (s.phase === 'copied' ? { phase: 'idle', request: 0, attempt: s.attempt } : s)); };
        timer.current = factories?.setTimeout ? factories.setTimeout(back, holdMs) : globalThis.setTimeout(back, holdMs);
      }
    } catch {
      if (request === generation.current) setState((s) => ({ phase: 'failed', request, attempt: s.attempt + 1 }));
    } finally { if (request === generation.current) busy.current = false; }
  }
  return { phase: state.phase, field, copy, attempt: state.attempt };
}
