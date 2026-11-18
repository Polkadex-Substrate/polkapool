// Where focus goes when the element that had it goes away or has done its job (UI-11). Focus must never
// reach body after something the person just did. React-free so the rules can be tested alone.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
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

/** For a row component: if it unmounts while focus is inside it, plan the hand-over. */
export function useRescueFocus(ref: RefObject<HTMLElement>): void {
  useLayoutEffect(() => () => { const row = ref.current; if (row?.contains(document.activeElement)) planRescue(row); }, [ref]);
}

const lostFocus = (): boolean => document.activeElement === document.body || document.activeElement === null;

/**
 * Swap and Pool: Confirm replaces the sheet and the form with the tracker, so focus fell to body. The tracker's
 * heading takes focus once, only when the tracker appears while a review was open (a tracker restored at page
 * load is not the person's action). The heading describes itself with the first status line (UI-11 item 5a).
 */
export function useFocusTrackerAfterReview(reviewOpen: boolean, tracking: boolean): void {
  const was = useRef(false);
  useEffect(() => {
    if (tracking && was.current && lostFocus()) document.querySelector<HTMLElement>('.tracker-title')?.focus();
    was.current = reviewOpen && !tracking;
  });
}

/** Move: after Confirm in the review sheet a new move record exists and the sheet is gone; its heading takes focus (item 5c). */
export function useFocusMoveAfterReview(reviewOpen: boolean, recordId: string | null): void {
  const was = useRef<{ record: string | null } | null>(null);
  useEffect(() => {
    if (reviewOpen) { was.current ??= { record: recordId }; return; }
    const before = was.current; was.current = null;
    if (before && recordId !== null && recordId !== before.record && lostFocus()) document.querySelector<HTMLElement>('.move-card .move-progress h2')?.focus();
  });
}
