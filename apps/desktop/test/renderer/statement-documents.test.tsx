import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { BankAccount, Depot } from '@mosaix/core';
import type { StatementAccountProposal, StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { DepotProposal, DocumentPlan, InterestProposal, PlannedEntry, PlannedSecurity } from '@mosaix/core/documents';
import type { LedgerApi } from '../../src/renderer/src/api/ledger';
import type { BalancesApi } from '../../src/renderer/src/api/balances';
import type { PortfolioApi } from '../../src/renderer/src/api/portfolio';
import type { StatementsApi, UploadedStatement } from '../../src/renderer/src/api/statements';
import { StatementImport } from '../../src/renderer/src/statements/StatementImport';
import { t } from '../../src/renderer/src/i18n';

/** Broker-Beleg ohne Auszug: eine Abrechnung mit einer Position. */
function documentFile(fileName: string): UploadedStatement {
  return {
    fileName,
    accepted: true,
    accounts: [],
    rejection: null,
    draft: null,
    confirmation: null,
    document: {
      key: 'sha-1',
      form: 'trade',
      label: 'order',
      kind: 'buy',
      date: '2025-06-02',
      positions: [{ name: 'Welt ETF', quantity: 3 }],
    },
  };
}

const NEW_DEPOT: DepotProposal = {
  key: 'scalable|2345678901',
  broker: 'scalable',
  number: '2345678901',
  depotId: null,
  suggestion: { create: { name: 'Scalable' } },
  bankAccountId: null,
  settled: false,
};

const KNOWN_DEPOT: DepotProposal = {
  key: 'trade_republic|1111',
  broker: 'trade_republic',
  number: '1111',
  depotId: 5,
  suggestion: { id: 5 },
  bankAccountId: null,
  settled: true,
};

/** Plan ohne Vorgänge: „Weiter“ ist frei. */
const EMPTY: DocumentPlan = {
  securities: [], depots: [{ id: 5, name: 'Scalable Hauptdepot' }], entries: [], known: 0,
  holdings: [], interest: [], rowLinks: [], open: [], tradePrices: 0, counts: { trades: 0, prices: 0, rates: 0 },
};

/** Ein Kauf ohne Wahl: offen, bis die Wahl „Neu anlegen“ oder „Überspringen“ trifft. */
const OPEN_ENTRY: PlannedEntry = {
  key: 'k', form: 'trade', label: 'order', securityKey: 'isin:a', toSecurityKey: null, depotId: 5, otherDepot: null,
  date: '2025-06-02', valueDate: '2025-06-04', quantity: 3, amountCents: 30000, feeCents: 0,
  choice: null, options: [], reason: null, estimate: null, missing: 0, booking: null,
};
const WELT: PlannedSecurity = { key: 'isin:a', ref: { name: 'Welt ETF', isin: null, symbol: null }, target: { id: 7 }, known: true };
const OPEN: DocumentPlan = { ...EMPTY, securities: [WELT], entries: [OPEN_ENTRY], open: ['k'], tradePrices: 0, counts: { trades: 1, prices: 0, rates: 0 } };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const DEPOTS: Depot[] = [{ id: 5, name: 'Scalable Hauptdepot', bankAccountId: null, archived: false }];
const BANKS = [{ id: 9, name: 'Tagesgeld', iban: 'DE99', institution: null }] as unknown as BankAccount[];

/** Oberfläche bis zum Konten-Schritt mit einer Beleg-Datei; die Vorschläge kommen vom Test. */
function rendered(depots: DepotProposal[], interest: InterestProposal[]) {
  const api = {
    start: vi.fn(async () => ({ importId: 'imp-1' })),
    addFile: vi.fn(async (_id: string, file: File) => documentFile(file.name)),
    removeFile: vi.fn(async () => {}),
    removeDocument: vi.fn(async () => {}),
    accounts: vi.fn(async () => []),
    documentAccounts: vi.fn(async () => ({ depots, interest })),
    documentPlan: vi.fn(async () => EMPTY),
    preview: vi.fn(async () => ({ statements: [], omitted: [], transferCategoryId: null })),
    commit: vi.fn(),
    discard: vi.fn(async () => {}),
  };
  const ledger = {
    categories: vi.fn(async () => []),
    accounts: vi.fn(async () => []),
  } as unknown as LedgerApi;
  const portfolio = { options: vi.fn(async () => ({ securities: [], depots: DEPOTS.map((d) => ({ ...d, used: false })) })) } as unknown as PortfolioApi;
  const balances = { bankAccounts: vi.fn(async () => BANKS) } as unknown as BalancesApi;
  render(
    <StatementImport
      api={api as unknown as StatementsApi}
      ledger={ledger}
      portfolio={portfolio}
      balances={balances}
      onNavigate={vi.fn()}
    />,
  );
  return api;
}

async function uploadAndNext(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'depot.pdf', { type: 'application/pdf' }));
  await screen.findByText('depot.pdf');
  await user.click(screen.getByRole('button', { name: t('import.next') }));
}

const next = () => screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;

describe('StatementImport: Depots und Zinskonten der Broker-Belege', () => {
  test('a new depot number shows the existing depots and create, with the number', async () => {
    const user = userEvent.setup();
    const api = rendered([NEW_DEPOT], []);

    await uploadAndNext(user);

    expect(await screen.findByRole('heading', { name: t('statements.documents.title') })).toBeTruthy();
    const row = screen.getByText('Depotnummer 2345678901', { exact: false }).closest('tr') as HTMLElement;
    // Vorbelegt: neues Depot mit dem Namen aus dem Vorschlag.
    expect((within(row).getByRole('textbox', { name: t('statements.accounts.name') }) as HTMLInputElement).value).toBe('Scalable');

    await user.click(within(row).getByRole('button', { name: /^Depot:/ }));
    expect(screen.getByRole('option', { name: t('statements.documents.create') })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: 'Scalable Hauptdepot' }));
    expect(within(row).queryByRole('textbox', { name: t('statements.accounts.name') })).toBeNull();

    await user.click(next());
    // Nur Belege: keine Anfrage an die Vorschau.
    await vi.waitFor(() => expect(api.preview).not.toHaveBeenCalled());
  });

  test('a new depot without a name blocks Next', async () => {
    const user = userEvent.setup();
    rendered([NEW_DEPOT], []);

    await uploadAndNext(user);

    const row = screen.getByText('Depotnummer 2345678901', { exact: false }).closest('tr') as HTMLElement;
    await user.clear(within(row).getByRole('textbox', { name: t('statements.accounts.name') }));
    expect(next().disabled).toBe(true);
    await user.type(within(row).getByRole('textbox', { name: t('statements.accounts.name') }), 'Zweit');
    expect(next().disabled).toBe(false);
  });

  test('known depots and interest accounts skip the step, without a preview request', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE99', bankAccountId: 9, settled: true }]);

    await uploadAndNext(user);

    await vi.waitFor(() => expect(api.documentAccounts).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('heading', { name: t('statements.documents.title') })).toBeNull();
    expect(screen.queryByRole('heading', { name: t('statements.accounts.title') })).toBeNull();
    expect(api.preview).not.toHaveBeenCalled();
  });

  test('an interest account without a known bank account needs a choice', async () => {
    const user = userEvent.setup();
    rendered([KNOWN_DEPOT], [{ iban: 'DE77', bankAccountId: null, settled: false }]);

    await uploadAndNext(user);

    const row = screen.getByText('DE77', { exact: false, selector: 'span' }).closest('tr') as HTMLElement;
    expect(next().disabled).toBe(true);
    await user.click(within(row).getByRole('button', { name: /^Bankkonto:/ }));
    await user.click(screen.getByRole('option', { name: 'Tagesgeld' }));
    expect(next().disabled).toBe(false);
  });
});

describe('StatementImport: Prüfung der Broker-Belege', () => {
  const entryRow = () => document.querySelector('[data-entry="k"]') as HTMLElement;
  const choose = async (user: ReturnType<typeof userEvent.setup>, option: string) => {
    await user.click(within(entryRow()).getByRole('button', { name: /^Wahl:/ }));
    await user.click(screen.getByRole('option', { name: option }));
  };

  test('jede Änderung fragt neu an; die ältere Antwort gilt nicht mehr, „Weiter“ wartet', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE99', bankAccountId: 9, settled: true }]);
    const late = deferred<DocumentPlan>();
    api.documentPlan
      .mockResolvedValueOnce(OPEN)
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(EMPTY);

    await uploadAndNext(user);
    await screen.findByRole('button', { name: t('statements.documents.openCount', { n: 1 }) });

    await choose(user, t('statements.entries.new'));
    // Während der Anfrage bleibt die Liste stehen, „Weiter“ ist gesperrt.
    expect(api.documentPlan).toHaveBeenCalledTimes(2);
    expect(entryRow()).not.toBeNull();
    expect(document.querySelector('.document-review')?.getAttribute('aria-busy')).toBe('true');
    expect(next().disabled).toBe(true);

    // Die zweite Änderung fragt erneut an; deren Antwort ist die neueste.
    await choose(user, t('statements.entries.skip'));
    await vi.waitFor(() => expect(next().disabled).toBe(false));
    expect(api.documentPlan).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('button', { name: t('statements.documents.openCount', { n: 1 }) })).toBeNull();

    // Kommt die ältere Antwort jetzt, wird sie verworfen.
    await act(async () => late.resolve(OPEN));
    expect(next().disabled).toBe(false);
    expect(screen.queryByRole('button', { name: t('statements.documents.openCount', { n: 1 }) })).toBeNull();
  });

  test('der Knopf „n Entscheidungen offen“ öffnet die Gruppe und setzt den Fokus auf die erste offene Stelle', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE99', bankAccountId: 9, settled: true }]);
    api.documentPlan.mockResolvedValue(OPEN);

    await uploadAndNext(user);
    expect(next().disabled).toBe(true);
    await user.click(await screen.findByRole('button', { name: t('statements.documents.openCount', { n: 1 }) }));

    expect(document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry')).toBe('k');
  });

  test('eine erledigte Zins-IBAN ohne Bankkonto sperrt den Schritt nicht und braucht keine Wahl', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE55', bankAccountId: null, settled: true }]);

    await uploadAndNext(user);

    await vi.waitFor(() => expect(api.documentPlan).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('heading', { name: t('statements.accounts.title') })).toBeNull();
    await vi.waitFor(() => expect(next().disabled).toBe(false));
  });
});

describe('StatementImport: Fehler der Belegs-Anfrage', () => {
  const DONE: DocumentPlan = {
    ...EMPTY, securities: [WELT], entries: [{ ...OPEN_ENTRY, choice: { as: 'new' } }], open: [], tradePrices: 0, counts: { trades: 1, prices: 0, rates: 0 },
  };
  const retry = () => screen.getByRole('button', { name: t('statements.documents.retry') });
  const choose = async (user: ReturnType<typeof userEvent.setup>, option: string) => {
    await user.click(within(document.querySelector('[data-entry="k"]') as HTMLElement).getByRole('button', { name: /^Wahl:/ }));
    await user.click(screen.getByRole('option', { name: option }));
  };

  test('scheitert die erste Anfrage, endet die Vorbereitung und „Erneut versuchen“ fragt neu an', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE99', bankAccountId: 9, settled: true }]);
    api.documentPlan.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(OPEN);

    await uploadAndNext(user);
    await screen.findByRole('alert');
    expect(screen.queryByText(t('statements.previewLoading'))).toBeNull();
    expect(next().disabled).toBe(true);

    await user.click(retry());
    await screen.findByRole('button', { name: t('statements.documents.openCount', { n: 1 }) });
    expect(api.documentPlan).toHaveBeenCalledTimes(2);
  });

  test('scheitert die Anfrage nach einer Änderung, bleibt „Weiter“ gesperrt, bis „Erneut versuchen“ gelingt', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE99', bankAccountId: 9, settled: true }]);
    api.documentPlan.mockResolvedValueOnce(DONE).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(DONE);

    await uploadAndNext(user);
    await vi.waitFor(() => expect(next().disabled).toBe(false));

    await user.click(screen.getByRole('button', { name: /Welt ETF/ }));
    await choose(user, t('statements.entries.skip'));
    await screen.findByRole('button', { name: t('statements.documents.retry') });
    expect(next().disabled).toBe(true);

    await user.click(retry());
    await vi.waitFor(() => expect(next().disabled).toBe(false));
    expect(api.documentPlan).toHaveBeenCalledTimes(3);
  });
});

/** Zeile eines Auszugs, die als Einzelbuchung neu gebucht wird. */
function statementRow(key: string): StatementRow {
  return {
    key, bookingDate: '2026-03-02', valueDate: '2026-03-02', cents: -1250, counterparty: 'Bäckerei', counterpartyIban: null,
    operation: 'Lastschrift', purpose: 'Brot', rawText: 'Brot', previous: null, sourceId: null, text: 'Bäckerei', party: 'BAECKEREI',
    suggestionsOff: false, suggestion: { text: 'Bäckerei', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false, candidates: [], containedIn: null, partners: [], booking: 'new', partner: null, open: [],
  };
}

const STATEMENT_PREVIEW: StatementPlan = {
  omitted: [], transferCategoryId: null,
  statements: [{ iban: 'DE11', name: 'Tagesgeld', fileName: 'a.pdf', from: '2026-03-01', to: '2026-03-31', account: 3, rows: [statementRow('a')], duplicates: 0, gaps: [], stands: [] }],
};

const SAVINGS_ACCOUNT: StatementAccountProposal = {
  iban: 'DE11', name: 'Tagesgeld', institution: 'Bank', kind: 'savings', bankAccountId: null,
  bank: { create: { name: 'Bank Tagesgeld', kind: 'savings' } }, account: 'new:Tagesgeld',
  accountByKind: { giro: 'new:Bank', savings: 'new:Tagesgeld', broker_cash: 'new:Bank' },
  withoutIban: [], banks: [], settled: false,
};

describe('StatementImport: Vorgänge ohne Beleg', () => {
  test('a statement without any document still asks for the plan, so older trades find their booking', async () => {
    const user = userEvent.setup();
    const statement: UploadedStatement = {
      fileName: 'a.pdf', accepted: true,
      accounts: [{ iban: 'DE11', name: 'Tagesgeld', from: '2026-03-01', to: '2026-03-31', lines: 1 }],
      rejection: null, draft: null, confirmation: null, document: null,
    };
    const older: DocumentPlan = {
      ...EMPTY,
      rowLinks: [{ row: 'a', tradeId: 11, kind: 'buy', securityName: 'Beispiel ETF', linked: true }],
    };
    const api = {
      start: vi.fn(async () => ({ importId: 'imp-1' })),
      addFile: vi.fn(async () => statement),
      removeFile: vi.fn(async () => {}),
      accounts: vi.fn(async () => [SAVINGS_ACCOUNT]),
      documentAccounts: vi.fn(async () => ({ depots: [], interest: [] })),
      documentPlan: vi.fn(async (_importId: string, _body: unknown) => older),
      preview: vi.fn(async () => STATEMENT_PREVIEW),
      group: vi.fn(async () => ({ block: null, candidates: [] })),
      discard: vi.fn(async () => {}),
    };
    const ledger = { categories: vi.fn(async () => []), accounts: vi.fn(async () => [{ id: 3, name: 'Giro', archived: false }]) } as unknown as LedgerApi;
    const portfolio = { options: vi.fn(async () => ({ securities: [], depots: [] })) } as unknown as PortfolioApi;
    const balances = { bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi;
    render(
      <StatementImport
        api={api as unknown as StatementsApi}
        ledger={ledger}
        portfolio={portfolio}
        balances={balances}
        onNavigate={vi.fn()}
      />,
    );

    await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    await screen.findByText('a.pdf');
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: t('import.next') }));

    // Die Anfrage kommt ohne Beleg, und der Hinweis steht an der Auszugszeile.
    await screen.findByText('gehört zu Kauf Beispiel ETF');
    expect(api.documentPlan).toHaveBeenCalled();
    expect(api.documentPlan.mock.calls[0]![1]).toMatchObject({ rows: ['a'], decisions: {} });
  });
});

describe('StatementImport: Schalter an der Auszugszeile', () => {
  test('der Schalter „gehört zu“ springt sofort um, auch wenn die Planabfrage nicht antwortet', async () => {
    const user = userEvent.setup();
    const statement: UploadedStatement = {
      fileName: 'a.pdf', accepted: true,
      accounts: [{ iban: 'DE11', name: 'Tagesgeld', from: '2026-03-01', to: '2026-03-31', lines: 1 }],
      rejection: null, draft: null, confirmation: null, document: null,
    };
    const older: DocumentPlan = {
      ...EMPTY,
      rowLinks: [{ row: 'a', tradeId: 11, kind: 'buy', securityName: 'Beispiel ETF', linked: true }],
    };
    // Die erste Antwort kommt; jede weitere Anfrage bleibt offen, der Schalter darf nicht auf sie warten.
    const documentPlan = vi.fn<(importId: string, body: unknown) => Promise<DocumentPlan>>()
      .mockResolvedValueOnce(older)
      .mockReturnValue(new Promise<DocumentPlan>(() => {}));
    const api = {
      start: vi.fn(async () => ({ importId: 'imp-1' })),
      addFile: vi.fn(async () => statement),
      removeFile: vi.fn(async () => {}),
      accounts: vi.fn(async () => [SAVINGS_ACCOUNT]),
      documentAccounts: vi.fn(async () => ({ depots: [], interest: [] })),
      documentPlan,
      preview: vi.fn(async () => STATEMENT_PREVIEW),
      group: vi.fn(async () => ({ block: null, candidates: [] })),
      discard: vi.fn(async () => {}),
    };
    const ledger = { categories: vi.fn(async () => []), accounts: vi.fn(async () => [{ id: 3, name: 'Giro', archived: false }]) } as unknown as LedgerApi;
    const portfolio = { options: vi.fn(async () => ({ securities: [], depots: [] })) } as unknown as PortfolioApi;
    const balances = { bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi;
    render(
      <StatementImport
        api={api as unknown as StatementsApi}
        ledger={ledger}
        portfolio={portfolio}
        balances={balances}
        onNavigate={vi.fn()}
      />,
    );

    await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    await screen.findByText('a.pdf');
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: t('import.next') }));

    const toggle = await screen.findByRole('switch', { name: t('statements.row.linkSwitch') }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await user.click(toggle);
    expect(toggle.checked).toBe(false);
    expect(documentPlan).toHaveBeenCalledTimes(2);
  });
});

describe('StatementImport: Übernahme der Belege', () => {
  const COMMITTED = {
    created: 0, linked: 0, skipped: 0, pairs: 0, balances: 0, conflicts: 0, deposits: 0, trades: 1, prices: 0, rates: 0,
    needsSplit: false, month: '2025-06', backupFile: 'backup.db', canUndo: true, canRedo: false,
  };

  test('die Wahl im Vorgang kommt im Commit an, samt Depots, Zinskonten und Zeilen', async () => {
    const user = userEvent.setup();
    const api = rendered([KNOWN_DEPOT], [{ iban: 'DE99', bankAccountId: 9, settled: true }]);
    api.documentPlan.mockResolvedValueOnce(OPEN).mockResolvedValue({ ...OPEN, entries: [{ ...OPEN_ENTRY, choice: { as: 'new' } }], open: [] });
    api.commit.mockResolvedValue(COMMITTED);

    await uploadAndNext(user);
    await user.click(await screen.findByRole('button', { name: t('statements.documents.openCount', { n: 1 }) }));
    await user.click(within(document.querySelector('[data-entry="k"]') as HTMLElement).getByRole('button', { name: /^Wahl:/ }));
    await user.click(screen.getByRole('option', { name: t('statements.entries.new') }));
    await vi.waitFor(() => expect(next().disabled).toBe(false));

    await user.click(next());
    await user.click(await screen.findByRole('button', { name: / übernehmen$/ }));

    expect(api.commit).toHaveBeenCalledTimes(1);
    expect(api.commit.mock.calls[0]![1]).toMatchObject({
      documents: { decisions: { entries: { k: { choice: { as: 'new' } } } }, rows: [] },
    });
  });

  test('ein Import nur aus Kontoauszügen bleibt bei einer fehlgeschlagenen Planabfrage frei und ohne Belege', async () => {
    const user = userEvent.setup();
    const statement: UploadedStatement = {
      fileName: 'a.pdf', accepted: true,
      accounts: [{ iban: 'DE11', name: 'Tagesgeld', from: '2026-03-01', to: '2026-03-31', lines: 1 }],
      rejection: null, draft: null, confirmation: null, document: null,
    };
    const api = {
      start: vi.fn(async () => ({ importId: 'imp-1' })),
      addFile: vi.fn(async () => statement),
      removeFile: vi.fn(async () => {}),
      accounts: vi.fn(async () => [SAVINGS_ACCOUNT]),
      documentPlan: vi.fn(async () => { throw new Error('offline'); }),
      preview: vi.fn(async () => STATEMENT_PREVIEW),
      group: vi.fn(async () => ({ block: null, candidates: [] })),
      commit: vi.fn(async (_id: string, _body: Record<string, unknown>) => ({ created: 1, linked: 0, skipped: 0, pairs: 0, balances: 0, conflicts: 0, deposits: 0, trades: 0, prices: 0, rates: 0, needsSplit: false, month: '2026-03', backupFile: 'backup.db', canUndo: true, canRedo: false })),
      discard: vi.fn(async () => {}),
    };
    const ledger = { categories: vi.fn(async () => []), accounts: vi.fn(async () => [{ id: 3, name: 'Giro', archived: false }]) } as unknown as LedgerApi;
    const portfolio = { options: vi.fn(async () => ({ securities: [], depots: [] })) } as unknown as PortfolioApi;
    const balances = { bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi;
    render(
      <StatementImport
        api={api as unknown as StatementsApi}
        ledger={ledger}
        portfolio={portfolio}
        balances={balances}
        onNavigate={vi.fn()}
      />,
    );

    await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    await screen.findByText('a.pdf');
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: t('import.next') }));

    // Die Anfrage scheitert, und „Weiter“ bleibt trotzdem frei.
    await vi.waitFor(() => expect(api.documentPlan).toHaveBeenCalled());
    await user.click(await screen.findByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: / übernehmen$/ }));

    expect(api.commit).toHaveBeenCalledTimes(1);
    expect(api.commit.mock.calls[0]![1]).not.toHaveProperty('documents');
  });
});

describe('StatementImport: Verknüpfungen ohne Beleg übernehmen', () => {
  const LINKED: DocumentPlan = {
    ...EMPTY,
    rowLinks: [{ row: 'a', tradeId: 11, kind: 'buy', securityName: 'Beispiel ETF', linked: true }],
  };

  /** Nur ein Kontoauszug, bis zur Prüfung; die Planantworten kommen vom Test. */
  async function review(documentPlan: ReturnType<typeof vi.fn<(importId: string, body: unknown) => Promise<DocumentPlan>>>) {
    const user = userEvent.setup();
    const statement: UploadedStatement = {
      fileName: 'a.pdf', accepted: true,
      accounts: [{ iban: 'DE11', name: 'Tagesgeld', from: '2026-03-01', to: '2026-03-31', lines: 1 }],
      rejection: null, draft: null, confirmation: null, document: null,
    };
    const api = {
      start: vi.fn(async () => ({ importId: 'imp-1' })),
      addFile: vi.fn(async () => statement),
      removeFile: vi.fn(async () => {}),
      accounts: vi.fn(async () => [SAVINGS_ACCOUNT]),
      documentAccounts: vi.fn(async () => ({ depots: [], interest: [] })),
      documentPlan,
      preview: vi.fn(async () => STATEMENT_PREVIEW),
      group: vi.fn(async () => ({ block: null, candidates: [] })),
      commit: vi.fn(async (_id: string, _body: Record<string, unknown>) => ({ created: 1, linked: 0, skipped: 0, pairs: 0, balances: 0, conflicts: 0, deposits: 0, trades: 0, prices: 0, rates: 0, needsSplit: false, month: '2026-03', backupFile: 'backup.db', canUndo: true, canRedo: false })),
      discard: vi.fn(async () => {}),
    };
    const ledger = { categories: vi.fn(async () => []), accounts: vi.fn(async () => [{ id: 3, name: 'Giro', archived: false }]) } as unknown as LedgerApi;
    const portfolio = { options: vi.fn(async () => ({ securities: [], depots: [] })) } as unknown as PortfolioApi;
    const balances = { bankAccounts: vi.fn(async () => []) } as unknown as BalancesApi;
    render(<StatementImport api={api as unknown as StatementsApi} ledger={ledger} portfolio={portfolio} balances={balances} onNavigate={vi.fn()} />);

    await user.upload(screen.getByLabelText(t('statements.choose')), new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    await screen.findByText('a.pdf');
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    await user.click(await screen.findByRole('button', { name: t('import.next') }));
    await screen.findByRole('switch', { name: t('statements.row.linkSwitch') });

    const commit = async (): Promise<Record<string, unknown>> => {
      await user.click(screen.getByRole('button', { name: t('import.next') }));
      await user.click(await screen.findByRole('button', { name: / übernehmen$/ }));
      expect(api.commit).toHaveBeenCalledTimes(1);
      return api.commit.mock.calls[0]![1];
    };
    return { user, commit };
  }

  const toggle = () => screen.queryByRole('switch', { name: t('statements.row.linkSwitch') });

  test('a link shown as on is committed without touching the switch', async () => {
    const { commit } = await review(vi.fn<(importId: string, body: unknown) => Promise<DocumentPlan>>().mockResolvedValue(LINKED));
    expect(await commit()).toMatchObject({ documents: { rows: ['a'], decisions: {} } });
  });

  test('a failed plan after an answer hides the switch and commits no links', async () => {
    const { user, commit } = await review(
      vi.fn<(importId: string, body: unknown) => Promise<DocumentPlan>>().mockResolvedValueOnce(LINKED).mockRejectedValue(new Error('offline')),
    );
    await user.click(toggle()!);
    await vi.waitFor(() => expect(toggle()).toBeNull());
    expect(next().disabled).toBe(false);
    expect(await commit()).not.toHaveProperty('documents');
  });

  test('"Next" waits for a running plan request, so nothing unseen is committed', async () => {
    const answer = deferred<DocumentPlan>();
    const { user } = await review(
      vi.fn<(importId: string, body: unknown) => Promise<DocumentPlan>>().mockResolvedValueOnce(LINKED).mockReturnValue(answer.promise),
    );
    await user.click(toggle()!);
    expect(next().disabled).toBe(true);
    await act(async () => answer.resolve(LINKED));
    expect(next().disabled).toBe(false);
  });

  test('a decision for a row that left the plan is not sent', async () => {
    const { user, commit } = await review(
      vi.fn<(importId: string, body: unknown) => Promise<DocumentPlan>>().mockResolvedValueOnce(LINKED).mockResolvedValue(EMPTY),
    );
    await user.click(toggle()!);
    await vi.waitFor(() => expect(toggle()).toBeNull());
    expect(await commit()).not.toHaveProperty('documents');
  });
});
