# M15: secondary page loading

Iteration date: 2026-11-09. Branch: `feat/m15-lazy-routes`, based on M14
commit `c445f6b`. M14 is a prerequisite; this branch includes its first-load
and session-chunk recovery work. No release or mainnet deployment is implied.

## Behavior

- Swap opens without fetching Pool, Activity, Status or Help.
- Opening one of those routes shows "Loading [page]..." while its module
  downloads. The header, wallet control, navigation and footer remain usable.
- A failed download shows a page-specific message, Try again and Reload page.
  Reload is needed if the browser cached a failed module from an older release.
- Leaving a loading page ignores its late result. Returning to a loaded page
  uses the browser's module cache. Wallet and transaction services stay mounted.
- An in-flight swap can finalize while Help loads, and its result remains
  visible on returning to Swap. Changing pages never sends another transaction.
- The inherited tracked `node_modules` symlink pointing to `/tmp/m13` is removed;
  dependencies remain ignored and are installed from the unchanged lockfile.

## Test-first evidence

Before changing the app, the new route acceptance suite reported 12 failures
and one passing characterization. Failures identified missing loading/retry
states and eager page rendering. Only the loader API declarations were added
to let these tests reach meaningful assertions. The real-build regression
also failed because `pool-title` remained in the initial JavaScript chunk.

After implementing deferred imports and their UI, all 28 tests in the two
focused files passed. Additional regression checks cover finalization during
navigation, late completion after unmount and Activity before wallet
initialization with and without storage. Old route tests now wait for the
same page content they previously asserted synchronously; no assertion or
coverage threshold was removed. Server-render tests assert the deferred
placeholder, while DOM tests cover the loaded screens.

## Measurements and validation

| Initial JavaScript and CSS | M14 baseline | M15 | Reduction |
|---|---:|---:|---:|
| Uncompressed bytes | 529,364 | 486,150 | 43,214 (8.2%) |
| Gzip bytes | 156,303 | 147,318 | 8,985 (5.7%) |

Both measurements used the same machine and Node 22.23.0. This is a transfer
size comparison, not an LCP or INP benchmark. The first-load budget is now
534,765 bytes raw and 162,050 gzip (measurement plus 10%, rounded up).

The full `npm run check` passed 2,832 tests across 134 files, with two existing
fixture-dependent skips. Coverage is 100% for lines (5,077), statements
(7,103), branches (6,530) and functions (1,449). All source and release logic
remain included. No coverage exclusions or ignore hints were added.
Strict TypeScript, the production build and all 15 release guards passed.
Two production builds were byte-identical across 42 files, including the
release manifest and verified Worker digest.

The isolated official Node archive was verified against its published SHA-256
checksum. It was used because the local Homebrew Node 22 installation could
not find its simdjson shared library; the system installation was not changed.

## Browser acceptance

Six production-build cases in `e2e/lazyRoutes.spec.ts` cover delayed downloads
on all four routes, cached reuse, recovery from a missing module, and leaving
a page before its module arrives. They also check the loading layout at
320 px, accessibility, CSP and unexpected requests.

These six cases could not execute locally: Chromium was downloaded, but its
launch was denied by the macOS sandbox (`bootstrap_check_in`, Permission denied
1100). They remain enabled in the standard e2e suite and CI. This limitation
does not count as a successful browser test. No live transaction was sent.

On a machine with a working Node 22 installation:

```sh
npm ci --ignore-scripts
npm run check
npx playwright install chromium
npm run test:e2e
```

Manual checks:

1. Open Swap with DevTools Network open and cache disabled. No PoolPage,
   ActivityPage, StatusPage or HelpPage chunk should download yet.
2. Throttle the connection and open each page. Its named loading state should
   appear while the header and navigation stay usable. Check at a 320 px width.
3. Block a secondary page chunk request. Confirm the recovery message and
   buttons appear. Navigate back to Swap; it must remain usable.
4. Unblock that request and use Reload page. The same hash route should open
   successfully and saved activity should remain available.
5. While a test-token transaction is in progress, navigate to Help and back.
   Confirm the original transaction continues and its result appears once.
