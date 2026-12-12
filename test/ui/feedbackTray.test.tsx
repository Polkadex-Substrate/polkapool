// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAINNET, TESTNET } from '../../src/config/networks.ts';
import { mountApp, settle } from '../helpers/mountApp.tsx';
import { flush } from '../helpers/fakeSession.ts';

const tab = () => screen.getByRole('button', { name: 'Feedback' });
const dialog = () => within(screen.getByRole('dialog', { name: 'Report a problem' }));
const button = (name: string) => dialog().getByRole('button', { name });
const message = () => dialog().getByRole('textbox', { name: 'What happened?' });
const text = 'The balance did not update.';
const screenshot = 'data:image/jpeg;base64,/9j/2Q==';
const preview = () => dialog().findByRole('img', { name: 'Screenshot preview' });
const reports: RequestInit[] = [];
let status = 204;
const devices = (getDisplayMedia?: () => Promise<unknown>) => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
};
beforeEach(() => {
  status = 204;
  reports.length = 0;
  vi.stubGlobal('location', new URL(TESTNET.siteUrl));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url !== '/api/feedback') return new Response(null, { status: 404 });
    reports.push(init);
    return new Response(null, { status });
  });
});
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, 'mediaDevices');
  Reflect.deleteProperty(HTMLVideoElement.prototype, 'videoWidth');
  Reflect.deleteProperty(HTMLVideoElement.prototype, 'videoHeight');
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function openTray(path = '/pool', net = TESTNET) {
  const app = mountApp({ path, net });
  await settle(app);
  const user = userEvent.setup();
  expect(tab().getAttribute('aria-expanded')).toBe('false');
  await user.click(tab());
  await dialog().findByRole('heading', { name: 'Report a problem' });
  return { app, user };
}

test.each(['/', '/pool', '/activity', '/help', '/faucet', '/status', '/missing-page'])('the tab opens in place on %s, keeps the footer, closes and restores focus', async path => {
  const { user, app } = await openTray(path);
  await dialog().findByRole('textbox', { name: 'What happened?' });
  expect(app.router.state.location.pathname).toBe(path);
  expect(tab().getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Report a problem' })).toBeTruthy();
  await user.click(button('Close feedback'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(tab());
  expect(reports).toEqual([]);
});

test('a backup copy links to a clean official form with no report fields or screenshot request', async () => {
  vi.stubGlobal('location', new URL('https://gateway.example/ipfs/id/?contact=private'));
  await openTray();
  const link = await dialog().findByRole('link', { name: 'Open the official feedback form' });
  expect(link.getAttribute('href')).toBe(TESTNET.siteUrl + '#/feedback');
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(dialog().queryByRole('textbox')).toBeNull();
  expect(reports).toEqual([]);
});

test('mainnet has the same tab and sends the active page, never a query or fragment', async () => {
  vi.stubGlobal('location', new URL(MAINNET.siteUrl));
  const { user } = await openTray('/help?private=1', MAINNET);
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await user.type(message(), text);
  await user.click(button('Send'));
  expect(JSON.parse(String(reports[0]!.body))).toMatchObject({ network: 'polkadex', route: '/help', message: text });
});

function canvas() {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(screenshot);
  return { drawImage, encode };
}
function picker() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  vi.spyOn(HTMLMediaElement.prototype, 'srcObject', 'set').mockImplementation(() => {});
  const pick = vi.fn(async () => stream);
  devices(pick);
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, value: 3840 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, value: 2160 });
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  return { pick, stop, play, stream, ...canvas() };
}

test('capture only on request, hide the tray, stop after one frame, preview, keep on failure, and send once with text', async () => {
  const { pick, play, stop, drawImage } = picker();
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  expect(dialog().getByText(/screenshot may show your wallet address and balances/i)).toBeTruthy();
  expect(pick).not.toHaveBeenCalled();
  await user.type(message(), text);
  let finish!: () => void;
  play.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await user.click(button('Take a screenshot'));
  expect(pick).toHaveBeenCalledWith(expect.objectContaining({ video: true, audio: false, preferCurrentTab: true }));
  expect(document.querySelector('.feedback-capturing')).toBeTruthy();
  fireEvent.submit(message().closest('form')!);
  expect(reports).toHaveLength(0);
  await act(async () => { finish(); await flush(); });
  expect((await preview()).getAttribute('src')).toBe(screenshot);
  expect(document.querySelector('.feedback-capturing')).toBeNull();
  expect(drawImage).toHaveBeenCalledWith(expect.any(HTMLVideoElement), 0, 0, 1920, 1080);
  expect(stop).toHaveBeenCalledOnce();
  expect(reports).toHaveLength(0);
  status = 503;
  await user.click(button('Send'));
  expect((await dialog().findByRole('alert')).textContent).toMatch(/remove the screenshot/i);
  expect(await preview()).toBeTruthy();
  status = 204;
  await user.click(button('Send'));
  expect(reports).toHaveLength(2);
  expect(reports[0]).toMatchObject({ mode: 'same-origin', credentials: 'omit', headers: { 'Content-Type': 'application/vnd.polkapool.feedback+json' } });
  expect(JSON.parse(String(reports[0]!.body))).toMatchObject({ screenshot, report: { message: text, route: '/pool', address: null } });
  await user.click(button('Send another report'));
  expect(dialog().queryByRole('img')).toBeNull();
});

test('cancelling the picker or failing to play never sends or loses the text, and stops any track', async () => {
  const { pick, play, stop } = picker();
  pick.mockRejectedValueOnce(new DOMException('cancelled', 'NotAllowedError'));
  play.mockRejectedValueOnce(new Error('play failed'));
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await user.type(message(), text);
  for (const attempt of [1, 2]) {
    await user.click(button('Take a screenshot'));
    expect((await dialog().findByRole('alert')).textContent).toMatch(/capture/i);
    expect(stop).toHaveBeenCalledTimes(attempt - 1);
    expect((message() as HTMLTextAreaElement).value).toBe(text);
  }
  expect(reports).toHaveLength(0);
});

test('if the picker outlives the form stop the stream without drawing anything', async () => {
  const { pick, stream, stop, drawImage } = picker();
  let finish!: (value: typeof stream) => void;
  pick.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await user.click(button('Take a screenshot'));
  await user.click(button('Close feedback'));
  await act(async () => { finish(stream); await flush(); });
  expect(stop).toHaveBeenCalledOnce();
  expect(drawImage).not.toHaveBeenCalled();
});

test('an unresponsive video cannot leave a tab sharing indefinitely', async () => {
  const { play, stop } = picker();
  play.mockImplementation(() => new Promise(() => {}));
  await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  vi.useFakeTimers();
  fireEvent.click(button('Take a screenshot'));
  await act(async () => { await vi.advanceTimersByTimeAsync(5500); });
  expect(stop).toHaveBeenCalledOnce();
  expect(dialog().getByRole('alert').textContent).toMatch(/capture/i);
});

const png = () => new File([new Uint8Array([137,80,78,71,13,10,26,10])], 'private.png', { type: 'image/png' });
const fileInput = () => screen.getByRole('dialog').querySelector<HTMLInputElement>('input[type=file]')!;
function files() {
  devices();
  const close = vi.fn();
  const decode = vi.fn(async () => ({ width: 500, height: 700, close }));
  vi.stubGlobal('createImageBitmap', decode);
  return { decode, close, ...canvas() };
}
test('on phones without capture, a PNG can be selected, previewed and removed, restoring text-only delivery', async () => {
  const { close } = files();
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  expect(dialog().queryByRole('button', { name: 'Take a screenshot' })).toBeNull();
  const click = vi.spyOn(fileInput(), 'click');
  await user.click(button('Attach an image'));
  expect(click).toHaveBeenCalled();
  fireEvent.change(fileInput(), { target: { files: [] } });
  await user.upload(fileInput(), png());
  expect((await preview()).getAttribute('src')).toBe(screenshot);
  expect(close).toHaveBeenCalledOnce();
  await user.click(button('Remove screenshot'));
  expect(dialog().queryByRole('img')).toBeNull();
  await user.type(message(), text);
  await user.click(button('Send'));
  expect(JSON.parse(String(reports[0]!.body))).toMatchObject({ message: text });
  expect(reports[0]!.body).not.toContain('screenshot');
});

test('reject wrong types, signatures, oversized or undecodable images, and invalid canvas output before preview', async () => {
  const { decode, encode, close } = files();
  await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  for (const file of [new File(['x'], 'x.svg', { type: 'image/svg+xml' }), new File([new Uint8Array(2097153)], 'big.png', { type: 'image/png' }),
    new File(['not an image'], 'wrong.png', { type: 'image/png' }), new File(['bad'], 'bad.jpg', { type: 'image/jpeg' })]) {
    fireEvent.change(fileInput(), { target: { files: [file] } });
    await dialog().findByRole('alert');
  }
  expect(decode).not.toHaveBeenCalled();
  decode.mockRejectedValueOnce(new Error('corrupt'));
  encode.mockReturnValueOnce('data:,').mockReturnValueOnce('data:image/jpeg;base64,' + '/'.repeat(2796204));
  for (let i = 0; i < 3; i++) {
    fireEvent.change(fileInput(), { target: { files: [png()] } });
    await dialog().findByRole('alert');
    expect(dialog().queryByRole('img')).toBeNull();
  }
  fireEvent.change(fileInput(), { target: { files: [new File([new Uint8Array([255,216,255,217])], 'shot.jpg', { type: 'image/jpeg' })] } });
  expect(await preview()).toBeTruthy();
  expect(close).toHaveBeenCalledTimes(3);
  expect(reports).toHaveLength(0);
});

test('closing during video playback stops sharing immediately', async () => {
  const { play, stop, drawImage } = picker();
  play.mockImplementation(() => new Promise(() => {}));
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await user.click(button('Take a screenshot'));
  expect(play).toHaveBeenCalledOnce();
  await user.click(button('Close feedback'));
  expect(stop).toHaveBeenCalledOnce();
  expect(drawImage).not.toHaveBeenCalled();
});

test('a late file decode releases the bitmap without attaching to a reopened tray', async () => {
  const { decode, close } = files();
  let finish!: () => void;
  decode.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ width: 10, height: 10, close }); }));
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await user.upload(fileInput(), png());
  await user.click(button('Close feedback'));
  await user.click(tab());
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await act(async () => { finish(); await flush(); });
  expect(close).toHaveBeenCalledOnce();
  expect(dialog().queryByRole('img')).toBeNull();
});

test('keyboard focus follows the preview and returns to Attach after removal', async () => {
  files();
  const { user } = await openTray();
  await dialog().findByRole('textbox', { name: 'What happened?' });
  await user.click(button('Attach an image'));
  await user.upload(fileInput(), png());
  await preview();
  const remove = button('Remove screenshot');
  expect(document.activeElement === remove).toBe(true);
  await user.keyboard('{Enter}');
  expect(dialog().queryByRole('img')).toBeNull();
  expect(document.activeElement === button('Attach an image')).toBe(true);
});
