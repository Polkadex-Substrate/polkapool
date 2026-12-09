// The text a transfer that has not arrived shows (issue 159): the CEO's text, word for word, and the two daily limit
// sentences in it, which show only for a transfer to Ethereum where the Ethereum contracts have the daily payout cap
// (BridgeConfig.hasDailyPayoutCap). Written out here, not read from the copy file, so a change to the copy fails a test.
export const NO_DEADLINE_TEXT = "Waiting for delivery. This transfer has no deadline, so it cannot expire, and it is not returned automatically if it is never delivered. Transfers to Ethereum share a daily limit. If today's limit is used up, this one waits and is delivered after 00:00 UTC. You can leave this page. Tracking resumes when you return. Do not send again. If it has not arrived after a day, open Help and contact support with support code {code}.";
export const DAILY_LIMIT_SENTENCES = "Transfers to Ethereum share a daily limit. If today's limit is used up, this one waits and is delivered after 00:00 UTC.";

/** The text with its support code: with the daily limit sentences (a transfer to Ethereum where the contracts have the cap) or without them. */
export function waitingText(code: string, dailyLimit: boolean): string {
  return (dailyLimit ? NO_DEADLINE_TEXT : NO_DEADLINE_TEXT.replace(`${DAILY_LIMIT_SENTENCES} `, '')).replace('{code}', code);
}
