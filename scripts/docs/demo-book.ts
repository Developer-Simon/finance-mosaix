// Creates the demo books behind the documentation screenshots.
//
// Usage: npx tsx scripts/docs/demo-book.ts <dataDir>
//
// <dataDir> must be missing or empty. The output is deterministic: amounts and
// texts come from a seeded generator, never from Math.random or the clock.
import fs from 'node:fs';
import path from 'node:path';
import {
  applySplit, balanceReport, BookRegistry, createAccount, createBankAccount, createDeposit, createDepot, createTrade, createTransaction,
  DEFAULT_ACCOUNT, enterPrice,
  LedgerHistory, linkBooking, listAccounts, listCategories, nextDepositId, setBalance, setTradeLink, updateAccount, updateCategory, type Db,
} from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import { createSuggestionRule } from '@mosaix/core/suggestions';

const SEED = 5;
const DEMO_PASSWORD = 'demo-password-1';

const TOP_NAMES: Record<string, string> = {
  'Einnahmen': 'Income',
  'Sicherheit und Bildung': 'Insurance and Education',
  'Hobby und Freizeit': 'Leisure',
  'Wohnen & Leben': 'Home and Living',
  'Mobilität': 'Mobility',
  'Sonstiges': 'Miscellaneous',
};

const CHILD_NAMES: Record<string, string> = {
  'Einnahmen/Gehalt': 'Salary',
  'Einnahmen/Einnahmen': 'Other income',
  'Einnahmen/Bargeld': 'Cash',
  'Sicherheit und Bildung/Versicherung': 'Insurance',
  'Sicherheit und Bildung/Behörden': 'Authorities',
  'Sicherheit und Bildung/Gesundheit': 'Health',
  'Sicherheit und Bildung/Bildung/Beruf': 'Education',
  'Hobby und Freizeit/Hobby': 'Hobbies',
  'Hobby und Freizeit/Gastro/Event': 'Dining out',
  'Hobby und Freizeit/Abos': 'Subscriptions',
  'Wohnen & Leben/Kosten': 'Rent and bills',
  'Wohnen & Leben/Einrichtung': 'Furniture',
  'Wohnen & Leben/Lebensmittel': 'Groceries',
  'Mobilität/KFZ Betrieb': 'Car running costs',
  'Mobilität/KFZ Laden': 'Charging',
  'Mobilität/ÖPNV/Taxi': 'Public transport',
  'Sonstiges/Geschenke': 'Gifts',
  'Sonstiges/Darlehn': 'Loans',
  'Sonstiges/Sonstiges': 'Other',
};

const GROCERY_SHOPS = ['Supermarket', 'Farmers market', 'Bakery', 'Organic grocer'];

/** Small deterministic generator (mulberry32), returns floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Renames the German default categories to English, keeping the tree and kinds. */
function englishizeCategories(db: Db): void {
  for (const top of listCategories(db)) {
    const topName = TOP_NAMES[top.name];
    if (topName !== undefined) updateCategory(db, top.id, { name: topName });
    for (const child of top.children) {
      const childName = CHILD_NAMES[`${top.name}/${child.name}`];
      if (childName !== undefined) updateCategory(db, child.id, { name: childName });
    }
  }
}

/** Maps "Top/Child" to the category id for every second-level category. Call after renaming. */
function leafCategories(db: Db): Map<string, number> {
  const ids = new Map<string, number>();
  for (const top of listCategories(db)) {
    for (const child of top.children) ids.set(`${top.name}/${child.name}`, child.id);
  }
  return ids;
}

function buildHousehold(db: Db): void {
  englishizeCategories(db);
  const cats = leafCategories(db);
  const cat = (key: string): number => {
    const id = cats.get(key);
    if (id === undefined) throw new Error(`unknown category: ${key}`);
    return id;
  };

  const defaultAccount = listAccounts(db).find((a) => a.name === DEFAULT_ACCOUNT);
  if (!defaultAccount) throw new Error('default account missing');
  updateAccount(db, defaultAccount.id, { name: 'Checking' });
  const checking = defaultAccount.id;
  const savings = createAccount(db, 'Savings').id;

  const rand = mulberry32(SEED);
  const between = (min: number, max: number): number => min + Math.floor(rand() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;

  for (let month = 1; month <= 12; month++) {
    const day = (d: number): string => `2026-${pad2(month)}-${pad2(d)}`;
    const post = (d: number, text: string, key: string, amountCents: number): void => {
      createTransaction(db, {
        date: day(d), accountId: checking, text, lines: [{ categoryId: cat(key), amountCents }],
      });
    };

    post(25, 'Salary', 'Income/Salary', 235000);
    post(1, 'Rent', 'Home and Living/Rent and bills', -85000);
    post(4, 'Electricity and water', 'Home and Living/Rent and bills', -between(9000, 13000));
    for (const d of [3, 10, 17, 24]) {
      post(d, pick(GROCERY_SHOPS), 'Home and Living/Groceries', -between(2500, 9500));
    }
    post(2, 'Household insurance', 'Insurance and Education/Insurance', -9500);
    post(5, 'Streaming service', 'Leisure/Subscriptions', -1299);
    post(12, 'Mobile plan', 'Leisure/Subscriptions', -2490);
    post(8, 'Monthly transit pass', 'Mobility/Public transport', -4900);
    post(16, 'Fuel', 'Mobility/Car running costs', -between(5500, 7500));
    post(14, pick(['Restaurant', 'Cafe', 'Takeaway']), 'Leisure/Dining out', -between(1500, 4500));
    post(22, 'Hobby supplies', 'Leisure/Hobbies', -between(2000, 6000));
    if (rand() < 0.5) post(19, 'Pharmacy', 'Insurance and Education/Health', -between(800, 3000));
    if (month === 3) post(11, 'Car repair', 'Mobility/Car running costs', -320000);

    // One split booking per month: the first line is the remainder.
    createTransaction(db, {
      date: day(20),
      accountId: checking,
      text: 'Department store',
      totalCents: -between(7000, 11000),
      lines: [
        { categoryId: cat('Home and Living/Furniture') },
        { categoryId: cat('Miscellaneous/Gifts'), amountCents: -1500 },
      ],
    });

    // Transfer to savings, booked on both accounts; the second line is the counter-booking.
    const transfer = createTransaction(db, {
      date: day(28),
      accountId: checking,
      text: 'Transfer to savings',
      lines: [{ categoryId: cat('Investment/Long-Pos'), amountCents: -50000 }],
    });
    createTransaction(db, {
      date: day(28),
      accountId: savings,
      text: 'Transfer from checking',
      lines: [{ categoryId: cat('Investment/Long-Pos'), linkedLineId: transfer.lines[0]!.id }],
    });
  }

  // Interest credited on savings each quarter, and a Northbank interest payment on checking.
  for (const [date, cents] of [['2026-03-31', 2900], ['2026-06-30', 3650], ['2026-09-30', 4400], ['2026-12-31', 5150]] as const) {
    createTransaction(db, {
      date, accountId: savings, text: 'Interest', lines: [{ categoryId: cat('Income/Other income'), amountCents: cents }],
    });
  }
  const northbankInterest = createTransaction(db, {
    date: '2026-09-02', accountId: checking, text: 'Northbank interest', lines: [{ categoryId: cat('Income/Other income'), amountCents: 30000 }],
  });
  createTransaction(db, {
    date: '2026-12-16', accountId: checking, text: 'Repayment City Savings', lines: [{ categoryId: cat('Investment/Long-Pos'), amountCents: 205000 }],
  });

  // The one purchase of the demo portfolio that is booked on checking; booked before the balances, so they include it.
  const etfPurchase = createTransaction(db, {
    date: '2026-04-15', accountId: checking, text: 'Buy World ETF', lines: [{ categoryId: cat('Investment/Long-Pos'), amountCents: -50000 }],
  });

  // Bank accounts with balances. January is the opening split; from February on the stands equal the
  // booked balances, except Checking from June on, which is 12,40 EUR lower: a visible difference.
  const checkingBank = createBankAccount(db, {
    name: 'Checking', iban: 'DE89370400440532013000', institution: 'comdirect', kind: 'giro', accountId: checking,
  });
  const savingsBank = createBankAccount(db, {
    name: 'Savings', iban: 'DE62370400440532013001', institution: 'comdirect', kind: 'savings', accountId: savings,
    rateMilli: 2000,
  });
  const history = new LedgerHistory(db);
  setBalance(db, history, checkingBank.id, '2026-01', formatCents(600000));
  setBalance(db, history, savingsBank.id, '2026-01', formatCents(550000));
  applySplit(db, history, '2026-01');
  for (let month = 2; month <= 12; month++) {
    const key = `2026-${pad2(month)}`;
    const report = balanceReport(db, key);
    const booked = (accountId: number): number => {
      const group = report.groups.find((g) => g.accountId === accountId);
      if (group?.bookedCents == null) throw new Error(`no booked balance for ${key}`);
      return group.bookedCents;
    };
    const checkingCents = booked(checking) - (month >= 6 ? 1240 : 0);
    setBalance(db, history, checkingBank.id, key, formatCents(checkingCents));
    setBalance(db, history, savingsBank.id, key, formatCents(booked(savings)));
  }

  // A fixed-term deposit without bookings that starts before the first month, so the other pictures stay the same.
  history.apply([{
    type: 'saveDeposit',
    depositId: 1,
    name: 'Fixed-term deposit',
    terms: { principalCents: 800000, rateMilli: 2600, start: '2025-07-01', months: 36, mode: 'compound' },
    closedOn: null,
  }]);

  // Invented fixed-term deposits for the deposit pictures, created after the one above.
  const northbank = createDeposit(db, history, {
    name: 'Northbank 36 months',
    terms: { principalCents: 1000000, rateMilli: 3000, start: '2025-09-01', months: 36, mode: 'payout' },
  });
  linkBooking(db, history, northbank, northbankInterest.id, 'interest');
  createDeposit(db, history, {
    name: 'City Savings 12 months',
    terms: { principalCents: 200000, rateMilli: 2500, start: '2025-12-15', months: 12, mode: 'end' },
  });
  createDeposit(db, history, {
    name: 'Building savings plan',
    terms: {
      principalCents: 0, rateMilli: 1000, start: '2025-01-01', months: 0, mode: 'compound',
      saving: { cents: 10000, everyMonths: 1 },
    },
  });
  const portal = nextDepositId(db);
  history.apply([{ type: 'saveDeposit', depositId: portal, name: 'Deposit portal', terms: null, closedOn: null }]);
  history.apply([{
    type: 'setDepositStand', depositId: portal, month: '2025-12', value: { cents: 3500000, expression: null }, source: 'manual',
  }]);

  buildPortfolio(db, history, checkingBank.id, etfPurchase.id);

  createSuggestionRule(db, {
    kind: 'contains', pattern: 'Stadtwerke', text: 'Electricity and water', categoryId: cat('Home and Living/Rent and bills'),
  });
}

/** One share in the units of the portfolio. */
const shares = (n: number): number => Math.round(n * 100_000_000);

/** An invented portfolio: three securities, month prices for 2026, one linked purchase, one sale and one dividend. */
function buildPortfolio(db: Db, history: LedgerHistory, bankAccountId: number, etfBookingId: number): void {
  const today = '2026-12-31';
  const depotId = createDepot(db, history, { name: 'Demo depot', bankAccountId });
  const ids = new Map<string, number>();
  const trade = (
    name: string, kind: 'open' | 'buy' | 'sell' | 'dividend', date: string, quantity: number, amountCents: number,
    isin: string | null = null, symbol: string | null = null,
  ): number => {
    const known = ids.get(name);
    const created = createTrade(db, history, {
      kind, date, quantity: shares(quantity), amountCents, feeCents: 0, split: null, depot: { id: depotId },
      priceMicro: kind === 'dividend' ? null : Math.round((amountCents * 10_000) / quantity),
      security: known === undefined ? { create: { name, isin, symbol } } : { id: known },
    }, today);
    ids.set(name, created.securityId);
    return created.id;
  };

  trade('World ETF', 'open', '2026-01-01', 40, 360000, 'XD0000000017', 'WLDX');
  trade('Sample Inc.', 'open', '2026-01-01', 25, 150000, 'XD0000000025', 'SMPL');
  const linked = trade('World ETF', 'buy', '2026-04-15', 5, 50000);
  setTradeLink(db, history, linked, etfBookingId);
  trade('Demo Coin', 'buy', '2026-03-09', 0.5, 120000, null, 'DEMO');
  trade('Sample Inc.', 'sell', '2026-09-10', 10, 72000);
  trade('Sample Inc.', 'dividend', '2026-06-18', 0, 2100);
  trade('World ETF', 'buy', '2026-10-15', 4, 41600);

  const prices: Record<string, number[]> = {
    'World ETF': [91.2, 93.4, 90.8, 95.1, 97.6, 96.3, 99.4, 101.2, 100.5, 104, 106.8, 108.3],
    'Sample Inc.': [61.5, 63, 58.4, 60.2, 66.1, 68, 65.3, 70.4, 72, 69.8, 74.5, 77.2],
    'Demo Coin': [2300, 2150, 2400, 2620, 2480, 2210, 2550, 2800, 2700, 2950, 3120, 3040],
  };
  for (const [name, months] of Object.entries(prices)) {
    months.forEach((price, i) => {
      enterPrice(db, history, ids.get(name)!, `2026-${pad2(i + 1)}`, price.toFixed(2).replace('.', ','), today);
    });
  }
}

function buildSavingsPlan(db: Db): void {
  englishizeCategories(db);
  const cats = leafCategories(db);
  const account = listAccounts(db)[0];
  if (!account) throw new Error('default account missing');
  updateAccount(db, account.id, { name: 'Savings' });
  for (const month of ['01', '02', '03']) {
    createTransaction(db, {
      date: `2026-${month}-01`,
      accountId: account.id,
      text: 'Monthly deposit',
      lines: [{ categoryId: cats.get('Investment/Long-Pos')!, amountCents: 20000 }],
    });
  }
}

function main(): void {
  const arg = process.argv[2];
  if (!arg) {
    console.error('usage: npx tsx scripts/docs/demo-book.ts <dataDir>');
    process.exit(2);
  }
  const dataDir = path.resolve(arg);
  if (fs.existsSync(dataDir) && fs.readdirSync(dataDir).length > 0) {
    console.error(`${dataDir} is not empty, refusing to write the demo books`);
    process.exit(1);
  }
  fs.mkdirSync(dataDir, { recursive: true });

  const registry = new BookRegistry(dataDir);
  const household = registry.create({ name: 'Household', password: null });
  buildHousehold(registry.get(household.id).db);
  const plan = registry.create({ name: 'Savings plan', password: DEMO_PASSWORD });
  buildSavingsPlan(registry.get(plan.id).db);
  registry.closeAll();
  console.log(`demo books written to ${dataDir}`);
}

main();
