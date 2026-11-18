/** A transaction reference: 0x and 64 hex characters (one test for every screen that reads one). */
export const isTxReference = (value: string): boolean => /^0x[0-9a-fA-F]{64}$/.test(value);
