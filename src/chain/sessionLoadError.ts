// Raised when the chain session chunk cannot be fetched (DECISIONS 137). Kept
// in its own import-free file so the first load can tell this failure from a
// failed connection without pulling the session in.

export class SessionLoadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'the chain session could not be loaded', { cause });
    this.name = 'SessionLoadError';
  }
}
