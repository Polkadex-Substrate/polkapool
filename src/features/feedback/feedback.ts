// "Report a problem" (issue #200, DECISIONS 280): the rules of the form and
// the one request it makes. The app posts the report to its own origin,
// POST /api/feedback, where the site's Worker checks it again and forwards it
// to the team's Slack (worker/index.ts, docs/FEEDBACK.md). No third-party
// script or host is involved, and the Content-Security-Policy is unchanged
// ('self' is already in connect-src).
//
// The text report is the FeedbackPayload below: the words the person
// wrote, their optional contact, the hidden trap field, the app version and
// commit, the network, the page the form was opened from, the support code of
// the newest swap, pool change or move in this browser, the browser's user
// agent, the time in UTC, and the connected wallet address only when the
// person ticks the box. A previewed screenshot is sent separately in the
// same request only when chosen, and can include anything visible.
import { NETWORKS, parseNetworkId } from '../../config/networks.ts';

export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 2000;
export const CONTACT_MAX = 100;
const USER_AGENT_MAX = 300;
export const FEEDBACK_PATH = '/api/feedback';
/** How long the request may take before the form says it could not be sent. */
export const FEEDBACK_TIMEOUT_MS = 15000;

// The same rules as the Worker's (worker/index.ts); test/unit/feedback.test.ts checks that both agree.
const EMAIL = /^[^\s@<>]+@[^\s@<>.]+(\.[^\s@<>.]+)+$/;
const TELEGRAM = /^@?[A-Za-z0-9_]{5,32}$/;
const ROUTE = /^\/[a-z0-9-]{0,32}$/;
const SUPPORT_CODE = /^0x[0-9a-fA-F]{8}$/;

export interface FeedbackPayload {
  message: string;
  contact: string;
  /** The hidden trap field: empty unless a program filled it in. */
  website: string;
  version: string;
  commit: string;
  network: string;
  route: string;
  supportCode: string | null;
  userAgent: string;
  time: string;
  address: string | null;
}

export type FeedbackOutcome = { kind: 'sent' } | { kind: 'limited'; seconds: string | null } | { kind: 'invalid' } | { kind: 'failed' };

/** Why the message cannot be sent, as a copy key, or null. Counted after trimming. */
export function messageProblem(text: string): 'feedback.messageShort' | 'feedback.messageLong' | null {
  const length = text.trim().length;
  if (length < MESSAGE_MIN) return 'feedback.messageShort';
  return length > MESSAGE_MAX ? 'feedback.messageLong' : null;
}

/** Empty, an email address or a Telegram handle (with or without @), at most 100 characters; else the copy key of the problem. */
export function contactProblem(text: string): 'feedback.contactInvalid' | null {
  const value = text.trim();
  if (value === '') return null;
  return value.length <= CONTACT_MAX && (EMAIL.test(value) || TELEGRAM.test(value)) ? null : 'feedback.contactInvalid';
}

/**
 * The page the form was opened from: the `from` the footer and Help links put
 * in the router state. That state is whatever the browser's history holds, so
 * it is read defensively; anything but a plain app path is the feedback page.
 */
export function feedbackRoute(state: unknown): string {
  try {
    const from = typeof state === 'object' && state !== null ? (state as { from?: unknown }).from : undefined;
    return typeof from === 'string' && ROUTE.test(from) ? from : '/feedback';
  } catch {
    return '/feedback';
  }
}

/** The support code of the newest item (by its start time), skipping anything that is not a support code. */
export function latestSupportCode(items: ReadonlyArray<{ at: number; code: string }>): string | null {
  let best: { at: number; code: string } | null = null;
  for (const item of items) if (SUPPORT_CODE.test(item.code) && (best === null || item.at > best.at)) best = item;
  return best ? best.code : null;
}

/** The browser's user agent as printable ASCII on one line, at most 300 characters. */
export function userAgentText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[^\x20-\x7e]/g, ' ').slice(0, USER_AGENT_MAX) : '';
}

export function buildPayload(input: {
  message: string; contact: string; honeypot: string; build: { version: string; commit: string }; network: string;
  route: string; supportCode: string | null; userAgent: string; nowMs: number; address: string | null; includeAddress: boolean;
}): FeedbackPayload {
  return {
    message: input.message.trim(), contact: input.contact.trim(), website: input.honeypot,
    version: input.build.version, commit: input.build.commit, network: input.network, route: input.route,
    supportCode: input.supportCode, userAgent: input.userAgent, time: new Date(input.nowMs).toISOString(),
    address: input.includeAddress ? input.address : null,
  };
}

/** What the Worker's answer means for the person: 2xx sent, 429 the limit, 400 and 413 refused, anything else not sent. */
export function feedbackOutcome(status: number, retryAfter: string | null): FeedbackOutcome {
  if (status >= 200 && status <= 299) return { kind: 'sent' };
  if (status === 429) return { kind: 'limited', seconds: retryAfter !== null && /^[1-9]\d{0,5}$/.test(retryAfter) ? retryAfter : null };
  return status === 400 || status === 413 ? { kind: 'invalid' } : { kind: 'failed' };
}

/** A relative POST on a gateway would give that gateway the report and image. */
export function canSendFeedback(network: string): boolean {
  const id = parseNetworkId(network);
  return id !== null && globalThis.location?.origin === new URL(NETWORKS[id].siteUrl).origin;
}

/** Posts the report to the site's own Worker. A network failure or the time limit is "not sent", never an exception. */
export async function sendFeedback(payload: FeedbackPayload, screenshot: string | null = null): Promise<FeedbackOutcome> {
  if (!canSendFeedback(payload.network)) return { kind: 'failed' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), screenshot ? 30000 : FEEDBACK_TIMEOUT_MS);
  try {
    const response = await fetch(FEEDBACK_PATH, {
      method: 'POST', mode: 'same-origin', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': screenshot ? 'application/vnd.polkapool.feedback+json' : 'application/json' },
      body: JSON.stringify(screenshot ? { report: payload, screenshot } : payload), signal: controller.signal,
    });
    return feedbackOutcome(response.status, response.headers.get('retry-after'));
  } catch {
    return { kind: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}
