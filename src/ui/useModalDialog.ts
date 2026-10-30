// Keyboard behaviour of a modal sheet, shared by the swap and pool reviews:
// focus moves to the heading when it opens, Escape closes it, and Tab stays
// inside it (it is modal).

import { useEffect, type RefObject } from 'react';

const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function useModalDialog(box: RefObject<HTMLElement>, first: RefObject<HTMLElement>, onClose: () => void): void {
  useEffect(() => { first.current?.focus(); }, [first]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { onClose(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      // Tab stops only: [tabindex="-1"] (the heading that takes initial focus) is not one.
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(TABBABLE));
      if (items.length === 0) return;
      const firstItem = items[0] as HTMLElement;
      const lastItem = items[items.length - 1] as HTMLElement;
      const active = document.activeElement;
      const onStop = active instanceof HTMLElement && items.includes(active);
      if (e.shiftKey && (active === firstItem || !onStop)) { e.preventDefault(); lastItem.focus(); }
      else if (!e.shiftKey && (active === lastItem || !onStop)) { e.preventDefault(); firstItem.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [box, onClose]);
}
