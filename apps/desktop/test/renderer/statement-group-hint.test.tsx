import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { CategoryNode, CombineBlock } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { BookingCandidate, GroupSuggestion, StatementPlan, StatementRow } from '@mosaix/core/statements';
import { StatementReview } from '../../src/renderer/src/statements/StatementReview';
import type { DraftGroup } from '../../src/renderer/src/statements/groupsModel';
import type { Decisions } from '../../src/renderer/src/statements/rowsModel';
import { t } from '../../src/renderer/src/i18n';

type Answer = { block: CombineBlock | null; candidates: BookingCandidate[] };

const CATEGORIES = [
  { id: 5, parentId: null, name: 'Lebensmittel', kind: 'expense', sortOrder: 1, children: [] },
  { id: 7, parentId: null, name: 'Freizeit', kind: 'expense', sortOrder: 2, children: [] },
] as unknown as CategoryNode[];

function row(key: string, overrides: Partial<StatementRow> = {}): StatementRow {
  return {
    key,
    bookingDate: '2026-04-02',
    valueDate: '2026-04-02',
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

const SUGGESTION: GroupSuggestion = {
  id: 'a\nb',
  keys: ['a', 'b'],
  month: '2026-04',
  sourceMonth: '2026-03',
  text: 'Sammelbuchung',
  sumCents: -2000,
  categories: { a: 5, b: 7 },
};

function plan(rows: StatementRow[], groups: GroupSuggestion[] = [SUGGESTION]): StatementPlan {
  return {
    omitted: [],
    transferCategoryId: null,
    groups,
    statements: [{
      iban: 'DE00',
      name: 'Girokonto',
      fileName: 'a.pdf',
      from: '2026-04-01',
      to: '2026-04-30',
      account: 3,
      rows,
      duplicates: 0,
      gaps: [],
      stands: [],
    }],
  };
}

const TWO_ROWS = () => [row('a'), row('b', { text: 'Kiosk', cents: -750 })];

function answer(block: CombineBlock | null = null, candidates: BookingCandidate[] = []): Promise<Answer> {
  return Promise.resolve({ block, candidates });
}

/** Hält Entscheidungen, Gruppen und Ausgeblendetes wie die Eltern-Komponente. */
function Harness({ value, checkGroup, initial = {}, onChange }: {
  value: StatementPlan;
  checkGroup(keys: string[]): Promise<Answer>;
  initial?: Decisions;
  onChange?(next: Decisions): void;
}) {
  const [decisions, setDecisions] = useState<Decisions>(initial);
  const [groups, setGroups] = useState<DraftGroup[]>([]);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  return (
    <StatementReview
      plan={value}
      decisions={decisions}
      categories={CATEGORIES}
      groups={groups}
      onChange={(next) => {
        onChange?.(next);
        setDecisions(next);
      }}
      onGroups={setGroups}
      checkGroup={checkGroup}
      kept={kept}
      onKeep={(id) => setKept(new Set([...kept, id]))}
      onBack={vi.fn()}
      onNext={vi.fn()}
    />
  );
}

function hint(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.statement-group-hint');
}

function hintButton(name: string): HTMLButtonElement {
  return within(hint()!).getByRole('button', { name }) as HTMLButtonElement;
}

function rowEl(index: number): HTMLElement {
  return document.querySelectorAll<HTMLElement>('.statement-row')[index] as HTMLElement;
}

function rowCheck(text: string): HTMLInputElement {
  return screen.getByRole('checkbox', { name: t('statements.group.select', { text }) }) as HTMLInputElement;
}

function groupEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.statement-group');
}

function nextButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: t('import.next') }) as HTMLButtonElement;
}

describe('statement group hint in the review', () => {
  test('accepting creates the group with text and categories', async () => {
    const user = userEvent.setup();
    const checkGroup = vi.fn((_keys: string[]) => answer());
    const onChange = vi.fn();
    render(<Harness value={plan(TWO_ROWS())} checkGroup={checkGroup} onChange={onChange} />);

    expect(hint()!.textContent).toContain('Sammelbuchung');
    await user.click(hintButton(t('statements.group.combine')));

    await waitFor(() => expect(groupEl()).not.toBeNull());
    expect(checkGroup).toHaveBeenCalledWith(['a', 'b']);
    expect(hint()).toBeNull();
    expect((screen.getByLabelText(t('statements.group.text')) as HTMLInputElement).value).toBe('Sammelbuchung');
    expect(within(rowEl(0)).getByText('Lebensmittel')).toBeTruthy();
    expect(within(rowEl(1)).getByText('Freizeit')).toBeTruthy();
    expect(onChange).toHaveBeenLastCalledWith({ a: { categoryId: 5 }, b: { categoryId: 7 } });
  });

  test('a category set by hand stays', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness
      value={plan(TWO_ROWS())}
      checkGroup={() => answer()}
      initial={{ a: { categoryId: 7 } }}
      onChange={onChange}
    />);

    await user.click(hintButton(t('statements.group.combine')));
    await waitFor(() => expect(groupEl()).not.toBeNull());

    expect(within(rowEl(0)).getByText('Freizeit')).toBeTruthy();
    expect(within(rowEl(1)).getByText('Freizeit')).toBeTruthy();
    expect(onChange).toHaveBeenLastCalledWith({ a: { categoryId: 7 }, b: { categoryId: 7 } });
  });

  test('keeping separate hides the hint and next stays possible', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan(TWO_ROWS())} checkGroup={() => answer()} />);

    await user.click(hintButton(t('statements.group.keep')));

    expect(hint()).toBeNull();
    expect(groupEl()).toBeNull();
    expect(nextButton().disabled).toBe(false);
    expect(document.activeElement).toBe(rowCheck('Bäckerei'));
  });

  test('the hint leaves when a row is skipped', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan(TWO_ROWS())} checkGroup={() => answer()} />);
    expect(hint()).not.toBeNull();

    await user.click(within(rowEl(1)).getAllByRole('button')[0] as HTMLElement);
    await user.click(screen.getByRole('option', { name: t('statements.row.skip') }));

    expect(hint()).toBeNull();
  });

  test('a blocked suggestion names the reason in the hint', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan(TWO_ROWS())} checkGroup={() => answer('account')} />);

    await user.click(hintButton(t('statements.group.combine')));

    expect(await within(hint()!).findByRole('alert')).toBeTruthy();
    expect(within(hint()!).getByRole('alert').textContent).toBe(t('combine.block.account'));
    expect(groupEl()).toBeNull();
    expect(hint()).not.toBeNull();
  });

  test('separating brings the hint back', async () => {
    const user = userEvent.setup();
    render(<Harness value={plan(TWO_ROWS())} checkGroup={() => answer()} />);

    await user.click(hintButton(t('statements.group.combine')));
    await waitFor(() => expect(groupEl()).not.toBeNull());
    expect(hint()).toBeNull();

    await user.click(within(groupEl()!).getByRole('button', { name: t('statements.group.separate') }));

    await waitFor(() => expect(groupEl()).toBeNull());
    expect(hint()).not.toBeNull();
  });

  test('the hint names the month of the template', () => {
    const earlier: GroupSuggestion = { ...SUGGESTION, id: 'a\nb', month: '2026-03', sourceMonth: '2026-02' };
    render(<Harness value={plan(TWO_ROWS(), [earlier])} checkGroup={() => answer()} />);

    expect(hint()!.textContent).toContain(t('statements.group.hint', { month: 'Februar 2026' }));
    expect(hint()!.textContent).toContain(t('statements.group.hintDetail', { text: 'Sammelbuchung', amount: formatCents(-2000) }));
    expect(hint()!.textContent).not.toContain('März');
  });

  test('a category missing in the book is not set', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const missing = plan(TWO_ROWS(), [{ ...SUGGESTION, categories: { a: 99, b: null } }]);
    render(<Harness value={missing} checkGroup={() => answer()} onChange={onChange} />);

    await user.click(hintButton(t('statements.group.combine')));
    await waitFor(() => expect(groupEl()).not.toBeNull());

    expect(onChange).not.toHaveBeenCalled();
    expect(within(rowEl(0)).queryByText('Lebensmittel')).toBeNull();
  });
});
