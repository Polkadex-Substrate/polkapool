// A list of choices with listbox semantics and arrow-key navigation, shared by
// the Polkadex account picker and the Ethereum wallet picker. The options are
// buttons with role="option" (Enter and Space activate them natively); the
// list is one tab stop (roving tabindex): the selected option, else the first.

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

const OPTIONS = '[role="option"]';

function options(list: HTMLElement): HTMLElement[] {
  return Array.from(list.querySelectorAll<HTMLElement>(OPTIONS));
}

function rove(list: HTMLElement, current: HTMLElement | undefined): void {
  for (const o of options(list)) o.tabIndex = o === current ? 0 : -1;
}

/** Focus the tab stop of the first listbox inside `root`; false when there is none. */
export function focusListbox(root: HTMLElement): boolean {
  const target = root.querySelector<HTMLElement>(`[role="listbox"] ${OPTIONS}[tabindex="0"]`);
  if (!target) return false;
  target.focus();
  return true;
}

export function Listbox({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });
  // Preserve keyboard navigation during account refreshes or wallet announcements.
  // Outside the list, use the selected option (or first) as the entry point.
  useEffect(() => {
    const list = ref.current!;
    const all = options(list);
    const stop = all.find((o) => o === document.activeElement)
      ?? all.find((o) => o.getAttribute('aria-selected') === 'true') ?? all[0];
    rove(list, stop);
  });
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>): void => {
    // Let the input method and browser own composition and modified shortcuts.
    if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
    const all = options(e.currentTarget);
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (e.key === 'ArrowDown') next = (at + 1) % all.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + all.length) % all.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = all.length - 1;
    else {
      // Name prefixes move focus only; Enter/Space still select.
      if (!/^[\p{L}\p{N}]$/u.test(e.key)) { typed.current.text = ''; return; }
      const ordered = [...all.slice(at + 1), ...all.slice(0, at + 1)];
      const now = Date.now(), letter = e.key.toLowerCase();
      const previous = now - typed.current.at < 700 ? typed.current.text : '';
      let prefix = previous === letter ? letter : previous + letter;
      const matches = (option: HTMLElement) => option.textContent!.trim().toLowerCase().startsWith(prefix);
      // Extending a name keeps the current match; repeated initials cycle.
      let target = (prefix.length > letter.length ? all.slice(Math.max(at, 0)).concat(all.slice(0, Math.max(at, 0))) : ordered).find(matches);
      if (!target) { prefix = letter; target = ordered.find(matches); }
      typed.current = { text: prefix, at: now };
      if (target) { e.preventDefault(); target.focus(); }
      return;
    }
    typed.current.text = '';
    e.preventDefault();
    all[next]!.focus();
  };
  return (
    <ul ref={ref} role="listbox" aria-label={label} className={className} onKeyDown={onKeyDown}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) typed.current.text = ''; }}
      onFocus={(e) => rove(e.currentTarget, e.target as HTMLElement)}>
      {children}
    </ul>
  );
}
