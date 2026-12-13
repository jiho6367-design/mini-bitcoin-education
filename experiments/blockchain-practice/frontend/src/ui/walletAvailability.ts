import type { NodeSnapshot } from "../api/types";

export function spendable(node: NodeSnapshot, key: string) {
  const u = node.utxos[key];
  return !!u && !node.reserved.includes(key)
    && (!u.coinbase || node.chain.at(-1)!.height + 1 - (u.createdHeight ?? 0) >= 100);
}

// Match build_transaction: consume the shortest outpoint-ordered prefix
// that funds an automatic transfer, but use *all* manually picked outputs.
export function paymentPreview(node: NodeSnapshot, address: string, amount: string, fee: string,
  selected?: string[]) {
  const available = Object.entries(node.utxos)
    .filter(([key, u]) => u.address === address && spendable(node, key))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const inputs = selected ? available.filter(([key]) => selected.includes(key)) : available;
  const total = inputs.reduce((sum, [, u]) => sum + u.amount, 0);
  const sent = Number(amount);
  const cost = Number(fee);
  const required = sent + cost;
  if (!fee.trim() || !Number.isSafeInteger(sent) || sent < 1 || !Number.isSafeInteger(cost) ||
      cost < 0 || !Number.isSafeInteger(required) || !Number.isSafeInteger(total) ||
      (selected && inputs.length !== selected.length) || required > total)
    return { available, total, plan: null };
  let input = 0;
  let count = 0;
  for (const [, u] of inputs) {
    input += u.amount;
    count++;
    if (!selected && input >= required) break;
  }
  return { available, total, plan: { input, count, sent, cost, change: input - required } };
}

export interface WalletAvailability {
  known: boolean;
  confirmed: number | null;
  spendable: number | null;
  reserved: number | null;
  reservedInputs: number;
  immature: number | null;
}

/** Reservation is the wallet's actual locked inputs, not every unavailable coin. */
export function walletAvailability(node: NodeSnapshot | undefined, address: string): WalletAvailability {
  const balance = node?.balances[address];
  if (!node || !balance || !Number.isFinite(balance.confirmed) || !Number.isFinite(balance.spendable)) {
    return { known: false, confirmed: null, spendable: null, reserved: null, reservedInputs: 0, immature: null };
  }
  const keys = new Set(node.reserved);
  const inputs = Object.entries(node.utxos).filter(([key, output]) =>
    output.address === address && keys.has(key));
  return {
    known: true,
    confirmed: balance.confirmed,
    spendable: balance.spendable,
    reserved: inputs.reduce((sum, [, output]) => sum + output.amount, 0),
    reservedInputs: inputs.length,
    immature: balance.immature ?? 0,
  };
}
