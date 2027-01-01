import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { CategoryNode } from '@mosaix/core';
import type { PlannedRowLink } from '@mosaix/core/documents';
import { formatCents } from '@mosaix/core/money';
import { StatementReview } from '../../src/renderer/src/statements/StatementReview';
import type { Decisions } from '../../src/renderer/src/statements/rowsModel';
import { t } from '../../src/renderer/src/i18n';

function row(key: string, overrides: Partial<StatementRow> = {}): StatementRow {
  return {
    key,
    bookingDate: '2026-03-02',
    valueDate: '2026-03-02',
    cents: -1250,
    counterparty: 'Bäckerei',
    counterpartyIban: null,
    operation: 'Lastschrift',
    purpose: 'Brot',
    rawText: 'Brot',
    previous: null,
    sourceId: null,
    text: 'Bäckerei',
    party: 'BAECKEREI',
    suggestionsOff: false,
    suggestion: { text: 'Bäckerei', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false,
    candidates: [],
    containedIn: null,
    partners: [],
    booking: 'new',
    partner: null,
    open: [],
    ...overrides,
  };
}

function plan(rows: StatementRow[], extra: Partial<StatementPlan['statements'][number]> = {}, omitted: string[] = []): StatementPlan {
  return {
    omitted,
    transferCategoryId: null,
    statements: [{
      iban: 'DE00',
      name: 'Girokonto',
      fileName: 'a.pdf',
      from: '2026-03-01',
      to: '2026-03-31',
      account: 3,
      rows,
      duplicates: 1,
      gaps: [],
      stands: [],
      ...extra,
    }],
  };
}

/** Hält die Entscheidungen wie die Eltern-Komponente. */
function Harness({ value, onNext = vi.fn(), categories = [] }: { value: StatementPlan; onNext?: () => void; categories?: CategoryNode[] }) {
  const [decisions, setDecisions] = useState<Decisions>({});
  return (
    <StatementReview
      plan={value}
      decisions={decisions}
      categories={categories}
      groups={[]}
      onGroups={vi.fn()}
      checkGroup={vi.fn()}
      kept={new Set()}
      onKeep={vi.fn()}
      onChange={setDecisions}
      onBack={vi.fn()}
      onNext={onNext}
    />
  );
}

function rowEl(index: number): HTMLElement {
  return document.querySelectorAll<HTMLElement>('.statement-row')[index] as HTMLElement;
}

describe('statement review', () => {
  test('shows statements, counts, gaps and omitted accounts', () => {
    const value = plan(
      [row('a'), row('b', { text: 'Kiosk' })],
      { duplicates: 1, gaps: [{ side: 'before', date: '2026-03-01', expectedCents: 10000, actualCents: 9000 }] },
      ['Tagesgeld.pdf'],
    );
    render(<Harness value={value} />);

    expect(screen.getByText(t('statements.review.head', { n: 2, m: 1 }))).toBeTruthy();
    expect(screen.getByText(t('statements.review.newCount', { n: 2 }))).toBeTruthy();
    expect(screen.getByText(
      t('statements.review.gapBefore', { a: formatCents(9000), b: formatCents(10000) }),
    )).toBeTruthy();
    expect(screen.getByText(t('statements.review.omitted', { names: 'Tagesgeld.pdf' }))).toBeTruthy();
  });

  test('text and category can be edited, then applied to the same party', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a'), row('b')])} />);

    const text = within(rowEl(0)).getByLabelText(t('statements.row.text'));
    await user.clear(text);
    await user.type(text, 'Brot');
    await user.click(screen.getByRole('button', {
      name: t('statements.review.applyParty', { n: 1, party: 'Bäckerei' }),
    }));

    expect((within(rowEl(1)).getByLabelText(t('statements.row.text')) as HTMLInputElement).value).toBe('Brot');
  });

  test('an ambiguous row blocks Next until a booking is chosen', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    const open = row('a', {
      booking: null,
      open: ['booking'],
      candidates: [
        { transactionId: 7, date: '2026-02-20', text: 'Miete', excelNr: 12 },
        { transactionId: 8, date: '2026-02-21', text: 'Miete alt', excelNr: null },
      ],
    });
    render(<Harness value={plan([open])} onNext={onNext} />);

    const next = screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(screen.getByText(t('statements.review.open', { n: 1 }))).toBeTruthy();

    await user.click(within(rowEl(0)).getAllByRole('button')[0] as HTMLElement);
    await user.click(screen.getByRole('option', { name: t('statements.row.link', { nr: 12, text: 'Miete' }) }));

    expect((screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole('button', { name: t('import.next') }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  test('a booking chosen in one row is not offered in another', async () => {
    const user = userEvent.setup();
    const candidate = { transactionId: 7, date: '2026-02-20', text: 'Miete', excelNr: 12 };
    const first = row('a', { booking: null, open: ['booking'], candidates: [candidate] });
    const second = row('b', { booking: null, open: ['booking'], candidates: [candidate] });
    render(<Harness value={plan([first, second])} />);

    await user.click(within(rowEl(0)).getAllByRole('button')[0] as HTMLElement);
    await user.click(screen.getByRole('option', { name: t('statements.row.link', { nr: 12, text: 'Miete' }) }));

    await user.click(within(rowEl(1)).getAllByRole('button')[0] as HTMLElement);
    expect(within(rowEl(1)).queryByRole('option', { name: t('statements.row.link', { nr: 12, text: 'Miete' }) })).toBeNull();
  });

  test('a missing category does not block', () => {
    render(<Harness value={plan([row('a', { booking: 'new' })])} />);
    expect((screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('the category choices offer subcategories and bookable main categories, never a main category with children', async () => {
    const user = userEvent.setup();
    const categories = [
      { id: 1, parentId: null, name: 'Wohnen', kind: 'expense', sortOrder: 1, children: [{ id: 2, parentId: 1, name: 'Strom', kind: 'expense', sortOrder: 1, children: [] }] },
      { id: 3, parentId: null, name: 'Lebensmittel', kind: 'expense', sortOrder: 2, children: [] },
    ] as unknown as CategoryNode[];
    render(<Harness value={plan([row('a')])} categories={categories} />);

    await user.click(within(rowEl(0)).getByRole('button', { name: t('statements.row.category') }));
    const names = screen.getAllByRole('option').map((option) => option.textContent);
    expect(names).toContain('Wohnen / Strom');
    expect(names).toContain('Lebensmittel');
    expect(names).not.toContain('Wohnen');
  });

  test('shows the bank party, the suggested text and the source', () => {
    const categories = [{ id: 5, parentId: null, name: 'Lebensmittel', kind: 'expense', sortOrder: 1, children: [] }] as unknown as CategoryNode[];
    const value = plan([row('a', {
      text: 'REWE Markt GmbH 4711',
      party: 'REWE MARKT',
      suggestion: {
        text: 'REWE',
        textSource: { kind: 'excel', text: 'REWE' },
        categoryId: 5,
        categorySource: { kind: 'excel', text: 'REWE' },
      },
    })]);
    render(<Harness value={value} categories={categories} />);

    expect(within(rowEl(0)).getByText('REWE Markt GmbH 4711').className).toBe('statement-row-text');
    expect((within(rowEl(0)).getByLabelText(t('statements.row.text')) as HTMLInputElement).value).toBe('REWE');
    expect(within(rowEl(0)).getByText(t('statements.source.excel', { text: 'REWE' })).className).toBe('statement-source');
  });

  test('the source disappears after a change', async () => {
    const user = userEvent.setup();
    const value = plan([row('a', {
      suggestion: { text: 'Brot', textSource: { kind: 'keyword', word: 'BROT' }, categoryId: null, categorySource: null },
    })]);
    render(<Harness value={value} />);
    const source = t('statements.source.text', { source: t('statements.source.keyword', { word: 'BROT' }) });
    expect(within(rowEl(0)).getByText(source)).toBeTruthy();

    const text = within(rowEl(0)).getByLabelText(t('statements.row.text'));
    await user.clear(text);
    await user.type(text, 'Frühstück');

    expect(within(rowEl(0)).queryByText(source)).toBeNull();
  });

  test('only the text has a source', () => {
    const value = plan([row('a', {
      suggestion: { text: 'Brot', textSource: { kind: 'learned', count: 1 }, categoryId: null, categorySource: null },
    })]);
    render(<Harness value={value} />);

    expect(within(rowEl(0)).getByText(
      t('statements.source.text', { source: t('statements.source.learnedOne') }),
    ).className).toBe('statement-source');
  });

  test('shows operation and purpose below the bank party, the raw line if both add nothing', () => {
    const value = plan([
      row('a', { operation: 'Kartenzahlung', purpose: 'Filiale Musterstadt 12.03.' }),
      row('b', { text: 'Lastschrift', counterparty: null, operation: 'Lastschrift', purpose: '', rawText: '02.03. Lastschrift Ref 4711' }),
    ]);
    render(<Harness value={value} />);

    expect(rowEl(0).querySelector('.statement-row-details')!.textContent).toBe('Kartenzahlung · Filiale Musterstadt 12.03.');
    expect(rowEl(1).querySelector('.statement-row-details')!.textContent).toBe('02.03. Lastschrift Ref 4711');
  });

  test('a row that is part of a booking says so instead of being booked', () => {
    const value = plan([row('a', { booking: 'skip', containedIn: { transactionId: 4, date: '2026-03-10', text: 'Invest', excelNr: 12 } })]);
    render(<Harness value={value} />);

    expect(within(rowEl(0)).getByText(t('statements.row.contained', { nr: 12, text: 'Invest' }))).toBeTruthy();
    expect(within(rowEl(0)).queryByLabelText(t('statements.row.text'))).toBeNull();
  });

  test('a click on date or text selects the row', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a', { text: 'Bäckerei A' })])} />);
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: t('statements.group.select', { text: 'Bäckerei A' }) });

    await user.click(screen.getByText('Bäckerei A'));
    expect(box.checked).toBe(true);
    await user.click(screen.getByText('Bäckerei A'));
    expect(box.checked).toBe(false);
  });

  test('keeps the selection bar and the footer in one sticky dock', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan([row('a', { text: 'Bäckerei A' }), row('b', { text: 'Bäckerei B' })])} />);

    await user.click(screen.getByRole('checkbox', { name: t('statements.group.select', { text: 'Bäckerei A' }) }));
    await user.click(screen.getByRole('checkbox', { name: t('statements.group.select', { text: 'Bäckerei B' }) }));

    const dock = document.querySelector('.statement-review-dock');
    // Ohne diese Zeile wäre der Test grün, solange es den Sockel nicht gibt (undefined ist nicht null).
    expect(dock).not.toBeNull();
    expect(dock?.querySelector('.statement-group-bar')).not.toBeNull();
    expect(dock?.querySelector('.review-foot')).not.toBeNull();
  });
});

describe('statement review: arriving assistant suggestions', () => {
  const categories = [{ id: 5, parentId: null, name: 'Lebensmittel', kind: 'expense', sortOrder: 1, children: [] }] as unknown as CategoryNode[];
  const keys = Array.from({ length: 12 }, (_, i) => `k${i}`);
  const bare = plan(keys.map((key) => row(key)));
  const suggested = plan(keys.map((key) => row(key, {
    suggestion: { text: 'Bäckerei', textSource: null, categoryId: 5, categorySource: { kind: 'assistant' } },
  })));
  const props = { decisions: {}, categories, groups: [], kept: new Set<string>(), onKeep: vi.fn(), onGroups: vi.fn(), checkGroup: vi.fn(), onChange: vi.fn(), onBack: vi.fn(), onNext: vi.fn() };
  const chip = (index: number) => rowEl(index).querySelector<HTMLElement>('.chip')!;

  test('a new suggestion moves in, staggered and capped', () => {
    const view = render(<StatementReview plan={bare} {...props} />);
    view.rerender(<StatementReview plan={suggested} {...props} />);

    expect(chip(0).classList.contains('as-arrive')).toBe(true);
    expect(chip(0).style.animationDelay).toBe('0ms');
    expect(chip(1).style.animationDelay).toBe('40ms');
    expect(chip(11).style.animationDelay).toBe('280ms');

    // Ein weiteres Rendern bricht die laufende Bewegung nicht ab.
    view.rerender(<StatementReview plan={{ ...suggested }} {...props} />);
    expect(chip(11).classList.contains('as-arrive')).toBe(true);
  });

  test('nothing moves on the first render', () => {
    const view = render(<StatementReview plan={bare} {...props} />);
    view.rerender(<StatementReview plan={suggested} {...props} />);
    view.unmount();

    render(<StatementReview plan={suggested} {...props} />);
    expect(document.querySelector('.as-arrive')).toBeNull();
  });

  test('a new text suggestion without a category moves in at the source', () => {
    const withText = (value: string) => plan([row('k0', {
      suggestion: { text: value, textSource: { kind: 'assistant' }, categoryId: null, categorySource: null },
    })]);
    const source = () => rowEl(0).querySelector<HTMLElement>('.statement-source')!;
    const view = render(<StatementReview plan={plan([row('k0')])} {...props} />);
    view.rerender(<StatementReview plan={withText('Brot')} {...props} />);
    expect(source().classList.contains('as-arrive')).toBe(true);
    expect(source().style.animationDelay).toBe('0ms');
    expect(chip(0).classList.contains('as-arrive')).toBe(false);

    // Ein geänderter Text bewegt sich erneut: neues Element.
    const before = source();
    view.rerender(<StatementReview plan={withText('Brötchen')} {...props} />);
    expect(source()).not.toBe(before);
    expect(source().classList.contains('as-arrive')).toBe(true);
  });

  test('a learned category keeps its source next to the assistant text', () => {
    const value = plan([row('k0', {
      suggestion: {
        text: 'Brot', textSource: { kind: 'assistant' }, categoryId: 5, categorySource: { kind: 'learned', count: 2 },
      },
    })]);
    render(<StatementReview plan={value} {...props} />);
    const [learned, assistant] = [...rowEl(0).querySelectorAll('.statement-source')];
    expect(learned!.textContent).toBe(t('statements.source.learned', { n: 2 }));
    expect(learned!.querySelector('svg')).toBeNull();
    expect(assistant!.textContent).toBe(t('statements.source.text', { source: t('statements.source.assistant') }));
    expect(assistant!.classList.contains('assistant')).toBe(true);
    expect(assistant!.querySelector('svg')).not.toBeNull();
  });
});

/** Hält den Schalter wie die Eltern-Komponente: die Wahl wird an die Zeile zurückgegeben. */
function LinkHarness({ value, links, onLink }: { value: StatementPlan; links: PlannedRowLink[]; onLink: (row: string, linked: boolean) => void }) {
  const [decisions, setDecisions] = useState<Decisions>({});
  const [switched, setSwitched] = useState<Record<string, boolean>>({});
  const current = links.map((link) => ({ ...link, linked: switched[link.row] ?? link.linked }));
  return (
    <StatementReview
      plan={value}
      decisions={decisions}
      categories={[]}
      groups={[]}
      onGroups={vi.fn()}
      checkGroup={vi.fn()}
      kept={new Set()}
      onKeep={vi.fn()}
      onChange={setDecisions}
      links={current}
      onLink={(row, linked) => {
        onLink(row, linked);
        setSwitched((prev) => ({ ...prev, [row]: linked }));
      }}
      onBack={vi.fn()}
      onNext={vi.fn()}
    />
  );
}

describe('statement review: linked trades', () => {
  const LINK: PlannedRowLink = { row: 'a', tradeId: 11, kind: 'buy', securityName: 'Beispiel ETF', linked: true };

  test('a row that belongs to an older trade shows the hint with a switch', () => {
    render(<LinkHarness value={plan([row('a'), row('b', { text: 'Kiosk' })])} links={[LINK]} onLink={vi.fn()} />);

    expect(within(rowEl(0)).getByText('gehört zu Kauf Beispiel ETF')).toBeTruthy();
    expect((within(rowEl(0)).getByRole('switch', { name: t('statements.row.linkSwitch') }) as HTMLInputElement).checked).toBe(true);
    // Ohne Vorgang kein Hinweis.
    expect(within(rowEl(1)).queryByRole('switch')).toBeNull();
  });

  test('the switch hands the choice to the row and shows it', async () => {
    const user = userEvent.setup();
    const onLink = vi.fn();
    render(<LinkHarness value={plan([row('a')])} links={[LINK]} onLink={onLink} />);

    const toggle = within(rowEl(0)).getByRole('switch', { name: t('statements.row.linkSwitch') }) as HTMLInputElement;
    await user.click(toggle);
    expect(onLink).toHaveBeenCalledWith('a', false);
    expect(toggle.checked).toBe(false);
    expect(within(rowEl(0)).getByText('gehört zu Kauf Beispiel ETF')).toBeTruthy();
  });

  test('the hint names sales and dividends by their kind', () => {
    const links: PlannedRowLink[] = [
      { ...LINK, row: 'a', kind: 'sell', securityName: 'Welt ETF' },
      { ...LINK, row: 'b', kind: 'dividend', securityName: 'Welt ETF' },
    ];
    render(<LinkHarness value={plan([row('a'), row('b', { text: 'Kiosk' })])} links={links} onLink={vi.fn()} />);

    expect(within(rowEl(0)).getByText('gehört zu Verkauf Welt ETF')).toBeTruthy();
    expect(within(rowEl(1)).getByText('gehört zu Dividende Welt ETF')).toBeTruthy();
  });
});
