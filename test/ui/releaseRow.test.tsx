// @vitest-environment happy-dom
// Status page: the release fingerprint row (M7 version check).
import { afterEach, expect, test } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { StatusPage } from '../../src/features/status/StatusPage.tsx';
import { TESTNET } from '../../src/config/networks.ts';
import { t } from '../../src/copy/en.ts';
import type { ReleaseInfo } from '../../src/core/release/manifest.ts';

afterEach(() => cleanup());
const D = 'b'.repeat(64);
const build = { version: '0.1.0', commit: 'abc1234', network: TESTNET.id };

async function show(loaded: ReleaseInfo | null) {
  let resolve!: (v: ReleaseInfo | null) => void;
  const loadRelease = () => new Promise<ReleaseInfo | null>((r) => { resolve = r; });
  render(<StatusPage net={TESTNET} build={build} loadRelease={loadRelease} />);
  expect(screen.getByText(t('status.release.loading'))).toBeTruthy();
  await act(async () => { resolve(loaded); await Promise.resolve(); });
}

test('a manifest for this build shows its digest and says it matches', async () => {
  await show({ commit: 'abc1234', network: TESTNET.id, filesDigest: D });
  expect(screen.getByText(D)).toBeTruthy();
  expect(screen.getByText(t('status.release.match'))).toBeTruthy();
});

// #535: the comparison is asked for only when there are release notes to compare with; the row below links to them.
test('the comparison with release notes is asked for only when config has them', async () => {
  const info = { commit: 'abc1234', network: TESTNET.id, filesDigest: D };
  await show(info);
  expect(document.body.textContent).not.toMatch(/release notes/i);
  cleanup();
  render(<StatusPage net={{ ...TESTNET, release: { notesUrl: 'https://example.org/notes', publishUrl: null } }} build={build} loadRelease={async () => info} />);
  expect(await screen.findByText('Compare it with the published release notes.', { exact: false })).toBeTruthy();
  expect(screen.getByRole('link', { name: t('status.notes.link') }).getAttribute('href')).toBe('https://example.org/notes');
});

test.each([['another build', { commit: 'fff9999', network: TESTNET.id, filesDigest: D }], ['no manifest', null]] as const)('%s: with release notes in config there is still nothing to compare, so it is not asked', async (_name, info) => {
  let resolve!: (v: ReleaseInfo | null) => void;
  render(<StatusPage net={{ ...TESTNET, release: { notesUrl: 'https://example.org/notes', publishUrl: null } }} build={build} loadRelease={() => new Promise<ReleaseInfo | null>((r) => { resolve = r; })} />);
  expect(document.body.textContent).not.toContain('Compare it');
  await act(async () => { resolve(info); await Promise.resolve(); });
  expect(document.body.textContent).not.toContain('Compare it');
});

test('a manifest for another build says so and asks for a reload', async () => {
  await show({ commit: 'fff9999', network: TESTNET.id, filesDigest: D });
  expect(screen.getByText(t('status.release.mismatch', { commit: 'fff9999' }))).toBeTruthy();
});

test('no manifest reads as not available', async () => {
  await show(null);
  expect(screen.getByText(t('status.release.missing'))).toBeTruthy();
  expect(screen.queryByText(D)).toBeNull();
});

test('leaving the page before the read finishes drops the late answer', async () => {
  let resolve!: (v: ReleaseInfo | null) => void;
  const loadRelease = (signal: AbortSignal) => new Promise<ReleaseInfo | null>((r) => { resolve = r; expect(signal.aborted).toBe(false); });
  const view = render(<StatusPage net={TESTNET} build={build} loadRelease={loadRelease} />);
  view.unmount();
  await act(async () => { resolve({ commit: 'abc1234', network: TESTNET.id, filesDigest: D }); await Promise.resolve(); });
  expect(screen.queryByText(D)).toBeNull();
});

test('inside the app, the page uses the loader from the app factories; without one it is not available', async () => {
  const { AppServicesProvider } = await import('../../src/ui/AppServices.tsx');
  const { fakeSession, manualTimers, memoryStorage } = await import('../helpers/fakeSession.ts');
  const f = fakeSession(), timers = manualTimers();
  const base = { connect: async () => f.session, loadHash: async () => (b: Uint8Array) => b, win: null, storage: memoryStorage(), ...timers,
    now: () => 0, random: () => 0.5, randomId: () => 'id' };
  const loadRelease = async () => ({ commit: 'abc1234', network: TESTNET.id, filesDigest: D });
  render(<AppServicesProvider net={TESTNET} configOk approvalsAllowed={false} appCommit="abc1234" factories={{ ...base, loadRelease }}><StatusPage net={TESTNET} build={build} /></AppServicesProvider>);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  expect(screen.getByText(t('status.release.match'))).toBeTruthy();
  cleanup();
  render(<StatusPage net={TESTNET} build={build} />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText(t('status.release.missing'))).toBeTruthy();
});

test('the browser factories read the manifest with fetch', async () => {
  const { vi } = await import('vitest');
  const { browserFactories } = await import('../../src/ui/factories.ts');
  const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ v: 1, commit: 'abc1234', network: TESTNET.id, filesDigest: D })));
  expect((await browserFactories().loadRelease!(new AbortController().signal))!.filesDigest).toBe(D);
  spy.mockRestore();
});
