import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { DocumentPlan, PlannedEntry, PlannedHoldings } from '@mosaix/core/documents';
import { DocumentEntries } from '../../src/renderer/src/statements/DocumentEntries';
import { DocumentHoldings, formatPrice } from '../../src/renderer/src/statements/DocumentHoldings';
import { formatQuantity } from '../../src/renderer/src/portfolio/format';
import { t } from '../../src/renderer/src/i18n';

// Stückzahlen kommen in 1/100.000.000 Stück an und erscheinen mit Komma, nie als rohe Ganzzahl.
const SHARES = 12_345_600_000; // 123,456 Stück

const entry: PlannedEntry = {
  key: 'e', form: 'trade', label: 'order', securityKey: 'isin:a', toSecurityKey: null, depotId: 1, otherDepot: null,
  date: '2026-03-01', valueDate: '2026-03-03', quantity: SHARES, amountCents: 10000, feeCents: 0,
  choice: null, options: [], reason: 'estimated', estimate: { from: SHARES, to: 0 }, missing: SHARES, booking: null,
};

const holdings: PlannedHoldings = {
  key: 'h', broker: 'scalable', depotId: 1, date: '2026-03-31', omitted: [], prices: [], equalPrices: 0,
  quantities: [{ key: 'q', securityKey: 'isin:a', statement: SHARES, app: 50_000_000, loose: 0, options: ['add', 'leave'], addAs: 'open', noPrice: false, choice: null }],
};

const plan: DocumentPlan = {
  securities: [{ key: 'isin:a', ref: { name: 'Alpha ETF', isin: null, symbol: null }, target: { create: { name: 'Alpha ETF' } }, known: false }],
  depots: [{ id: 1, name: 'Depot Eins' }], entries: [entry], known: 0, holdings: [holdings], interest: [], rowLinks: [], open: ['e'],
  tradePrices: 0, counts: { trades: 1, prices: 0, rates: 0 },
};

describe('Belege: Stückzahlen', () => {
  test('Vorgänge zeigen Stück, fehlende und geschätzte Stück formatiert', () => {
    const { container } = render(<DocumentEntries plan={plan} decisions={{}} onChange={vi.fn()} />);
    const text = container.textContent ?? '';
    expect(text).not.toContain(String(SHARES));
    expect(text).toContain(formatQuantity(SHARES));
    expect(text).toContain(t('statements.entries.missing', { n: formatQuantity(SHARES) }));
    expect(text).toContain(t('statements.entries.estimated', { n: formatQuantity(SHARES) }));
  });

  test('die Meldung nennt die ersetzte Menge, nicht die ganze Schätzung', () => {
    const one = { ...plan, entries: [{ ...entry, missing: 0, estimate: { from: 10 * 100_000_000, to: 6 * 100_000_000 } }] };
    const { container } = render(<DocumentEntries plan={one} decisions={{}} onChange={vi.fn()} />);
    expect(container.textContent).toContain(t('statements.entries.estimated', { n: formatQuantity(4 * 100_000_000) }));
  });

  test.each([
    ['ohne Ausgleich', null],
    ['wenn die Schätzung wächst', { from: 5 * 100_000_000, to: 8 * 100_000_000 }],
  ])('%s steht keine „ersetzt“-Meldung', (_name, estimate) => {
    const one = { ...plan, entries: [{ ...entry, missing: 0, estimate }] };
    const { container } = render(<DocumentEntries plan={one} decisions={{}} onChange={vi.fn()} />);
    const prefix = t('statements.entries.estimated', { n: '#' }).split('#')[0]!;
    expect(container.textContent).not.toContain(prefix);
  });

  test('der Vergleich im Depotauszug zeigt beide Stände formatiert', () => {
    const { container } = render(<DocumentHoldings plan={plan} decisions={{}} onChange={vi.fn()} />);
    expect(container.textContent).toContain(t('statements.holdings.compare', { statement: formatQuantity(SHARES), app: formatQuantity(50_000_000) }));
  });
});

describe('Belege: Übertrag und offene Zeilen', () => {
  const move = (over: Partial<PlannedEntry>): DocumentPlan => ({
    ...plan, depots: [{ id: 1, name: 'Depot Eins' }, { id: 2, name: 'Depot Zwei' }],
    entries: [{ ...entry, form: 'transfer', label: 'in', choice: { as: 'new' }, reason: null, estimate: null, missing: 0, otherDepot: 2, ...over }],
  });
  const depotButton = () => screen.queryByRole('button', { name: new RegExp(`^${t('statements.entries.depotFrom')}:`) });

  test('das eigene Depot steht nicht zur Wahl', async () => {
    const user = userEvent.setup();
    render(<DocumentEntries plan={move({})} decisions={{}} onChange={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Alpha ETF/ }));
    await user.click(depotButton()!);
    expect(screen.queryByRole('option', { name: 'Depot Eins' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Depot Zwei' })).toBeTruthy();
  });

  test('ein durch die Belege festes Quelldepot ist Text, kein Auswahlfeld', () => {
    render(<DocumentEntries plan={{ ...move({ depotFixed: true, missing: 1 }), open: ['e'] }} decisions={{}} onChange={vi.fn()} />);
    expect(depotButton()).toBeNull();
    expect(screen.getByText(`${t('statements.entries.depotFrom')}: Depot Zwei`)).toBeTruthy();
  });

  test('eine offene Zeile nennt, was fehlt', () => {
    render(<DocumentEntries plan={move({ choice: { as: 'fill', tradeId: 1 }, otherDepot: null })} decisions={{}} onChange={vi.fn()} />);
    expect(screen.getByText(t('statements.entries.openDepot'))).toBeTruthy();
  });

  test('beim Abgang heißt das Feld Zieldepot', () => {
    render(<DocumentEntries plan={{ ...move({ label: 'out', otherDepot: null }), open: ['e'] }} decisions={{}} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: new RegExp(`^${t('statements.entries.depot')}:`) })).toBeTruthy();
  });
});

describe('Belege: Auswahlen', () => {
  test('ohne Wahl steht „Auswählen …“, jede Möglichkeit hat ein Icon', async () => {
    const user = userEvent.setup();
    const open: DocumentPlan = { ...plan, entries: [{ ...entry, reason: null, estimate: null, missing: 0 }] };
    render(<DocumentEntries plan={open} decisions={{}} onChange={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: `${t('statements.entries.colChoice')}: Auswählen …` });
    await user.click(trigger);
    const [placeholder, ...options] = screen.getAllByRole('option');
    expect(placeholder?.textContent).toContain('Auswählen …');
    expect(options.length).toBeGreaterThan(1);
    for (const option of options) expect(option.querySelector('.select-icon')).not.toBeNull();
  });

  test('die Knöpfe zur Abweichung im Depotauszug haben Icons', () => {
    const { container } = render(<DocumentHoldings plan={plan} decisions={{}} onChange={vi.fn()} />);
    const buttons = container.querySelectorAll('.document-choices .btn');
    expect(buttons.length).toBe(2);
    for (const button of buttons) expect(button.querySelector('svg')).not.toBeNull();
  });
});

describe('Belege: Kurse im Depotauszug', () => {
  const price = (key: string, state: 'new' | 'conflict') => ({
    key, securityKey: 'isin:a', month: '2026-03', micro: 12_340_000, appMicro: state === 'new' ? null : 11_000_000,
    state, choice: state === 'new' ? 'take' as const : null,
  });

  test('neue Kurse und Konflikte stehen je genau einmal da', () => {
    const one = { ...plan, holdings: [{ ...holdings, quantities: [], prices: [price('neu', 'new'), price('anders', 'conflict')] }] };
    const { container } = render(<DocumentHoldings plan={one} decisions={{}} onChange={vi.fn()} />);
    const fresh = container.querySelectorAll('[data-price="neu"]');
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.textContent).toContain('Alpha ETF');
    expect(fresh[0]!.textContent).toContain(`${formatPrice(12_340_000)} €`);
    expect(container.querySelectorAll('[data-price="anders"]')).toHaveLength(1);
  });
});
