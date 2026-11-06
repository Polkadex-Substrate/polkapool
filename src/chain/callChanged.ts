// The one value the Swap and Pool controllers need from the chain session.
// It lives apart from swapSession.ts so the controllers (first load) do not
// pull the session, the submit path and the bridge chain into the entry
// chunk; those load with @polkadot/api (DECISIONS 137).

export class CallChangedError extends Error {
  constructor() {
    super('the call to approve differs from the one reviewed');
    this.name = 'CallChangedError';
  }
}
