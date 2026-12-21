import { beforeEach, describe, expect, test } from 'vitest';
import type { Account } from '@mosaix/core';
import type { StatementAccountProposal } from '@mosaix/core/statements';
import {
  accountOptions,
  initialAccountRow,
  toChoices,
  withKind,
  type AccountRow,
} from '../../src/renderer/src/statements/accountOptions';
import { setLocale } from '../../src/renderer/src/i18n';

beforeEach(() => setLocale('de'));

const acc = (id: number, name: string, archived = false): Account => ({ id, name, archived });

// Vorschlag für einen neuen Bankkontoeintrag ohne Vorauswahl. Felder lassen sich überschreiben.
function proposal(over: Partial<StatementAccountProposal> = {}): StatementAccountProposal {
  return {
    iban: 'DE00000000000000001234',
    name: 'Girokonto',
    institution: 'Bank',
    kind: 'giro',
    accountByKind: { giro: null, savings: null, broker_cash: null },
    bankAccountId: null,
    bank: { create: { name: 'Bank Girokonto', kind: 'giro' } },
    account: null,
    withoutIban: [],
    banks: [],
    settled: false,
    ...over,
  };
}

const values = (p: StatementAccountProposal, active: Account[]) => accountOptions(p, active).map((o) => o.value);
const labelOf = (p: StatementAccountProposal, active: Account[], value: string) =>
  accountOptions(p, active).find((o) => o.value === value)?.label;

describe('Angebote der Konto-Auswahl', () => {
  test('bank without IBAN: account name for a pair, both names for a group', () => {
    const active = [acc(3, 'Konto A')];
    // Ein Bankkonto nennt das Konto: nur der Kontoname.
    const pair = proposal({
      withoutIban: [{ id: 7, name: 'Gehalt', accountId: 3 }],
      banks: [{ name: 'Gehalt', accountId: 3 }],
    });
    expect(labelOf(pair, active, 'bank:7')).toBe('Konto A');
    // Mehrere Bankkonten nennen dasselbe Konto: Bankname und Kontoname.
    const group = proposal({
      withoutIban: [{ id: 7, name: 'Gehalt', accountId: 3 }],
      banks: [
        { name: 'Gehalt', accountId: 3 },
        { name: 'Sparen', accountId: 3 },
      ],
    });
    expect(labelOf(group, active, 'bank:7')).toBe('Gehalt · Konto A');
    // Vorhandenes Bankkonto: Buchungskonto ist das des Bankkontos.
    const rows: Record<string, AccountRow> = {
      [pair.iban]: { pick: 'bank:7', name: '', loose: '', looseName: '', kind: 'giro', touched: true },
    };
    expect(toChoices([pair], rows, active)[pair.iban]).toEqual({ bank: { bankAccountId: 7 }, account: 3 });
  });

  test('an account without bank account gets one with its name', () => {
    const active = [acc(2, 'Konto B')];
    const p = proposal();
    expect(values(p, active)).toEqual(['ledger:2', 'new']);
    expect(labelOf(p, active, 'ledger:2')).toBe('Konto B');
    const rows: Record<string, AccountRow> = {
      [p.iban]: { pick: 'ledger:2', name: '', loose: '', looseName: '', kind: 'giro', touched: true },
    };
    expect(toChoices([p], rows, active)[p.iban]).toEqual({
      bank: { create: { name: 'Konto B', kind: 'giro' } },
      account: 2,
    });
  });

  test('a new account uses one name for both', () => {
    const active = [acc(2, 'Konto B')];
    const p = proposal();
    expect(labelOf(p, active, 'new')).toBe('Neues Konto');
    const rows: Record<string, AccountRow> = {
      [p.iban]: { pick: 'new', name: 'Neu', loose: '', looseName: '', kind: 'giro', touched: true },
    };
    expect(toChoices([p], rows, active)[p.iban]).toEqual({
      bank: { create: { name: 'Neu', kind: 'giro' } },
      account: 'new:Neu',
    });
  });

  test('another bank account keeps its own name', () => {
    const active = [acc(2, 'Konto B')];
    // Konto 2 hat schon ein Bankkonto, daher „Weiteres Bankkonto“.
    const p = proposal({ banks: [{ name: 'Erstkonto', accountId: 2 }] });
    expect(values(p, active)).toEqual(['more:2', 'new']);
    expect(labelOf(p, active, 'more:2')).toBe('Weiteres Bankkonto unter Konto B');
    const rows: Record<string, AccountRow> = {
      [p.iban]: { pick: 'more:2', name: 'Zweitkonto', loose: '', looseName: '', kind: 'giro', touched: true },
    };
    expect(toChoices([p], rows, active)[p.iban]).toEqual({
      bank: { create: { name: 'Zweitkonto', kind: 'giro' } },
      account: 2,
    });
  });

  test('an unassigned bank account needs an account', () => {
    const active = [acc(2, 'Konto B')];
    const p = proposal({ withoutIban: [{ id: 9, name: 'Alt', accountId: null }] });
    expect(labelOf(p, active, 'loose:9')).toBe('Alt (ohne Zuordnung)');
    const base = { pick: 'loose:9', name: '', looseName: '', kind: 'giro' as const, touched: true };
    // Ohne zweite Auswahl fehlt die Zuordnung.
    expect(toChoices([p], { [p.iban]: { ...base, loose: '' } }, active)[p.iban]).toBeNull();
    expect(toChoices([p], { [p.iban]: { ...base, loose: 'ledger:2' } }, active)[p.iban]).toEqual({
      bank: { bankAccountId: 9 },
      account: 2,
    });
    expect(toChoices([p], { [p.iban]: { ...base, loose: 'new', looseName: 'Neu2' } }, active)[p.iban]).toEqual({
      bank: { bankAccountId: 9 },
      account: 'new:Neu2',
    });
  });

  test('a known bank account only takes an account', () => {
    const active = [acc(2, 'Konto B'), acc(4, 'Konto D')];
    const p = proposal({
      bankAccountId: 5,
      bank: { bankAccountId: 5 },
      banks: [{ name: 'Bekannt', accountId: 4 }],
    });
    // Kein Bankkonto- und kein Excel-Eintrag. Konto 4 mit Bankkonto wird trotzdem als Buchungskonto angeboten.
    expect(values(p, active)).toEqual(['ledger:2', 'ledger:4', 'new']);
    const row: AccountRow = { pick: 'ledger:2', name: '', loose: '', looseName: '', kind: null, touched: true };
    expect(toChoices([p], { [p.iban]: row }, active)[p.iban]).toEqual({ bank: { bankAccountId: 5 }, account: 2 });
    expect(toChoices([p], { [p.iban]: { ...row, pick: '' } }, active)[p.iban]).toBeNull();
  });

  test('presets follow the proposal', () => {
    const active = [acc(2, 'Konto B'), acc(4, 'Konto D')];
    const pre = (account: StatementAccountProposal['account'], banks: StatementAccountProposal['banks'] = []) =>
      initialAccountRow(proposal({ account, banks }), active);
    // null: nichts vorausgewählt.
    expect(pre(null)).toMatchObject({ pick: '' });
    // new:X: neues Konto mit diesem Namen.
    expect(pre('new:Sparen')).toMatchObject({ pick: 'new', name: 'Sparen' });
    // Id ohne Bankkonto: Buchungskonto.
    expect(pre(2)).toMatchObject({ pick: 'ledger:2' });
    // Id mit Bankkonto: weiteres Bankkonto mit dem Namen aus dem Vorschlag.
    expect(pre(4, [{ name: 'Bank Girokonto', accountId: 4 }])).toMatchObject({ pick: 'more:4', name: 'Bank Girokonto' });
    // Archiviertes Konto wird nicht angeboten.
    expect(pre(8)).toMatchObject({ pick: '' });
  });

  test('changing the kind moves the preset, a manual choice stays', () => {
    const active = [acc(2, 'Konto B')];
    const p = proposal({
      accountByKind: { giro: null, savings: 'new:Tagesgeld', broker_cash: 2 },
    });
    const start = initialAccountRow(p, active);
    expect(start).toMatchObject({ pick: '', kind: 'giro', touched: false });
    // Ohne Handauswahl folgt die Vorauswahl der Art.
    expect(withKind(p, active, start, 'savings')).toMatchObject({ pick: 'new', name: 'Tagesgeld', kind: 'savings' });
    expect(withKind(p, active, start, 'broker_cash')).toMatchObject({ pick: 'ledger:2', kind: 'broker_cash' });
    // Mit Handauswahl bleibt das Buchungskonto, nur die Art wechselt.
    const manual: AccountRow = { ...start, pick: 'ledger:2', touched: true };
    expect(withKind(p, active, manual, 'savings')).toMatchObject({ pick: 'ledger:2', kind: 'savings' });
  });

  test('two new savings accounts share the account and get different bank names', () => {
    const active: Account[] = [];
    const first = proposal({ iban: 'DE00000000000000001111', kind: 'savings', account: 'new:Tagesgeld' });
    const second = proposal({ iban: 'DE00000000000000004321', kind: 'savings', account: 'new:Tagesgeld' });
    const rows = {
      [first.iban]: initialAccountRow(first, active),
      [second.iban]: initialAccountRow(second, active),
    };
    const choices = toChoices([first, second], rows, active);
    expect(choices[first.iban]).toEqual({ bank: { create: { name: 'Tagesgeld', kind: 'savings' } }, account: 'new:Tagesgeld' });
    expect(choices[second.iban]).toEqual({ bank: { create: { name: 'Tagesgeld 4321', kind: 'savings' } }, account: 'new:Tagesgeld' });
  });

  test('a taken bank name gets the end of the IBAN', () => {
    const active: Account[] = [];
    const p = proposal({
      iban: 'DE00000000000000004321',
      kind: 'savings',
      account: 'new:Tagesgeld',
      banks: [{ name: 'Tagesgeld', accountId: null }],
    });
    const rows = { [p.iban]: initialAccountRow(p, active) };
    expect(toChoices([p], rows, active)[p.iban]).toEqual({
      bank: { create: { name: 'Tagesgeld 4321', kind: 'savings' } },
      account: 'new:Tagesgeld',
    });
  });
});
