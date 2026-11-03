import { expect, test, vi } from 'vitest';
import { checkAssetFeeExtension, deriveExtensionOverrides, explicitFieldsFromMetadata, installMetadataExtensions, isZeroSized } from '../../src/chain/txExtensions.ts';

const named = (name: string, type: number) => ({ type, name: { isSome: true, isNone: false, unwrap: () => name } });
const unnamed = (type: number) => ({ type, name: { isSome: false, isNone: true } });
function registry(defs: any[]) {
  return { lookup: { getSiType: (id: number) => ({ def: defs[id] }) }, createLookupType: (id: number) => `Lookup${id}` };
}
test('extension shapes handle phantom fields, transparent wrappers and recursive metadata without looping', () => {
  const r = registry([
    { isComposite: true, asComposite: { fields: [named('asset_id', 1), named('phantom', 2)] } },
    {}, { isTuple: true, asTuple: [] },
    { isComposite: true, asComposite: { fields: [unnamed(0), unnamed(2)] } },
    { isComposite: true, asComposite: { fields: [unnamed(4)] } },
    { isComposite: true, asComposite: { fields: [named('phantom', 2)] } },
    { isComposite: true, asComposite: { fields: [unnamed(1), unnamed(1)] } },
    { isTuple: true, asTuple: [2, 2] },
    { isTuple: true, asTuple: [1, 2] },
  ]);
  expect(explicitFieldsFromMetadata(r, 0)).toEqual({ assetId: 'Lookup1' });
  expect(explicitFieldsFromMetadata(r, 3)).toEqual({ assetId: 'Lookup1' });
  for (const id of [1, 4, 5, 6]) expect(explicitFieldsFromMetadata(r, id)).toBeNull();
  expect(isZeroSized(r, 4)).toBe(false); expect(isZeroSized(r, 5)).toBe(true);
  expect(isZeroSized(r, 7)).toBe(true); expect(isZeroSized(r, 8)).toBe(false);
  const noFields = { ...r, metadata: { extrinsic: { transactionExtensions: [{ identifier: 'ChargeAssetTxPayment', type: 1 }] } } };
  expect(deriveExtensionOverrides(noFields).overrides).toEqual({});
});
test('missing metadata and runtimes with no asset-fee fields yield no override', () => {
  for (const r of [{ get metadata(): never { throw new Error('not loaded'); } }, { metadata: {} }, { metadata: { extrinsic: {} } }]) expect(deriveExtensionOverrides(r)).toEqual({ overrides: {}, assetConversionType: null });
  const r = { ...registry([{ isComposite: true, asComposite: { fields: [named('tip', 1)] } }, {}]), metadata: { extrinsic: { transactionExtensions: [{ identifier: 'ChargeAssetTxPayment', type: 0 }, { identifier: 'SkipCheckIfFeeless', type: 0 }] } } };
  expect(deriveExtensionOverrides(r)).toEqual({ overrides: { ChargeAssetTxPayment: { extrinsic: { tip: 'Lookup1' }, payload: {} }, SkipCheckIfFeeless: { extrinsic: { tip: 'Lookup1' }, payload: {} } }, assetConversionType: null });
});
test('registration failure keeps the original registry usable and emits the cause', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    for (const cause of [new Error('broken metadata'), 'broken', null]) {
      const original = vi.fn();
      class Registry {
        metadata = { extrinsic: { transactionExtensions: [{ identifier: 'ChargeAssetTxPayment', type: 0 }] } };
        lookup = { getSiType() { throw cause; } };
        setSignedExtensions(...args: unknown[]) { original(...args); }
      }
      installMetadataExtensions(Registry); const r = new Registry(); const user = { existing: true };
      r.setSignedExtensions(['ChargeAssetTxPayment'], user, false); expect(original).toHaveBeenCalledWith(['ChargeAssetTxPayment'], user, false);
    }
    expect(warn).toHaveBeenCalledTimes(3);
  } finally { warn.mockRestore(); }
});
test('registry fallback also works in environments without a console', () => {
  const original = vi.fn();
  class Registry {
    metadata = { extrinsic: { transactionExtensions: [{ identifier: 'ChargeAssetTxPayment', type: 0 }] } };
    lookup = { getSiType() { throw new Error('metadata unavailable'); } };
    setSignedExtensions(...args: unknown[]) { original(...args); }
  }
  installMetadataExtensions(Registry); vi.stubGlobal('console', undefined);
  try { new Registry().setSignedExtensions([], {}); expect(original).toHaveBeenCalledOnce(); }
  finally { vi.unstubAllGlobals(); }
});
test('self-check explains missing extension fields and unresolvable aliases instead of authorizing them', () => {
  const derive = (overrides: any) => () => ({ overrides, assetConversionType: null });
  for (const overrides of [null, {}, { ChargeAssetTxPayment: {} }, { ChargeAssetTxPayment: { extrinsic: {} } }]) {
    expect(checkAssetFeeExtension({ signedExtensions: ['ChargeAssetTxPayment'] }, { derive: derive(overrides) }).status).toBe('underivable');
  }
  const fields = { ChargeAssetTxPayment: { extrinsic: { assetId: 'Lookup1' } } };
  for (const cause of [new Error('type unavailable'), 'unavailable', null]) {
    const r = { getSignedExtensionTypes: () => ({}), createType() { throw cause; } };
    expect(checkAssetFeeExtension(r, { derive: derive(fields) })).toMatchObject({ status: 'mismatch', actual: null });
  }
  expect(checkAssetFeeExtension({}, { derive: () => { throw null; } }).status).toBe('error');
});
