/** Fetch exposes decompressed bytes. Content-Length can be absent or describe the compressed body. */
export async function boundedText(response: Response, limit: number, label: string): Promise<string> {
  if (!response.body) throw new Error(`${label} unavailable`);
  const bytes = new Uint8Array(limit);
  const reader = response.body.getReader();
  let used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > limit - used) {
        // Reject immediately even if the underlying source never finishes cancelling.
        void reader.cancel().catch(() => {});
        throw new Error(`${label} too large`);
      }
      bytes.set(value, used);
      used += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  // Decode once so a code point may span chunks. Invalid UTF-8 cannot become valid JSON.
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used));
}
