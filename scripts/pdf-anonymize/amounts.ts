import { createHmac } from 'node:crypto';

export type AmountRef = { line: number; start: number; cents: number };
export type Section = { account: string; opening: AmountRef; transactions: AmountRef[]; closing: AmountRef };
export type BalancePlan = { sections: Section[]; overview: { account: string; ref: AmountRef }[]; total?: AmountRef };
export type ChainStore = Map<string, number>;

const hmac = (key: string, input: string) => createHmac('sha256', key).update(input).digest();

export function jitterAmount(absCents: number, key: string): number {
  if (absCents === 0) return 0;
  const u = hmac(key, `amt:${absCents}`).readUInt32BE(0) / 2 ** 32;
  return Math.max(1, Math.round(absCents * (0.5 + 1.5 * u)));
}

const chainKey = (key: string, account: string, cents: number) =>
  hmac(key, `bal:${account}:${cents}`).toString('hex');

const signed = (key: string, cents: number) =>
  (cents < 0 ? -1 : 1) * jitterAmount(Math.abs(cents), key);

export function computeOverrides(
  plan: BalancePlan,
  key: string,
  chain: ChainStore,
): Map<number, Map<number, number>> {
  const out = new Map<number, Map<number, number>>();
  const put = (r: AmountRef, value: number) => {
    if (!out.has(r.line)) out.set(r.line, new Map());
    out.get(r.line)!.set(r.start, value);
  };

  for (const s of plan.sections) {
    const sum = s.transactions.reduce((acc, t) => acc + t.cents, 0);
    if (s.opening.cents + sum !== s.closing.cents) {
      throw new Error(`Saldenkette des Originals geht nicht auf: ${s.account}`);
    }
  }
  if (plan.total) {
    const sum = plan.overview.reduce((acc, o) => acc + o.ref.cents, 0);
    if (sum !== plan.total.cents) throw new Error('Gesamtsaldo des Originals geht nicht auf');
  }

  const closingByAccount = new Map<string, number>();
  for (const s of plan.sections) {
    const newOpening =
      chain.get(chainKey(key, s.account, s.opening.cents)) ?? signed(key, s.opening.cents);
    put(s.opening, newOpening);

    let newClosing = newOpening;
    for (const t of s.transactions) {
      const v = signed(key, t.cents);
      put(t, v);
      newClosing += v;
    }
    put(s.closing, newClosing);
    chain.set(chainKey(key, s.account, s.closing.cents), newClosing);
    if (!closingByAccount.has(s.account)) closingByAccount.set(s.account, newClosing);
  }

  let newTotal = 0;
  for (const o of plan.overview) {
    const v = closingByAccount.get(o.account) ?? signed(key, o.ref.cents);
    put(o.ref, v);
    newTotal += v;
  }
  if (plan.total) put(plan.total, newTotal);

  return out;
}
