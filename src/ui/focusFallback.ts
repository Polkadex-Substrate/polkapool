// Where focus goes when the element that had it goes away or has done its job (UI-11). Focus must never
// reach body after something the person just did. React-free (the hooks that use these rules are in focusHooks.ts) so the rules can be tested alone.
import { pageHeading } from './routeFocus.ts';

export type FocusCandidate = HTMLElement | null | undefined | (() => HTMLElement | null | undefined);

/** Connected, not hidden, not display none, not visibility hidden, not disabled. */
export function usable(el: HTMLElement): boolean {
  if (!el.isConnected || el.matches(':disabled')) return false;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (node.hasAttribute('hidden')) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || (node === el && style.visibility === 'hidden')) return false;
  }
  return true;
}

/** Focus the first usable candidate (functions are read when reached); returns it, or null and leaves focus alone. */
export function focusFirst(candidates: readonly FocusCandidate[]): HTMLElement | null {
  for (const c of candidates) {
    const el = typeof c === 'function' ? c() : c;
    if (el && usable(el)) { el.focus(); return el; }
  }
  return null;
}

let rescue: readonly FocusCandidate[] | null = null;

/** A row or card is going away with focus inside it: next row, else previous row, else its section heading, else the page heading. */
export function planRescue(row: HTMLElement): void {
  rescue = [row.nextElementSibling as HTMLElement | null, row.previousElementSibling as HTMLElement | null,
    () => row.closest('section')?.querySelector<HTMLElement>('h2'), () => pageHeading()];
}

/** Runs the plan once the list has re-rendered (so a section that vanished with its last row is not chosen). */
export function runRescue(): void {
  const plan = rescue; rescue = null;
  if (plan) focusFirst(plan);
}

/** Focus fell to body: the element that held it is gone. */
export const lostFocus = (): boolean => document.activeElement === document.body;
