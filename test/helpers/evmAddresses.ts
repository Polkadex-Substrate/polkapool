// Shapes a wrong Ethereum address arrives in, shared by the 20-byte tests.
export const GOOD_EVM = `0x${'ab'.repeat(20)}`;
/** The shapes a wrong address arrives in: a 32-byte left-padded word, one byte short or long, not hex, empty. */
export const WRONG_EVM: ReadonlyArray<readonly [string, unknown]> = [
  ['32-byte left-padded', `0x${'00'.repeat(12)}${'ab'.repeat(20)}`],
  ['32 bytes', `0x${'ab'.repeat(32)}`],
  ['19 bytes', `0x${'ab'.repeat(19)}`],
  ['21 bytes', `0x${'ab'.repeat(21)}`],
  ['odd length', `0x${'ab'.repeat(20)}a`],
  ['not hex', `0x${'zz'.repeat(20)}`],
  ['no 0x', 'ab'.repeat(20)],
  ['0X prefix', `0X${'ab'.repeat(20)}`],
  ['spaces around', ` ${GOOD_EVM} `],
  ['empty', ''],
  ['bare 0x', '0x'],
  ['zero address', `0x${'00'.repeat(20)}`],
  ['not a string', 20],
  ['undefined', undefined],
];
