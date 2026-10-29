// Maps the node:test API the explorer's tests are written against onto vitest,
// so those test files run here with their bodies unchanged.
import { test as vtest, describe as vdescribe, beforeAll } from 'vitest';

export const describe = vdescribe;
export const before = beforeAll;

export function test(name, fn) {
    return vtest(name, (ctx) => fn({
        skip: (msg) => ctx.skip(msg),
        diagnostic: (msg) => console.log(`[diagnostic] ${name}: ${msg}`)
    }));
}
