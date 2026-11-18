// @vitest-environment happy-dom
// The focus fallback helper (UI-11): focus the first candidate that is connected, visible and not disabled.
import { afterEach, expect, test } from 'vitest';
import { focusFirst, usable } from '../../src/ui/focusFallback.ts';

afterEach(() => { document.body.innerHTML = ''; });
function el(html: string): HTMLElement { document.body.insertAdjacentHTML('beforeend', html); return document.body.lastElementChild as HTMLElement; }

test('the first usable candidate takes focus and is returned', () => {
  const a = el('<button id="a">a</button>'), b = el('<button id="b">b</button>');
  expect(focusFirst([a, b])).toBe(a); expect(document.activeElement).toBe(a);
});
test('disconnected, hidden, display none, visibility hidden, disabled and null candidates are skipped', () => {
  const gone = el('<button>gone</button>'); gone.remove();
  const hidden = el('<button hidden>h</button>'), none = el('<button style="display:none">n</button>'), invisible = el('<button style="visibility:hidden">v</button>');
  const disabled = el('<button disabled>d</button>'), inHidden = el('<div style="display:none"><button id="deep">x</button></div>').firstElementChild as HTMLElement;
  const ok = el('<li tabindex="-1">ok</li>');
  expect(focusFirst([null, undefined, gone, hidden, none, invisible, disabled, inHidden, ok])).toBe(ok);
  expect(document.activeElement).toBe(ok);
});
test('a candidate may be a function, read at the moment of use', () => {
  const late = el('<button>late</button>'); let calls = 0;
  expect(focusFirst([() => { calls++; return null; }, () => late])).toBe(late); expect(calls).toBe(1);
});
test('nothing usable leaves focus where it is and returns null', () => {
  const stay = el('<button>stay</button>'); stay.focus();
  expect(focusFirst([null, el('<button disabled>d</button>')])).toBeNull(); expect(document.activeElement).toBe(stay);
  expect(usable(el('<button>fine</button>'))).toBe(true);
});
