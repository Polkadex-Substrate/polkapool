// The React hooks that hand focus on (UI-11). The rules they use live in focusFallback.ts, which imports no React.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { lostFocus, planRescue } from './focusFallback.ts';

/** For a row component: if it unmounts while focus is inside it, plan the hand-over. */
export function useRescueFocus(ref: RefObject<HTMLElement>): void {
  useLayoutEffect(() => () => { const row = ref.current; if (row?.contains(document.activeElement)) planRescue(row); }, [ref]);
}

/**
 * Swap and Pool: Confirm replaces the sheet and the form with the tracker, so focus fell to body. The tracker's
 * heading takes focus once, only when the tracker appears while a review was open (a tracker restored at page
 * load is not the person's action). The heading describes itself with the first status line (UI-11 item 5a).
 */
export function useFocusTrackerAfterReview(reviewOpen: boolean, tracking: boolean): void {
  const was = useRef(false);
  useEffect(() => {
    if (tracking && was.current && lostFocus()) {
      const title = document.querySelector<HTMLElement>('.tracker-title');
      title?.focus({ preventScroll: true });
      // Native focus can leave a heading behind the sticky navigation.
      title?.scrollIntoView({ block: 'center' });
    }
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
