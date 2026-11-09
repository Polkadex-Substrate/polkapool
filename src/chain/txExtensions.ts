// PORTED VERBATIM from pdexplorer/lib/tx-extensions.js (2026-10-28). Only
// type annotations and one `void` (an unused binding, for noUnusedLocals)
// were added; the logic and comments are unchanged. Keep the
// two copies in step: a fix in one belongs in the other. The explorer's tests
// for this module run here unchanged (test/explorer/*.test.js).
// One app-only function (unsignableExtensions, FR-W5) is appended at the end;
// the explorer never signs, so it has no copy there.
//
// Transaction extension types taken from the chain's own metadata, per runtime.
//
// Why this exists. @polkadot/api decodes and encodes the explicit part of a
// signed extrinsic (the bytes each transaction extension adds) from a table of
// KNOWN extensions keyed by name, not from the metadata. For most extensions
// the table is right. For ChargeAssetTxPayment it is not right for Polkadex:
// the table says the asset id is `TAssetConversion`, which @polkadot/types
// defines as `Option<MultiLocation>` (the Asset Hub shape), while the Polkadex
// runtime uses pallet_asset_conversion_tx_payment with `NativeOrWithId<u128>`
// (and older runtimes used `NativeOrWithId<u32>`). With the asset id set to
// None both shapes encode as the single byte 0x00, which is why nothing broke
// so far; any extrinsic that pays its fee in an asset is misread by the stock
// library and every field after it lands at the wrong offset.
//
// SkipCheckIfFeeless never appears under its own name. The runtime forwards the
// wrapped extension's IDENTIFIER and TypeInfo, so the metadata lists it as
// "ChargeAssetTxPayment" with ChargeAssetTxPayment's type. It is still handled
// here in case a runtime ever publishes it under its own name.
//
// The fix: for every registry the api creates (the tip registry, and one per
// historical runtime when the explorer calls api.at(blockHash)), read the
// extension's type from THAT registry's metadata and register it as a user
// extension, so 373, 392 and any later runtime each use their own shape.
// polkadot-js exposes no per-registry hook, so installMetadataExtensions wraps
// TypeRegistry.prototype.setSignedExtensions, which setMetadata calls every
// time a registry gets metadata.
//
// No imports: the TypeRegistry class is passed in, so this module loads the
// same way in Node, in the Vite bundle and in the tests.

// Extensions whose explicit fields are taken from metadata instead of the
// library's built-in table.
export const METADATA_DRIVEN_EXTENSIONS = Object.freeze(['ChargeAssetTxPayment', 'SkipCheckIfFeeless']);

export type AssetFeeCheck = {
    ok: boolean;
    status: 'ok' | 'mismatch' | 'absent' | 'underivable' | 'error';
    expected: string | null;
    actual: string | null;
    aliasRaw?: string | null;
    expectedRaw?: string | null;
    message: string;
};

const MAX_UNWRAP_DEPTH = 4;

function camelCase(name: unknown): string {
    return String(name).replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

// A type that encodes to zero bytes: the unit tuple, an empty composite, or a
// composite of zero-sized fields (PhantomData shows up as the unit tuple).
export function isZeroSized(registry: any, typeId: any, depth = 0): boolean {
    if (depth > MAX_UNWRAP_DEPTH) return false;
    const { def } = registry.lookup.getSiType(typeId);
    if (def.isTuple) return def.asTuple.every((t: any) => isZeroSized(registry, t, depth + 1));
    if (def.isComposite) return def.asComposite.fields.every((f: any) => isZeroSized(registry, f.type, depth + 1));
    return false;
}

// The explicit fields of an extension, as { camelName: 'Lookup<id>' } resolved
// in THIS registry, or null when the shape is not a struct of named fields.
// Transparent single-field wrappers are unwrapped.
export function explicitFieldsFromMetadata(registry: any, typeId: any): Record<string, string> | null {
    let id = typeId;
    for (let depth = 0; depth <= MAX_UNWRAP_DEPTH; depth++) {
        const { def } = registry.lookup.getSiType(id);
        if (!def.isComposite) return null;
        const fields = def.asComposite.fields;
        if (fields.length && fields.every((f: any) => f.name.isSome)) {
            const out: Record<string, string> = {};
            for (const f of fields) {
                if (isZeroSized(registry, f.type)) continue;
                out[camelCase(f.name.unwrap().toString())] = registry.createLookupType(f.type);
            }
            return Object.keys(out).length ? out : null;
        }
        const real = fields.filter((f: any) => !isZeroSized(registry, f.type));
        if (real.length === 1 && real[0].name.isNone) { id = real[0].type; continue; }
        return null;
    }
    return null;
}

// Reads the registry's metadata and returns the user-extension overrides plus
// the type the TAssetConversion alias should point at (the asset id field, an
// Option<...>), or null when the runtime has no ChargeAssetTxPayment.
export function deriveExtensionOverrides(registry: any): { overrides: Record<string, { extrinsic: Record<string, string>; payload: Record<string, never> }>; assetConversionType: string | null } {
    const overrides: Record<string, { extrinsic: Record<string, string>; payload: Record<string, never> }> = {};
    let assetConversionType: string | null = null;
    let extrinsic: any;
    try { extrinsic = registry.metadata.extrinsic; } catch (_) { return { overrides, assetConversionType }; }
    const list = extrinsic && extrinsic.transactionExtensions;
    if (!list) return { overrides, assetConversionType };
    for (const ext of list) {
        const name = ext.identifier.toString();
        if (!METADATA_DRIVEN_EXTENSIONS.includes(name)) continue;
        // Only the explicit part is taken from metadata; the payload part stays
        // {} exactly as in the library's own table, because both extensions
        // have `Implicit = ()` by pallet definition. The metadata's `implicit`
        // field is deliberately NOT consulted: @polkadot/types 17.0.2 converts
        // v14/v15 metadata to v16 with a typo (`implict:`), so on those
        // runtimes (373 serves v14/v15) `implicit` is always type 0, which is
        // AccountId32 there, not the real implicit type. Guarded by
        // test/tx-extensions-stock.test.js, which fails once upstream fixes it.
        const fields = explicitFieldsFromMetadata(registry, ext.type);
        if (!fields) continue;
        overrides[name] = { extrinsic: fields, payload: {} };
        if (fields.assetId && !assetConversionType) assetConversionType = fields.assetId;
    }
    return { overrides, assetConversionType };
}

const INSTALLED = Symbol.for('pdex.metadataExtensions.installed');

// Wraps TypeRegistry.prototype.setSignedExtensions once. Every later call
// (including the one inside setMetadata) merges the metadata-derived overrides
// over whatever user extensions the caller passed. Metadata wins: it is the
// runtime's own statement of its encoding. Idempotent.
export function installMetadataExtensions(TypeRegistry: any): boolean {
    const proto = TypeRegistry && TypeRegistry.prototype;
    if (!proto || typeof proto.setSignedExtensions !== 'function') {
        throw new Error('installMetadataExtensions: not a TypeRegistry class');
    }
    if (proto[INSTALLED]) return false;
    const original = proto.setSignedExtensions;
    proto.setSignedExtensions = function setSignedExtensionsFromMetadata(this: any, signedExtensions: any, userExtensions: any, noInitWarn: any) {
        let merged = userExtensions;
        try {
            const { overrides, assetConversionType } = deriveExtensionOverrides(this);
            if (assetConversionType) {
                // SignerPayload and the signer-side assetId round trip use the
                // TAssetConversion alias directly, so point it at the same type.
                this.register({ TAssetConversion: assetConversionType });
            }
            if (Object.keys(overrides).length) merged = Object.assign({}, userExtensions || {}, overrides);
        } catch (err: any) {
            // Never let this hook break api start-up; fall back to the library
            // table and say so once per registry.
            if (typeof console !== 'undefined') console.warn('[tx-extensions] metadata-driven extensions not applied:', err && err.message ? err.message : err);
        }
        return original.call(this, signedExtensions, merged, noInitWarn);
    };
    Object.defineProperty(proto, INSTALLED, { value: true });
    return true;
}

const GENERAL_FIX = Symbol.for('pdex.generalExtrinsicEncoding.installed');

// @polkadot/types 17.0.2 re-encodes a v5 General extrinsic wrongly: the outer
// Extrinsic writes its version byte and then the inner GeneralExtrinsic's
// toU8a(), which already carries its own length prefix and version byte. The
// decoded fields are right, but toU8a()/toHex() and therefore `hash` (blake2
// of toU8a) are wrong, so the explorer would store the wrong tx hash for every
// General extrinsic. Signed and bare v4 are unaffected. The fix emits the
// inner encode() (version byte + body) once; if a later library version fixes
// this upstream the output is the same, so the wrapper stays harmless.
export function installGeneralExtrinsicEncodingFix(GenericExtrinsic: any): boolean {
    const proto = GenericExtrinsic && GenericExtrinsic.prototype;
    if (!proto || typeof proto.toU8aInner !== 'function') {
        throw new Error('installGeneralExtrinsicEncodingFix: not a GenericExtrinsic class');
    }
    if (proto[GENERAL_FIX]) return false;
    const original = proto.toU8aInner;
    proto.toU8aInner = function toU8aInnerGeneralAware(this: any) {
        if (typeof this.isGeneral === 'function' && this.isGeneral()
            && this.inner && typeof this.inner.encode === 'function') {
            return [this.inner.encode()];
        }
        return original.call(this);
    };
    Object.defineProperty(proto, GENERAL_FIX, { value: true });
    return true;
}

// Both fixes, for server.js and script.js. Pass the classes from the single
// resolved @polkadot/types copy (package.json pins it).
export function installPolkadotFixes({ TypeRegistry, GenericExtrinsic }: { TypeRegistry: any; GenericExtrinsic: any }): void {
    installMetadataExtensions(TypeRegistry);
    installGeneralExtrinsicEncodingFix(GenericExtrinsic);
}

export function isMetadataExtensionsInstalled(TypeRegistry: any): boolean {
    return !!(TypeRegistry && TypeRegistry.prototype && TypeRegistry.prototype[INSTALLED]);
}

// Start-up self-check, run once after an ApiPromise exists (server and
// browser). Proves the asset-fee extension the api will actually encode with is
// the one the chain's metadata describes, and not the library's built-in
// Option<MultiLocation> table entry. It reads the live registry only; nothing
// is signed or sent.
//
// `getSignedExtensionTypes()` returns ONE flat map of every extension's
// explicit fields (so the asset id appears as `assetId`, not under the
// extension's name). The expected value is what deriveExtensionOverrides reads
// from the same registry's metadata. Two things must agree: the flat map's
// assetId and the TAssetConversion alias the signer payload uses.
//
// Status values: 'ok', 'mismatch', 'absent' (runtime has no
// ChargeAssetTxPayment, nothing to check, counts as ok), 'underivable' (the
// metadata lists it but its shape is not a struct we can read, so the library
// table is in use unverified), 'error' (the check itself threw). Only 'ok' and
// 'absent' are ok:true. `deps.derive` exists so tests can pass fakes.
export function checkAssetFeeExtension(registry: any, deps: { derive?: typeof deriveExtensionOverrides } = {}): AssetFeeCheck {
    const derive = deps.derive || deriveExtensionOverrides;
    try {
        const listed = Array.isArray(registry.signedExtensions) && registry.signedExtensions.includes('ChargeAssetTxPayment');
        const { overrides, assetConversionType } = derive(registry);
        void assetConversionType; // unused in the explorer source too; kept verbatim, voided for noUnusedLocals
        const expected = overrides && overrides.ChargeAssetTxPayment && overrides.ChargeAssetTxPayment.extrinsic
            ? overrides.ChargeAssetTxPayment.extrinsic.assetId || null
            : null;
        if (!expected) {
            return listed
                ? { ok: false, status: 'underivable', expected: null, actual: null, message: 'ChargeAssetTxPayment is in the metadata but its asset id type could not be derived; the library built-in table is in use, unverified' }
                : { ok: true, status: 'absent', expected: null, actual: null, message: 'runtime has no ChargeAssetTxPayment; nothing to check' };
        }
        const actual = registry.getSignedExtensionTypes().assetId || null;
        const problems: string[] = [];
        if (actual !== expected) problems.push(`signed extension assetId is ${actual} but metadata says ${expected}`);
        let aliasRaw: string | null = null, expectedRaw: string | null = null;
        try {
            aliasRaw = registry.createType('TAssetConversion').toRawType();
            expectedRaw = registry.createType(expected).toRawType();
        } catch (e: any) {
            problems.push(`cannot resolve asset id types: ${e && e.message ? e.message : e}`);
        }
        if (aliasRaw !== null && aliasRaw !== expectedRaw) problems.push(`TAssetConversion resolves to ${aliasRaw}, metadata type resolves to ${expectedRaw}`);
        if (/MultiLocation/.test(String(aliasRaw)) && !/MultiLocation/.test(String(expectedRaw))) problems.push('TAssetConversion is still Option<MultiLocation>');
        if (problems.length) {
            return { ok: false, status: 'mismatch', expected, actual, aliasRaw, expectedRaw, message: problems.join('; ') };
        }
        return { ok: true, status: 'ok', expected, actual, aliasRaw, expectedRaw, message: `ChargeAssetTxPayment asset id is the metadata type ${expected} (${expectedRaw})` };
    } catch (err: any) {
        return { ok: false, status: 'error', expected: null, actual: null, message: `self-check threw: ${err && err.message ? err.message : err}` };
    }
}

// The spec version an ApiPromise is on now, or null before it knows.
export function apiSpecVersion(api: any): number | null {
    try {
        const v = api && api.runtimeVersion && api.runtimeVersion.specVersion;
        if (v === undefined || v === null) return null;
        const n = Number(String(v));
        return Number.isInteger(n) && n > 0 ? n : null;
    } catch (_) { return null; }
}

// True when the last self-check result was computed on a different runtime
// than the api is on now. A runtime upgrade (373 to 392 at enactment) swaps
// the api's metadata in place, with no reconnect, so the start-up result
// would otherwise keep describing the old runtime.
export function assetFeeCheckIsStale(api: any, last: { specVersion: number } | null | undefined): boolean {
    if (!last) return false;
    const now = apiSpecVersion(api);
    return now !== null && now !== last.specVersion;
}

// One log line for the result, and which console method to use.
export function describeAssetFeeCheck(result: AssetFeeCheck & { specVersion?: number }, label = 'api'): { level: 'log' | 'loud'; line: string } {
    const spec = Number.isInteger(result.specVersion) ? `, spec ${result.specVersion}` : '';
    const line = `[tx-extensions] ${label} self-check ${result.ok ? 'OK' : 'FAILED'} (${result.status}${spec}): ${result.message}`;
    return { level: result.ok ? 'log' : 'loud', line };
}

// ---- App-only addition (not in the explorer, which never signs) ----------
//
// Extensions the app would sign wrongly (FR-W5). @polkadot/types encodes an
// extension it has no table entry for as if it had no fields at all (it only
// logs "treating them as no-effect", and the app starts the api with
// noInitWarn). A runtime upgrade that adds an extension with an explicit or an
// additional-signed field would therefore get signatures over the wrong bytes.
// This returns the names of every metadata extension that is neither in
// `libraryKnown` (the library's own table, passed in so this module keeps no
// imports) nor overridden from metadata above, unless both of its types are
// provably zero-sized. On metadata converted from v14/v15 the implicit type is
// always type 0 (see deriveExtensionOverrides), which is not zero-sized on any
// Polkadex runtime, so an unknown extension is refused there too: fail closed.
// Metadata that cannot be read at all is refused under UNREADABLE_EXTENSIONS.
export const UNREADABLE_EXTENSIONS = '(transaction extensions unreadable)';

//
// Shape drift (F2): a known, non-overridden extension whose metadata types are
// zero-sized when the library's table has fields (or the other way round) is
// refused too, by the same rule applied to the explicit part (`extrinsic`) and
// the additional-signed part (`payload`). `shapes` is the library's table
// (name to { extrinsic, payload }); without it only unknown names are checked.
// The additional-signed side is skipped on converted v14/v15 metadata, where
// every extension reports the same implicit type (see above). A widened type
// of the same arity (u32 to u64) is not caught here.
export type ExtensionShapes = Record<string, { extrinsic: object; payload: object } | undefined>;

export function unsignableExtensions(registry: any, libraryKnown: readonly string[], shapes: ExtensionShapes = {}): string[] {
    try {
        const list = registry.metadata.extrinsic.transactionExtensions;
        const overridden = Object.keys(deriveExtensionOverrides(registry).overrides);
        const out: string[] = [];
        const implicitIds = new Set<string>(list.map((e: any) => String(e.implicit)));
        const converted = list.length > 1 && implicitIds.size === 1;
        // A missing list throws here (not iterable) and is refused below.
        for (const ext of list) {
            const name = String(ext.identifier);
            const shape = shapes[name];
            if (shape && !overridden.includes(name)) {
                const explicitDrift = isZeroSized(registry, ext.type) !== (Object.keys(shape.extrinsic).length === 0);
                const implicitDrift = !converted && isZeroSized(registry, ext.implicit) !== (Object.keys(shape.payload).length === 0);
                if (explicitDrift || implicitDrift) out.push(name);
                continue;
            }
            if (libraryKnown.includes(name) || overridden.includes(name)) continue;
            if (!(isZeroSized(registry, ext.type) && isZeroSized(registry, ext.implicit))) out.push(name);
        }
        return out;
    } catch (_) {
        return [UNREADABLE_EXTENSIONS];
    }
}
