// One independent cost comparison per sending application and token.
// Everything monetary in a row is in the same, already converted base unit.
const SENDERS = ['Polkadex/PDEX', 'Polkadex/USDT', 'Ethereum/PDEX', 'Ethereum/USDT'];

function units(value: unknown, field: string, allowZero = false): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(value) || (!allowZero && value === '0')) {
    throw new Error(`Invalid ${field}. Use whole units as decimal strings.`);
  }
  return BigInt(value);
}

export function assessBandwidth(input: unknown) {
  if (!Array.isArray(input) || input.length !== SENDERS.length) throw new Error('Expected one row for each of the four senders.');
  const remaining = new Set(SENDERS);
  return Array.from(input, (row: unknown) => {
    if (!row || typeof row !== 'object') throw new Error('Expected a sender row.');
    if (Object.keys(row).length !== 7) throw new Error('Expected exactly the seven sender fields.');
    const { sender, unit, periodDays, cost, transfers, retainedFee, timeoutSeconds } = row as Record<string, unknown>;
    if (typeof sender !== 'string' || !remaining.delete(sender)) throw new Error('Unknown or duplicate sender.');
    if (typeof unit !== 'string' || !/^[A-Za-z][A-Za-z0-9._-]{0,31}$/.test(unit)) throw new Error(`Invalid unit for ${sender}.`);
    if (timeoutSeconds !== 0) throw new Error(`Expected a zero token transfer timeout for ${sender}.`);
    units(periodDays, 'periodDays');
    const price = units(cost, 'cost');
    const count = units(transfers, 'transfers');
    const retained = count * units(retainedFee, 'retainedFee', true);
    const requiredFee = (price + count - 1n) / count;
    return {
      sender, unit, periodDays, cost, transfers, retainedFee, timeoutSeconds,
      requiredFee: String(requiredFee), retained: String(retained), margin: String(retained - price), covered: retained >= price,
    };
  });
}
