// One IndexedDB database as several tabs or browser processes share it (DECISIONS 266). A read-write transaction
// starts only after the one before it has committed, `decide` reads the record and returns its write at once, and the
// write is seen only once the transaction commits. `hold()` keeps the next commit back until released, `fail()` makes
// the next transaction abort with nothing written, and `unavailable()` makes the next update fail before it reads, as
// when IndexedDB cannot be opened.
import type { FloorStore } from '../../src/chain/statusFloor.ts';

export function sharedFloor() {
  const records = new Map<string, string>(), gates: Array<() => Promise<void>> = [];
  let queue: Promise<unknown> = Promise.resolve(), decided = 0, missing = 0;
  const store: FloorStore = {
    update(network, decide) {
      if (missing > 0) { missing -= 1; return Promise.reject(new Error('the status floor could not be opened')); }
      const run = queue.then(async () => {
        const out = decide(records.get(network) ?? null); decided += 1;
        await (gates.shift() ?? (async () => {}))();
        if (out.write !== null) records.set(network, out.write);
        return out;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
  return {
    store, records, decided: () => decided,
    hold(): () => void { let release!: () => void; const held = new Promise<void>((r) => { release = r; }); gates.push(() => held); return release; },
    fail(): void { gates.push(async () => { throw new Error('aborted'); }); },
    unavailable(times = 1): void { missing += times; },
  };
}
