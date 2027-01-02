import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { DocumentDecisions, DocumentPlan, PlannedEntry, PlannedHoldings, PlannedInterest, PlannedSecurity } from '@mosaix/core/documents';
import { DocumentEntries } from '../../src/renderer/src/statements/DocumentEntries';
import { DocumentReview } from '../../src/renderer/src/statements/DocumentReview';
import { t } from '../../src/renderer/src/i18n';
import { formatEuro } from '../../src/renderer/src/reports/format';
import { formatRate } from '../../src/renderer/src/deposits/format';
import { formatQuantity } from '../../src/renderer/src/portfolio/format';

const security = (key: string, name: string): PlannedSecurity => ({
  key, ref: { name, isin: null, symbol: null }, target: { create: { name } }, known: false,
});

const entry = (key: string, over: Partial<PlannedEntry> = {}): PlannedEntry => ({
  key, form: 'trade', label: 'order', securityKey: 'isin:a', toSecurityKey: null, depotId: 1, otherDepot: null,
  date: '2026-03-01', valueDate: '2026-03-03', quantity: 5, amountCents: 10000, feeCents: 0,
  choice: { as: 'new' }, options: [], reason: null, estimate: null, missing: 0, booking: null, ...over,
});

const PLAN: DocumentPlan = {
  securities: [security('isin:a', 'Alpha ETF'), security('isin:b', 'Beta ETF')],
  depots: [{ id: 1, name: 'Depot Eins' }, { id: 2, name: 'Zweitdepot' }],
  entries: [entry('open-buy', { securityKey: 'isin:a', choice: null, options: [] })],
  known: 2, holdings: [], interest: [], rowLinks: [], open: ['open-buy'], tradePrices: 0, counts: { trades: 1, prices: 0, rates: 0 },
};

const label = (key: 'colChoice' | 'depot' | 'booking') => new RegExp(`^${t(`statements.entries.${key}`)}:`);

function renderEntries(plan: DocumentPlan, decisions: DocumentDecisions = {}) {
  const onChange = vi.fn();
  render(<DocumentEntries plan={plan} decisions={decisions} onChange={onChange} />);
  return onChange;
}

describe('DocumentEntries: Gruppen', () => {
  test('Gruppen ohne offene Entscheidung sind eingeklappt, offene sind auf', () => {
    const plan: DocumentPlan = {
      ...PLAN,
      entries: [entry('open-buy', { securityKey: 'isin:a', choice: null }), entry('done-buy', { securityKey: 'isin:b' })],
      open: ['open-buy'],
    };
    renderEntries(plan);
    const alpha = screen.getByRole('button', { name: /Alpha ETF/ });
    const beta = screen.getByRole('button', { name: /Beta ETF/ });
    expect(alpha.getAttribute('aria-expanded')).toBe('true');
    expect(beta.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-entry="done-buy"]')).toBeNull();
  });

  test('Tastatur: die Gruppe öffnet sich mit Enter', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = { ...PLAN, entries: [entry('done-buy', { securityKey: 'isin:b' })], open: [] };
    renderEntries(plan);
    const beta = screen.getByRole('button', { name: /Beta ETF/ });
    beta.focus();
    await user.keyboard('{Enter}');
    expect(beta.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-entry="done-buy"]')).not.toBeNull();
  });
});

describe('DocumentEntries: Nur offene', () => {
  test('ab 21 Vorgängen an, darunter aus', () => {
    const many = (n: number): PlannedEntry[] => Array.from({ length: n }, (_, i) => entry(`e${i}`, { date: `2026-03-${String(i + 1).padStart(2, '0')}` }));
    const filter = (plan: DocumentPlan) => screen.getByRole('checkbox', { name: t('statements.entries.onlyOpen') }) as HTMLInputElement;
    const { unmount } = render(<DocumentEntries plan={{ ...PLAN, entries: many(20) }} decisions={{}} onChange={vi.fn()} />);
    expect(filter(PLAN).checked).toBe(false);
    unmount();
    render(<DocumentEntries plan={{ ...PLAN, entries: many(21) }} decisions={{}} onChange={vi.fn()} />);
    expect(filter(PLAN).checked).toBe(true);
  });

  test('„Nur offene“ blendet erledigte Zeilen aus', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = { ...PLAN, entries: [entry('open-buy', { choice: null }), entry('done-buy')], open: ['open-buy'] };
    renderEntries(plan);
    expect(document.querySelector('[data-entry="done-buy"]')).not.toBeNull();
    await user.click(screen.getByRole('checkbox', { name: t('statements.entries.onlyOpen') }));
    expect(document.querySelector('[data-entry="done-buy"]')).toBeNull();
    expect(document.querySelector('[data-entry="open-buy"]')).not.toBeNull();
  });
});

describe('DocumentEntries: Zeilen und Wahl', () => {
  test('Wahl per Tastatur: Menü öffnen, eine Stelle weiter, Enter', async () => {
    const user = userEvent.setup();
    const onChange = renderEntries(PLAN);
    await user.click(screen.getByRole('button', { name: label('colChoice') }));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith({ entries: { 'open-buy': { choice: { as: 'new' } } } });
  });

  test('Storno: „Entfernen“ mit dem Vorgang und „Behalten“', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = {
      ...PLAN,
      entries: [entry('storno', { form: 'storno', label: 'storno', choice: null, options: [{ tradeId: 7, date: '2026-02-02', quantity: 5, amountCents: 9000 }] })],
      open: ['storno'],
    };
    const onChange = renderEntries(plan);
    await user.click(screen.getByRole('button', { name: label('colChoice') }));
    const list = screen.getByRole('listbox');
    expect(within(list).getByRole('option', { name: new RegExp(t('statements.entries.remove')) })).toBeTruthy();
    expect(within(list).getByRole('option', { name: t('statements.entries.keep') })).toBeTruthy();
    await user.click(within(list).getByRole('option', { name: new RegExp(t('statements.entries.remove')) }));
    expect(onChange).toHaveBeenCalledWith({ entries: { storno: { choice: { as: 'remove', tradeId: 7 } } } });
  });

  test('Umtausch zeigt beide Namen', () => {
    const plan: DocumentPlan = {
      ...PLAN,
      entries: [entry('x', { form: 'exchange', label: 'exchange', securityKey: 'isin:a', toSecurityKey: 'isin:b', choice: null })],
      open: ['x'],
    };
    renderEntries(plan);
    expect(screen.getByText('Alpha ETF → Beta ETF')).toBeTruthy();
  });

  test('fehlende Stücke stehen in der Zeile', () => {
    const plan: DocumentPlan = { ...PLAN, entries: [entry('sale', { label: 'order', missing: 2, choice: null })], open: ['sale'] };
    renderEntries(plan);
    expect(screen.getByText(t('statements.entries.missing', { n: formatQuantity(2) }))).toBeTruthy();
  });

  test('Eingang aus fremdem Depot: Invest wird beim Verlassen des Feldes gespeichert', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = {
      ...PLAN,
      entries: [entry('in', { form: 'transfer', label: 'in', otherDepot: 'foreign', choice: { as: 'new' } })],
      open: [],
    };
    const onChange = renderEntries(plan);
    await user.click(screen.getByRole('button', { name: /Alpha ETF/ }));
    const invest = screen.getByRole('textbox', { name: t('statements.entries.invest') });
    await user.type(invest, '250');
    await user.tab();
    expect(onChange).toHaveBeenCalledWith({ entries: { in: { investCents: 25000 } } });
  });

  test('Zieldepot eines Übertrags gilt für alle Positionen des Belegs', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = {
      ...PLAN,
      entries: [
        entry('transfer|out|R1|isin|5|2026-03-01', { form: 'transfer', label: 'out', choice: { as: 'new' }, otherDepot: null }),
        entry('transfer|out|R1|isin|7|2026-03-01', { form: 'transfer', label: 'out', choice: { as: 'new' }, otherDepot: null }),
      ],
      open: [],
    };
    const onChange = renderEntries(plan);
    await user.click(screen.getAllByRole('button', { name: label('depot') })[0]!);
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Zweitdepot' }));
    expect(onChange).toHaveBeenCalledWith({
      entries: {
        'transfer|out|R1|isin|5|2026-03-01': { otherDepot: 2 },
        'transfer|out|R1|isin|7|2026-03-01': { otherDepot: 2 },
      },
    });
  });

  test('Buchung wählen bei mehreren Treffern', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = {
      ...PLAN,
      entries: [entry('buy', {
        choice: { as: 'new' },
        booking: {
          candidates: [
            { pick: { id: 11 }, date: '2026-03-02', text: 'Kauf Alpha' },
            { pick: { id: 12 }, date: '2026-03-03', text: 'Kauf Alpha 2' },
          ],
          picked: null,
        },
      })],
      open: [],
    };
    const onChange = renderEntries(plan);
    await user.click(screen.getByRole('button', { name: /Alpha ETF/ }));
    expect(screen.getAllByText(t('statements.entries.bookingChoose')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: label('booking') }));
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Kauf Alpha 2/ }));
    expect(onChange).toHaveBeenCalledWith({ entries: { buy: { booking: { id: 12 } } } });
  });
});

describe('DocumentEntries: Kopf', () => {
  test('ein Knopf klappt alle Gruppen aus und wieder ein', async () => {
    const user = userEvent.setup();
    renderEntries({
      ...PLAN,
      entries: [entry('open-buy', { securityKey: 'isin:a', choice: null }), entry('done-buy', { securityKey: 'isin:b' })],
      open: ['open-buy'],
    });
    const heads = () => [/Alpha ETF/, /Beta ETF/].map((name) => screen.getByRole('button', { name }).getAttribute('aria-expanded'));

    await user.click(screen.getByRole('button', { name: t('statements.entries.expandAll') }));
    expect(heads()).toEqual(['true', 'true']);
    expect(document.querySelector('[data-entry="done-buy"]')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: t('statements.entries.collapseAll') }));
    expect(heads()).toEqual(['false', 'false']);
  });

  test('Kopf zählt Vorgänge, offene und schon importierte', () => {
    renderEntries({ ...PLAN, entries: [entry('a'), entry('b', { choice: null })], known: 3, open: ['b'] });
    expect(screen.getByText(t('statements.entries.head', { n: 2, open: 1, known: 3 }))).toBeTruthy();
    expect(formatEuro(10000)).toBeTruthy();
  });
});

describe('DocumentReview: Anfrage und Fokus', () => {
  test('während einer Anfrage bleibt die Liste stehen und ist als beschäftigt markiert', () => {
    const { container } = render(<DocumentReview plan={PLAN} decisions={{}} busy onChange={vi.fn()} />);
    expect(container.querySelector('.document-review')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector('[data-entry="open-buy"]')).not.toBeNull();
  });

  test('ein neuer Fokus-Zähler öffnet die Gruppe der ersten offenen Stelle und fokussiert sie', async () => {
    const user = userEvent.setup();
    const plan: DocumentPlan = { ...PLAN, entries: [entry('open-buy', { securityKey: 'isin:b', choice: null })], open: ['open-buy'] };
    const { rerender } = render(<DocumentReview plan={plan} decisions={{}} busy={false} onChange={vi.fn()} focusRequest={0} />);
    const beta = () => screen.getByRole('button', { name: /Beta ETF/ });
    await user.click(beta());
    expect(beta().getAttribute('aria-expanded')).toBe('false');

    rerender(<DocumentReview plan={plan} decisions={{}} busy={false} onChange={vi.fn()} focusRequest={1} />);
    expect(beta().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry')).toBe('open-buy');
  });
});

const holding = (over: Partial<PlannedHoldings> = {}): PlannedHoldings => ({
  key: 'holdings|scalable|2026-03-31', broker: 'scalable', depotId: 1, date: '2026-03-31', omitted: [],
  prices: [], equalPrices: 0, quantities: [], ...over,
});

const interest = (over: Partial<PlannedInterest> = {}): PlannedInterest => ({
  key: 'interest|DE55|2026-03-31', bankAccountId: 5, bankName: 'Girokonto', date: '2026-03-31', netCents: 1250, bookedOn: '2026-03-31',
  rates: [], state: 'missing', booking: null, mark: false, firstRate: false, ...over,
});

const withHoldings = (items: PlannedHoldings[], over: Partial<DocumentPlan> = {}): DocumentPlan => ({ ...PLAN, entries: [], open: [], holdings: items, ...over });

describe('DocumentHoldings: Kurse', () => {
  test('Kopf zählt neu, Konflikt und gleich', () => {
    const prices = [
      ...Array.from({ length: 4 }, (_, i) => ({ key: `n${i}`, securityKey: 'isin:a', month: '2026-03', micro: 1_000_000, appMicro: null, state: 'new' as const, choice: 'take' as const })),
      { key: 'c1', securityKey: 'isin:b', month: '2026-03', micro: 2_000_000, appMicro: 1_500_000, state: 'conflict' as const, choice: null },
    ];
    render(<DocumentReview plan={withHoldings([holding({ prices, equalPrices: 12 })])} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByText('4 neu · 1 Konflikt · 12 gleich')).toBeTruthy();
  });

  test('ein Auszug ohne offene Zeilen erscheint als schon importiert', () => {
    render(<DocumentReview plan={withHoldings([holding({ equalPrices: 3 })])} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByText(t('statements.holdings.known'))).toBeTruthy();
    expect(screen.getByText('31.03.2026')).toBeTruthy();
  });

  test('Konflikt zeigt beide Werte, zwei Knöpfe und nichts vorausgewählt', async () => {
    const user = userEvent.setup();
    const prices = [{ key: 'c1', securityKey: 'isin:a', month: '2026-03', micro: 123_400_000, appMicro: 120_000_000, state: 'conflict' as const, choice: null }];
    const onChange = vi.fn();
    render(<DocumentReview plan={withHoldings([holding({ prices })])} decisions={{}} busy={false} onChange={onChange} />);
    const take = screen.getByRole('button', { name: t('statements.holdings.take') });
    const keep = screen.getByRole('button', { name: t('statements.holdings.keep') });
    expect(take.getAttribute('aria-pressed')).toBe('false');
    expect(keep.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText(/123,40/)).toBeTruthy();
    expect(screen.getByText(/120,00/)).toBeTruthy();
    await user.click(take);
    expect(onChange).toHaveBeenCalledWith({ prices: { c1: 'take' } });
  });

  test('„Alle übernehmen“ und „Alle behalten“ gelten für alle Auszüge', async () => {
    const user = userEvent.setup();
    const conflict = (key: string) => ({ key, securityKey: 'isin:a', month: '2026-03', micro: 2_000_000, appMicro: 1_000_000, state: 'conflict' as const, choice: null });
    const onChange = vi.fn();
    render(<DocumentReview plan={withHoldings([holding({ prices: [conflict('c1')] }), holding({ key: 'h2', broker: 'trade_republic', prices: [conflict('c2')] })])} decisions={{}} busy={false} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: t('statements.holdings.takeAll') }));
    expect(onChange).toHaveBeenLastCalledWith({ prices: { c1: 'take', c2: 'take' } });
    await user.click(screen.getByRole('button', { name: t('statements.holdings.keepAll') }));
    expect(onChange).toHaveBeenLastCalledWith({ prices: { c1: 'keep', c2: 'keep' } });
  });
});

describe('DocumentHoldings: Stück', () => {
  test('Abweichung zeigt Auszug und App, Beschriftung je Art des Ergänzens', async () => {
    const user = userEvent.setup();
    const quantities: PlannedHoldings['quantities'] = [
      { key: 'q1', securityKey: 'isin:a', statement: 14_500_000_000, app: 14_000_000_000, loose: 0, options: ['add', 'leave'], addAs: 'buy', noPrice: false, choice: null },
      { key: 'q2', securityKey: 'isin:b', statement: 3, app: 5, loose: 0, options: ['add', 'leave'], addAs: 'sell', noPrice: false, choice: null },
      { key: 'q3', securityKey: 'isin:c', statement: 4, app: 0, loose: 0, options: ['add', 'leave'], addAs: 'open', noPrice: false, choice: null },
    ];
    const onChange = vi.fn();
    render(<DocumentReview plan={withHoldings([holding({ quantities })])} decisions={{}} busy={false} onChange={onChange} />);
    expect(screen.getByText('Auszug 145 · App 140')).toBeTruthy();
    expect(screen.getByRole('button', { name: t('statements.holdings.addAs.buy') })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('statements.holdings.addAs.sell') })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('statements.holdings.addAs.open') })).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: t('statements.holdings.leave') })[0]!);
    expect(onChange).toHaveBeenCalledWith({ quantities: { q1: 'leave' } });
  });

  test('„Diesem Depot zuordnen“ erscheint nur, wenn der Server es anbietet', () => {
    const base = { key: 'q1', securityKey: 'isin:a', statement: 145, app: 140, loose: 5, addAs: 'buy' as const, noPrice: false, choice: null };
    const { unmount } = render(<DocumentReview plan={withHoldings([holding({ quantities: [{ ...base, options: ['add', 'leave'] }] })])} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: t('statements.holdings.assign') })).toBeNull();
    unmount();
    render(<DocumentReview plan={withHoldings([holding({ quantities: [{ ...base, options: ['add', 'leave', 'assign'] }] })])} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: t('statements.holdings.assign') })).toBeTruthy();
  });

  test('„Alle ergänzen“ und „Alle lassen“ lassen Zeilen mit „Zuordnen“ stehen', async () => {
    const user = userEvent.setup();
    const q = (key: string, options: ('add' | 'leave' | 'assign')[]) => ({ key, securityKey: 'isin:a', statement: 145, app: 140, loose: 5, options, addAs: 'buy' as const, noPrice: false, choice: null });
    const onChange = vi.fn();
    render(<DocumentReview plan={withHoldings([holding({ quantities: [q('q1', ['add', 'leave']), q('q2', ['add', 'leave', 'assign'])] })])} decisions={{ quantities: { q2: 'assign' } }} busy={false} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: t('statements.holdings.addAll') }));
    expect(onChange).toHaveBeenLastCalledWith({ quantities: { q1: 'add', q2: 'assign' } });
    await user.click(screen.getByRole('button', { name: t('statements.holdings.leaveAll') }));
    expect(onChange).toHaveBeenLastCalledWith({ quantities: { q1: 'leave', q2: 'assign' } });
  });

  test('„Nicht gelesen“ nennt die Positionen aus omitted', () => {
    render(<DocumentReview plan={withHoldings([holding({ omitted: ['Barbestand'] })])} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByText('Nicht gelesen: Barbestand')).toBeTruthy();
  });
});

describe('DocumentInterest: Zinsen', () => {
  const stateText: [PlannedInterest['state'], string][] = [
    ['done', 'erledigt'],
    ['no_category', 'Buchung gefunden, Kategorie ist keine Einnahme'],
    ['with_statement', 'kommt mit dem Kontoauszug'],
    ['missing', 'Buchung nicht gefunden'],
  ];
  test.each(stateText)('Zustand %s zeigt seinen Text', (state, text) => {
    render(<DocumentReview plan={{ ...PLAN, entries: [], open: [], interest: [interest({ state })] }} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  test('Buchung passt, zählt aber nicht: Schalter „Als Zins zählen“, vorausgewählt', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<DocumentReview plan={{ ...PLAN, entries: [], open: [], interest: [interest({ state: 'mark', mark: true, booking: { id: 9, date: '2026-03-31', cents: 1250 } })] }} decisions={{}} busy={false} onChange={onChange} />);
    const mark = screen.getByRole('switch', { name: t('statements.interest.markSwitch') }) as HTMLInputElement;
    expect(mark.checked).toBe(true);
    await user.click(mark);
    expect(onChange).toHaveBeenCalledWith({ interest: { 'interest|DE55|2026-03-31': false } });
  });

  test('Zinssatz-Konflikt zeigt beide Sätze, „Übernehmen“ und „Behalten“ setzen die Wahl', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const rates = [{ key: 'r1', from: '2026-01-01', rateMilli: 2500, appMilli: 2000, state: 'conflict' as const, choice: null }];
    render(<DocumentReview plan={{ ...PLAN, entries: [], open: [], interest: [interest({ state: 'missing', rates })] }} decisions={{}} busy={false} onChange={onChange} />);

    expect(screen.getByText(`Auszug ${formatRate(2500)} · App ${formatRate(2000)}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: t('statements.holdings.take') }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: t('statements.holdings.keep') }).getAttribute('aria-pressed')).toBe('false');

    await user.click(screen.getByRole('button', { name: t('statements.holdings.take') }));
    expect(onChange).toHaveBeenLastCalledWith({ rates: { r1: 'take' } });
    await user.click(screen.getByRole('button', { name: t('statements.holdings.keep') }));
    expect(onChange).toHaveBeenLastCalledWith({ rates: { r1: 'keep' } });
  });

  test('Zinsbuchung mit anderem Betrag zeigt beide Beträge, ohne Schalter', () => {
    render(<DocumentReview plan={{ ...PLAN, entries: [], open: [], interest: [interest({ state: 'other_amount', booking: { id: 3, date: '2026-04-01', cents: 1200 } })] }} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByText('Gebucht 12,00 € · Abrechnung 12,50 € · keine Änderung')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: t('statements.interest.markSwitch') })).toBeNull();
  });

  test('Konto ohne Satz: Hinweis, dass es danach unter Fest- & Tagesgeld erscheint', () => {
    render(<DocumentReview plan={{ ...PLAN, entries: [], open: [], interest: [interest({ state: 'missing', firstRate: true })] }} decisions={{}} busy={false} onChange={vi.fn()} />);
    expect(screen.getByText('Das Konto erscheint danach unter Fest- & Tagesgeld.')).toBeTruthy();
  });
});

describe('DocumentEntries: Wahl hält Gruppe, Zeile und Fokus', () => {
  const row = (key: string) => document.querySelector(`[data-entry="${key}"]`) as HTMLElement;
  const choiceTrigger = (key: string) => within(row(key)).getByRole('button', { name: /^Wahl:/ });
  const alphaHead = () => screen.getByRole('button', { name: /Alpha ETF/ });
  const TWO_OPEN: DocumentPlan = {
    ...PLAN,
    entries: [entry('open-buy', { securityKey: 'isin:a', choice: null }), entry('open-beta', { securityKey: 'isin:b', choice: null })],
    open: ['open-buy', 'open-beta'],
  };
  // Nach der Wahl: Alpha hat keine offene Stelle mehr, Beta schon. Die Plan-Anfrage liefert das neu.
  const ALPHA_DONE: DocumentPlan = {
    ...TWO_OPEN,
    entries: [entry('open-buy', { securityKey: 'isin:a', choice: { as: 'new' } }), entry('open-beta', { securityKey: 'isin:b', choice: null })],
    open: ['open-beta'],
  };

  test('die letzte offene Stelle einer Gruppe klappt sie nicht zu, der Fokus bleibt auf dem Bedienelement', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<DocumentEntries plan={TWO_OPEN} decisions={{}} onChange={onChange} />);
    await user.click(choiceTrigger('open-buy'));
    await user.click(screen.getByRole('option', { name: t('statements.entries.new') }));
    const next = onChange.mock.calls[0]?.[0] as DocumentDecisions;

    rerender(<DocumentEntries plan={ALPHA_DONE} decisions={next} onChange={onChange} />);
    expect(alphaHead().getAttribute('aria-expanded')).toBe('true');
    expect(row('open-buy')).not.toBeNull();
    expect(choiceTrigger('open-buy')).toBe(document.activeElement);
  });

  test('„Nur offene“: die bearbeitete Zeile bleibt nach der Wahl stehen', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const plan: DocumentPlan = { ...TWO_OPEN, entries: [...TWO_OPEN.entries, entry('done', { securityKey: 'isin:a' })] };
    const { rerender } = render(<DocumentEntries plan={plan} decisions={{}} onChange={onChange} />);
    await user.click(screen.getByRole('checkbox', { name: t('statements.entries.onlyOpen') }));
    expect(row('done')).toBeNull();

    await user.click(choiceTrigger('open-buy'));
    await user.click(screen.getByRole('option', { name: t('statements.entries.new') }));
    const next = onChange.mock.calls[0]?.[0] as DocumentDecisions;
    const decided: DocumentPlan = { ...ALPHA_DONE, entries: [...ALPHA_DONE.entries, entry('done', { securityKey: 'isin:a' })] };
    rerender(<DocumentEntries plan={decided} decisions={next} onChange={onChange} />);
    expect(row('open-buy')).not.toBeNull();
    expect(row('done')).toBeNull();
  });

  test('Gruppen-Kopf verweist mit aria-controls auf seine Liste', () => {
    renderEntries(TWO_OPEN);
    const controls = alphaHead().getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    expect(document.getElementById(controls as string)).not.toBeNull();
  });
});

describe('DocumentReview: Kopf des Depotauszugs', () => {
  const head = (depotName: string) => {
    const holding: PlannedHoldings = { key: 'h', broker: 'trade_republic', depotId: 1, date: '2026-03-31', omitted: [], prices: [], equalPrices: 0, quantities: [] };
    const { container } = render(<DocumentReview plan={{ ...PLAN, depots: [{ id: 1, name: depotName }], holdings: [holding] }} decisions={{}} busy={false} onChange={vi.fn()} />);
    return container.querySelector('.document-holding-head strong')?.textContent;
  };

  test('a depot named like its broker shows the name once', () => {
    expect(head('Trade Republic')).toBe('Trade Republic');
  });

  test('another depot name follows the broker', () => {
    expect(head('Depot Eins')).toBe('Trade Republic · Depot Eins');
  });
});

describe('DocumentReview: Abweichung ohne Kurs', () => {
  test('adding is disabled and the row names the reason', () => {
    const holding: PlannedHoldings = {
      key: 'h', broker: 'scalable', depotId: 1, date: '2026-03-31', omitted: [], prices: [], equalPrices: 0,
      quantities: [{ key: 'q', securityKey: 'isin:a', statement: 0, app: 5, loose: 0, options: ['add', 'leave'], addAs: 'sell', noPrice: true, choice: null }],
    };
    render(<DocumentReview plan={{ ...PLAN, holdings: [holding] }} decisions={{}} busy={false} onChange={vi.fn()} />);
    const row = within(document.querySelector('[data-quantity="q"]') as HTMLElement);
    const add = row.getByRole('button', { name: t('statements.holdings.addAs.sell') }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect((row.getByRole('button', { name: t('statements.holdings.leave') }) as HTMLButtonElement).disabled).toBe(false);
    expect(row.getByText(t('statements.holdings.noPrice'))).toBeTruthy();
  });
});
