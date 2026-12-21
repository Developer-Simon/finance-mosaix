import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { StatementPlan, StatementRow } from '@mosaix/core/statements';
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
    suggestion: { text: 'Bäckerei', textSource: null, categoryId: null, categorySource: null },
    ownTransfer: false,
    candidates: [],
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
function Harness({ value, onNext = vi.fn() }: { value: StatementPlan; onNext?: () => void }) {
  const [decisions, setDecisions] = useState<Decisions>({});
  return (
    <StatementReview
      plan={value}
      decisions={decisions}
      categories={[]}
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
});
