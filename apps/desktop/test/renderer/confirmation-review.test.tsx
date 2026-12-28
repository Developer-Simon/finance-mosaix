import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { ConfirmationCheck, ConfirmationItem, ConfirmationPlan } from '@mosaix/core/statements';
import { ConfirmationReview } from '../../src/renderer/src/statements/ConfirmationReview';
import { initialDrafts, type ConfirmationDrafts } from '../../src/renderer/src/statements/confirmationModel';
import { t } from '../../src/renderer/src/i18n';
import { formatEuro } from '../../src/renderer/src/reports/format';

const item = (key: string, over: Partial<ConfirmationItem> = {}): ConfirmationItem => ({
  key,
  bank: 'Raisin Bank',
  principalCents: 2500000,
  rateMilli: 3100,
  months: 60,
  start: '2026-12-04',
  maturity: '2031-12-04',
  printedMaturity: null,
  known: null,
  name: 'Raisin 2031',
  mode: 'end',
  preset: { as: 'new' },
  ...over,
});

// Erst beim Aufruf: die Sprache steht beim Laden der Datei noch nicht fest.
const asName = () => new RegExp(`^${t('statements.confirmation.as')}:`);

const PLAN: ConfirmationPlan = {
  items: [item('new-one')],
  targets: [
    { depositId: 3, name: 'Tagesgeld Alt', terms: { principalCents: 2000000, rateMilli: 2750, start: '2026-12-04', months: 60, mode: 'compound' }, canSplit: false },
    { depositId: 4, name: 'Großes Festgeld', terms: { principalCents: 5000000, rateMilli: 3000, start: '2026-01-01', months: 24, mode: 'end' }, canSplit: true },
  ],
};

function renderReview(plan: ConfirmationPlan, drafts: ConfirmationDrafts, check: ConfirmationCheck | null = null) {
  const onChange = vi.fn();
  render(<ConfirmationReview plan={plan} drafts={drafts} check={check} onChange={onChange} />);
  return onChange;
}

describe('ConfirmationReview: Karte', () => {
  test('Auswahl hat die Gruppen „Vorhandenes ergänzen“ und „Teil von“, Teil nur mit canSplit', async () => {
    const user = userEvent.setup();
    renderReview(PLAN, initialDrafts(PLAN));
    await user.click(screen.getByRole('button', { name: asName() }));
    const list = screen.getByRole('listbox');
    expect([...list.querySelectorAll('.select-group')].map((g) => g.textContent))
      .toEqual([t('statements.confirmation.fill'), t('statements.confirmation.part')]);
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      t('statements.confirmation.new'), t('statements.confirmation.skip'), 'Tagesgeld Alt', 'Großes Festgeld', 'Großes Festgeld',
    ]);
  });

  test('bekannte Bestätigung zeigt „schon importiert als …“ ohne Auswahl', () => {
    const plan: ConfirmationPlan = { items: [item('known', { known: 'Altes Festgeld', preset: { as: 'skip' } })], targets: [] };
    renderReview(plan, initialDrafts(plan));
    expect(screen.getByText(t('statements.confirmation.known', { name: 'Altes Festgeld' }))).toBeTruthy();
    expect(screen.queryByRole('button', { name: asName() })).toBeNull();
  });

  test('Namensfeld fehlt bei ergänzen und überspringen', async () => {
    const user = userEvent.setup();
    const onChange = renderReview(PLAN, initialDrafts(PLAN));
    expect(screen.getByLabelText(t('statements.confirmation.name'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: asName() }));
    await user.click(screen.getByRole('option', { name: 'Tagesgeld Alt' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ 'new-one': expect.objectContaining({ as: 'fill', depositId: 3, mode: 'compound' }) }));
  });

  test('ergänzen ohne Namensfeld, printedMaturity als Hinweis', () => {
    const plan: ConfirmationPlan = { items: [item('x', { printedMaturity: '2031-12-05', preset: { as: 'fill', depositId: 3 } })], targets: PLAN.targets };
    renderReview(plan, initialDrafts(plan));
    expect(screen.queryByLabelText(t('statements.confirmation.name'))).toBeNull();
    expect(screen.getByText(t('statements.confirmation.printed', { date: '05.12.2031', computed: '04.12.2031' }))).toBeTruthy();
  });
});

describe('ConfirmationReview: Abweichung', () => {
  test('bei differs stehen alter und neuer Wert nebeneinander, Häkchen gibt frei', async () => {
    const user = userEvent.setup();
    const plan: ConfirmationPlan = { items: [item('x', { preset: { as: 'fill', depositId: 3 } })], targets: PLAN.targets };
    const drafts = initialDrafts(plan);
    const check: ConfirmationCheck = { problems: [{ key: 'x', reason: 'differs' }], splits: [] };
    const onChange = renderReview(plan, drafts, check);
    const table = screen.getByRole('table');
    expect(within(table).getByText(formatEuro(2000000))).toBeTruthy();
    expect(within(table).getByText(formatEuro(2500000))).toBeTruthy();
    expect(within(table).getByText('2,75 %')).toBeTruthy();
    expect(within(table).getByText('3,10 %')).toBeTruthy();
    await user.click(screen.getByLabelText(t('statements.confirmation.overwrite')));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ x: expect.objectContaining({ overwrite: true }) }));
  });
});

describe('ConfirmationReview: Aufteilen', () => {
  test('je Ziel die Summe und der Rest, abweichende Monate mit altem und neuem Betrag', () => {
    const check: ConfirmationCheck = {
      problems: [],
      splits: [{
        depositId: 4,
        name: 'Raisin',
        standCents: 3000000,
        partsCents: 2500000,
        restCents: 500000,
        deviations: [{ month: '2027-03', oldCents: 3000000, newCents: 2500000 }],
        bookings: 2,
      }],
    };
    renderReview(PLAN, initialDrafts(PLAN), check);
    expect(screen.getByText('Raisin: 25.000,00 € verteilt, Rest 5.000,00 €')).toBeTruthy();
    expect(screen.getByText('Verknüpfte Buchungen werden anteilig verteilt: 2')).toBeTruthy();
    expect(screen.getByText(t('deposits.split.deviations'))).toBeTruthy();
    expect(screen.getByText(/30\.000,00 € → 25\.000,00 €/)).toBeTruthy();
  });
});
