// @vitest-environment happy-dom
// #333: focus that moves up the page must land below the top bar while the bar is sticky. The app shell keeps
// --sticky-top on the root element at the bar's height while it is sticky (0 otherwise), and the stylesheet
// turns it into scroll-padding-top so the browser's own focus scroll leaves room for the bar. happy-dom does
// not lay pages out, so the bar's box and position are stubbed, and the resize observer is a fake.
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { blake2AsU8a } from '@polkadot/util-crypto';
import type { AppServiceFactories } from '../../src/ui/factories.ts';
import { UNKEYED_TESTNET as TESTNET } from '../helpers/unkeyedTestnet.ts';
import { fakeSession, flush, manualTimers, memoryStorage } from '../helpers/fakeSession.ts';
import { App } from '../../src/App.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.style.removeProperty('--sticky-top'); });

const stickyTop = () => document.documentElement.style.getPropertyValue('--sticky-top');

class FakeObserver {
  static all: FakeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  readonly callback: () => void;
  constructor(callback: () => void) { this.callback = callback; FakeObserver.all.push(this); }
  observe(el: Element) { this.observed.push(el); }
  unobserve() {}
  disconnect() { this.disconnected = true; }
}

async function mount() {
  const f = fakeSession(), timers = manualTimers();
  const factories: AppServiceFactories = { connect: async () => f.session, loadHash: async () => (b) => blake2AsU8a(b, 512), win: null, storage: memoryStorage(), ...timers, now: () => 1, random: () => 0.5, randomId: () => 'unused' };
  const view = render(<App net={TESTNET} build={{ version: 'test', commit: 'abc', network: TESTNET.id }} framed={false} pathGateway={false} configOk factories={factories} />);
  await act(async () => { await flush(); });
  const bar = document.querySelector<HTMLElement>('.topbar')!;
  let height = 69;
  bar.getBoundingClientRect = () => ({ height }) as DOMRect;
  return { view, bar, setHeight: (h: number) => { height = h; } };
}

test('a sticky top bar sets --sticky-top to its height, and a resize of the window updates it', async () => {
  const { bar, setHeight } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('69px');
  setHeight(127); // the bar wraps to two rows from 640 to 900 px
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('127px');
});

test('a top bar that scrolls with the page, or no top bar, leaves no room', async () => {
  const { bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('69px');
  bar.style.position = 'relative';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('0px');
  bar.style.position = 'sticky';
  bar.classList.remove('topbar');
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('0px');
});

test('the bar is watched for size changes, and the measure is fresh before a key moves focus', async () => {
  FakeObserver.all = [];
  vi.stubGlobal('ResizeObserver', FakeObserver);
  const { bar, setHeight } = await mount();
  const observer = FakeObserver.all.find(o => o.observed.includes(bar));
  expect(observer).toBeDefined();
  bar.style.position = 'sticky';
  setHeight(127);
  observer!.callback();
  expect(stickyTop()).toBe('127px');
  // A page can make the bar scroll with it (Pool at large text) without any resize: Tab still measures first.
  bar.style.position = 'relative';
  fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true });
  expect(stickyTop()).toBe('0px');
});

test('without ResizeObserver the window resize still keeps the measure', async () => {
  vi.stubGlobal('ResizeObserver', undefined);
  const { bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('69px');
});

test('unmounting the app stops watching and removes the property', async () => {
  FakeObserver.all = [];
  vi.stubGlobal('ResizeObserver', FakeObserver);
  const { view, bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('69px');
  view.unmount();
  expect(stickyTop()).toBe('');
  expect(FakeObserver.all.some(o => o.observed.includes(bar) && o.disconnected)).toBe(true);
  fireEvent(window, new Event('resize'));
  fireEvent.keyDown(document.body, { key: 'Tab' });
  expect(stickyTop()).toBe('');
});

// Review of #352: the root scroll padding also applied when focus returned to a control inside the sticky bar
// (closing the wallet menu at scroll 433 moved Chromium to 33). While focus moves into the bar there is no room
// to leave, so --sticky-top is 0; focus that moves out of the bar gets the measured height back.
test('focus moving to a control inside the bar leaves no room, and focus moving out restores the measure', async () => {
  const { bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('69px');
  const inBar = bar.querySelector<HTMLElement>('a, button')!;
  const outside = document.createElement('button');
  document.body.append(outside);
  fireEvent.focusOut(outside, { relatedTarget: inBar });
  expect(stickyTop()).toBe('0px');
  fireEvent.focusOut(inBar, { relatedTarget: outside });
  expect(stickyTop()).toBe('69px');
  fireEvent.focusOut(outside, { relatedTarget: inBar });
  expect(stickyTop()).toBe('0px');
  fireEvent.focusOut(inBar, { relatedTarget: null }); // focus leaves for the page itself
  expect(stickyTop()).toBe('69px');
  outside.remove();
});

test('focus arriving with no focusout (from the page itself) follows where it lands', async () => {
  const { bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  const inBar = bar.querySelector<HTMLElement>('a, button')!;
  const outside = document.createElement('button');
  document.body.append(outside);
  fireEvent.focusIn(inBar);
  expect(stickyTop()).toBe('0px');
  fireEvent.focusIn(outside);
  expect(stickyTop()).toBe('69px');
  outside.remove();
});

test('a route change measures again, so a touch-only move to Pool (where a tall narrow bar scrolls) is not stale', async () => {
  // No focus moves here: only the route change may measure.
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => {});
  const { bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  expect(stickyTop()).toBe('69px');
  bar.style.position = 'relative';
  await act(async () => { fireEvent.click(bar.querySelector<HTMLAnchorElement>('a[href="#/pool"]')!); await flush(); });
  expect(stickyTop()).toBe('0px');
  bar.style.position = 'sticky';
  await act(async () => { fireEvent.click(bar.querySelector<HTMLAnchorElement>('a[href="#/"]:not(.brand)')!); await flush(); });
  expect(stickyTop()).toBe('69px');
});

test('unmounting the app stops following focus', async () => {
  const { view, bar } = await mount();
  bar.style.position = 'sticky';
  fireEvent(window, new Event('resize'));
  const inBar = bar.querySelector<HTMLElement>('a, button')!;
  const outside = document.createElement('button');
  document.body.append(outside);
  view.unmount();
  fireEvent.focusOut(outside, { relatedTarget: inBar });
  fireEvent.focusIn(outside);
  expect(stickyTop()).toBe('');
  outside.remove();
});
