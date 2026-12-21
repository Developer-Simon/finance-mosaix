import { describe, expect, test } from 'vitest';
import { createBankAccount, updateBankAccount } from '../src/balances/bankAccounts.ts';
import { createAccount } from '../src/ledger/accounts.ts';
import { assertAccountChoices, proposeStatementAccounts } from '../src/statements/accounts.ts';
import { DuplicateNameError, UnresolvedConflictsError } from '../src/errors';
import { account, freshDb, statementFile } from './statement-helpers.ts';

// Gültige Test-IBANs (Mod-97), damit createBankAccount sie annimmt.
const GIRO = 'DE89370400440532013000';
const TAGESGELD = 'DE75512108001245126199';
const OTHER = 'DE02120300000000202051';

describe('Konten zuordnen', () => {
  test('unknown accounts: savings proposes a new ledger account, giro the only one', () => {
    const db = freshDb();
    const giroAccount = createAccount(db, 'Girokonto').id;
    const files = [
      statementFile('giro.pdf', [account({ iban: GIRO })]),
      statementFile('tagesgeld.pdf', [account({ iban: TAGESGELD, kind: 'savings', name: 'Tagesgeld' })]),
    ];
    const proposals = proposeStatementAccounts(db, files);
    const giro = proposals.find((p) => p.iban === GIRO);
    const savings = proposals.find((p) => p.iban === TAGESGELD);
    expect(giro).toMatchObject({
      bankAccountId: null, bank: { create: { name: 'Testbank Girokonto' } }, account: giroAccount, settled: false,
    });
    expect(savings).toMatchObject({
      bankAccountId: null, bank: { create: { name: 'Testbank Tagesgeld' } }, account: 'new:Tagesgeld', settled: false,
    });
  });

  test('the detected kind is preset, with a ledger account for each kind', () => {
    const db = freshDb();
    const only = createAccount(db, 'Haushalt').id;
    const files = [statementFile('broker.pdf', [account({ iban: GIRO, kind: 'broker_cash', name: 'Verrechnungskonto' })])];
    const [proposal] = proposeStatementAccounts(db, files);
    expect(proposal).toMatchObject({
      kind: 'broker_cash',
      bank: { create: { name: 'Testbank Verrechnungskonto', kind: 'broker_cash' } },
      account: only,
      accountByKind: { giro: only, savings: 'new:Tagesgeld', broker_cash: only },
    });
  });

  test('an open kind leaves kind and ledger account to choose', () => {
    const db = freshDb();
    const only = createAccount(db, 'Haushalt').id;
    const files = [statementFile('unbekannt.pdf', [account({ iban: GIRO, kind: null })])];
    const [proposal] = proposeStatementAccounts(db, files);
    expect(proposal).toMatchObject({
      kind: null,
      account: null,
      bank: { create: { name: 'Testbank Girokonto', kind: null } },
      accountByKind: { giro: only, savings: 'new:Tagesgeld', broker_cash: only },
    });
    expect(() => assertAccountChoices(db, files, {
      [GIRO]: { bank: { create: { name: 'Testbank Girokonto', kind: null } }, account: only },
    })).toThrow(UnresolvedConflictsError);
  });

  test('several ledger accounts leave the giro choice open', () => {
    const db = freshDb();
    const bar = createAccount(db, 'Bar').id;
    createAccount(db, 'Haushalt');
    const files = [statementFile('giro.pdf', [account({ iban: GIRO })])];
    expect(proposeStatementAccounts(db, files)[0]?.account).toBeNull();
    expect(() => assertAccountChoices(db, files, {})).toThrow(UnresolvedConflictsError);
    expect(() => assertAccountChoices(db, files, {
      [GIRO]: { bank: { create: { name: 'Testbank Girokonto', kind: 'giro' } }, account: bar },
    })).not.toThrow();
  });

  test('a bank account without IBAN from Excel is offered and keeps its ledger account', () => {
    const db = freshDb();
    const giro = createAccount(db, 'Girokonto').id;
    const kasse = createBankAccount(db, { name: 'Kasse', accountId: giro });
    const files = [statementFile('giro.pdf', [account({ iban: GIRO })])];
    const [proposal] = proposeStatementAccounts(db, files);
    expect(proposal?.withoutIban).toEqual([{ id: kasse.id, name: 'Kasse', accountId: giro }]);
    expect(() => assertAccountChoices(db, files, {
      [GIRO]: { bank: { bankAccountId: kasse.id }, account: giro },
    })).not.toThrow();
  });

  test('known and assigned accounts are settled', () => {
    const db = freshDb();
    const giro = createAccount(db, 'Girokonto').id;
    const bank = createBankAccount(db, { name: 'Girokonto', iban: GIRO, institution: 'Testbank', accountId: giro });
    const files = [statementFile('giro.pdf', [account({ iban: GIRO })])];
    expect(proposeStatementAccounts(db, files)[0]).toMatchObject({
      bankAccountId: bank.id, bank: { bankAccountId: bank.id }, account: giro, settled: true,
    });
    expect(() => assertAccountChoices(db, files, {})).not.toThrow();
  });

  test('an account with a bank account without IBAN is not preset', () => {
    const db = freshDb();
    const giro = createAccount(db, 'Girokonto').id;
    const tagesgeld = createAccount(db, 'Tagesgeld').id;
    createBankAccount(db, { name: 'Kasse', accountId: giro });
    createBankAccount(db, { name: 'Sparschwein', accountId: tagesgeld });
    const files = [
      statementFile('giro.pdf', [account({ iban: GIRO })]),
      statementFile('tagesgeld.pdf', [account({ iban: TAGESGELD, kind: 'savings', name: 'Tagesgeld' })]),
    ];
    const proposals = proposeStatementAccounts(db, files);
    expect(proposals.find((p) => p.iban === GIRO)).toMatchObject({ account: null, accountByKind: { giro: null } });
    expect(proposals.find((p) => p.iban === TAGESGELD)).toMatchObject({ account: null, accountByKind: { savings: null } });
  });

  test('an archived bank account without IBAN does not block the preset', () => {
    const db = freshDb();
    const giro = createAccount(db, 'Girokonto').id;
    const kasse = createBankAccount(db, { name: 'Kasse', accountId: giro });
    updateBankAccount(db, kasse.id, { archived: true });
    const [proposal] = proposeStatementAccounts(db, [statementFile('giro.pdf', [account({ iban: GIRO })])]);
    expect(proposal).toMatchObject({ account: giro, accountByKind: { giro } });
  });

  test('a known unassigned bank account keeps its preset', () => {
    const db = freshDb();
    const giro = createAccount(db, 'Girokonto').id;
    createBankAccount(db, { name: 'Kasse', accountId: giro });
    createBankAccount(db, { name: 'Girokonto', iban: GIRO, institution: 'Testbank', accountId: null });
    const [proposal] = proposeStatementAccounts(db, [statementFile('giro.pdf', [account({ iban: GIRO })])]);
    expect(proposal).toMatchObject({ settled: false, account: giro });
  });

  test('the proposal lists all bank accounts with their account', () => {
    const db = freshDb();
    const giro = createAccount(db, 'Girokonto').id;
    const kasse = createBankAccount(db, { name: 'Kasse', accountId: giro });
    updateBankAccount(db, kasse.id, { archived: true });
    createBankAccount(db, { name: 'Girokonto', iban: GIRO, institution: 'Testbank', accountId: giro });
    const [proposal] = proposeStatementAccounts(db, [statementFile('giro.pdf', [account({ iban: GIRO })])]);
    expect(proposal?.banks).toEqual([
      { name: 'Kasse', accountId: giro },
      { name: 'Girokonto', accountId: giro },
    ]);
  });

  test('two IBANs on one bank account are rejected', () => {
    const db = freshDb();
    const kasse = createBankAccount(db, { name: 'Kasse' });
    const files = [
      statementFile('giro.pdf', [account({ iban: GIRO })]),
      statementFile('tagesgeld.pdf', [account({ iban: TAGESGELD, kind: 'savings', name: 'Tagesgeld' })]),
    ];
    const choice = { bank: { bankAccountId: kasse.id }, account: 'new:Bank' as const };
    expect(() => assertAccountChoices(db, files, { [GIRO]: choice, [TAGESGELD]: choice }))
      .toThrow(DuplicateNameError);
  });

  test('a chosen bank account with another IBAN is rejected', () => {
    const db = freshDb();
    const bank = createBankAccount(db, { name: 'Girokonto', iban: GIRO });
    const files = [statementFile('other.pdf', [account({ iban: OTHER })])];
    expect(() => assertAccountChoices(db, files, {
      [OTHER]: { bank: { bankAccountId: bank.id }, account: 'new:Bank' },
    })).toThrow(DuplicateNameError);
  });
});
