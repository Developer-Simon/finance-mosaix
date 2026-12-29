import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { PortfolioAction, PortfolioReview, PositionReview, PriceRow, QuantityRow } from '../../src/renderer/src/api/imports';
import { PortfolioStep, type PortfolioStepProps } from '../../src/renderer/src/import/PortfolioStep';
import { PositionTargets, positionNameProblem } from '../../src/renderer/src/import/PositionTargets';

const UNITS = 100_000_000;

function quantity(key: string, over: Partial<QuantityRow> = {}): QuantityRow {
  return {
    key, month: '2026-03', side: 'buy', from: 0, to: 10 * UNITS, rest: 10 * UNITS,
    priceMicro: 1_000_000, amountCents: 10_000, evidence: [], note: null,
    defaultAction: null, allowed: ['estimate', 'leave'], ...over,
  };
}

function price(key: string, over: Partial<PriceRow> = {}): PriceRow {
  return {
    key, month: '2026-03', status: 'unchanged', excelMicro: 1_000_000, appMicro: 1_000_000,
    defaultAction: null, allowed: ['take_excel', 'keep_app'], ...over,
  };
}

function position(id: string, name: string, over: Partial<PositionReview> = {}): PositionReview {
  return { id, name, opening: null, openingMove: null, quantities: [], prices: [], problem: null, ...over };
}

function review(positions: PositionReview[]): PortfolioReview {
  return { positions, trades: 0, prices: 0 };
}

function renderStep(over: Partial<PortfolioStepProps> = {}) {
  const props: PortfolioStepProps = {
    review: review([]),
    decisions: {},
    busy: false,
    error: null,
    onDecide: vi.fn(),
    onDecideMany: vi.fn(),
    onBack: vi.fn(),
    onNext: vi.fn(),
    ...over,
  };
  render(<PortfolioStep {...props} />);
  return props;
}

const next = () => screen.getByRole('button', { name: 'Weiter' });

describe('PortfolioStep: Liste', () => {
  test('eine Position mit offener Wahl steht vor der ersten Position in Excel-Reihenfolge', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', { quantities: [quantity('q-alpha', { defaultAction: 'leave', allowed: ['leave'] })] }),
        position('p2', 'Beta', { quantities: [quantity('q-beta')] }),
      ]),
    });
    const order = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(order).toEqual(['Beta', 'Alpha']);
  });

  test('Positionen ohne Änderung erscheinen nur als Anzahl am Ende', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', { quantities: [quantity('q-alpha', { note: 'left', defaultAction: 'leave', allowed: ['leave'] })], prices: [price('pr-a')] }),
        position('p2', 'Beta', { quantities: [quantity('q-beta')] }),
      ]),
    });
    expect(screen.queryByRole('region', { name: 'Alpha' })).toBeNull();
    expect(screen.getByText('1 Positionen ohne Änderung')).toBeTruthy();
  });

  test('die Stückzahl-Zeile zeigt Monat, Änderung und Vorzeichen', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [quantity('q-alpha', { month: '2026-05', side: 'sell', from: 10 * UNITS, to: 4 * UNITS, rest: 6 * UNITS, defaultAction: 'leave', allowed: ['leave'] })],
        }),
      ]),
    });
    const section = screen.getByRole('region', { name: 'Alpha' });
    expect(within(section).getByText('Mai 2026')).toBeTruthy();
    expect(within(section).getByText('10 → 4')).toBeTruthy();
    expect(within(section).getByText('−6')).toBeTruthy();
  });
});

describe('PortfolioStep: Weiter und Sammelaktion', () => {
  test('Weiter ist bei einer offenen Zeile gesperrt', () => {
    renderStep({ review: review([position('p1', 'Alpha', { quantities: [quantity('q-alpha')] })]) });
    expect((next() as HTMLButtonElement).disabled).toBe(true);
  });

  test('Weiter ist bei einem Problem gesperrt und das Datum steht in der Meldung', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          problem: { code: 'oversold', date: '2026-04-12' },
          quantities: [quantity('q-alpha', { defaultAction: 'leave', allowed: ['leave'] })],
        }),
      ]),
    });
    expect((next() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('12.04.2026');
  });

  test('Weiter ist während einer Anfrage gesperrt, auch wenn alles entschieden ist', () => {
    renderStep({
      busy: true,
      review: review([position('p1', 'Alpha', { quantities: [quantity('q-alpha', { defaultAction: 'leave', allowed: ['leave'] })] })]),
    });
    expect((next() as HTMLButtonElement).disabled).toBe(true);
  });

  test('Weiter ist ohne offene Wahl frei', () => {
    renderStep({
      review: review([position('p1', 'Alpha', { quantities: [quantity('q-alpha', { defaultAction: 'leave', allowed: ['leave'] })] })]),
    });
    expect((next() as HTMLButtonElement).disabled).toBe(false);
  });

  test('„Alle lassen“ ruft onDecideMany mit allen Zeilen, die Lassen erlauben', async () => {
    const user = userEvent.setup();
    const props = renderStep({
      review: review([
        position('p1', 'Alpha', { quantities: [quantity('q-alpha'), quantity('q-alpha-2', { month: '2026-04', allowed: ['estimate'] })] }),
        position('p2', 'Beta', { quantities: [quantity('q-beta', { note: 'bridge', allowed: ['estimate'] })] }),
      ]),
    });
    await user.click(screen.getByRole('button', { name: 'Alle lassen' }));
    expect(props.onDecideMany).toHaveBeenCalledWith({ 'q-alpha': 'leave' });
  });

  test('„Alle ergänzen“ schätzt Zeilen ohne Beleg', async () => {
    const user = userEvent.setup();
    const props = renderStep({
      review: review([position('p1', 'Alpha', { quantities: [quantity('q-alpha')] })]),
    });
    await user.click(screen.getByRole('button', { name: 'Alle ergänzen' }));
    expect(props.onDecideMany).toHaveBeenCalledWith({ 'q-alpha': 'estimate' });
  });
});

describe('PortfolioStep: Auswahl und Kurse', () => {
  test('bei bridge gibt es kein „Lassen“', async () => {
    const user = userEvent.setup();
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [quantity('q-alpha', { note: 'bridge', allowed: ['estimate'] })],
        }),
      ]),
    });
    expect(screen.getByText('Hält den Bestand ab März 2026 unverändert')).toBeTruthy();
    await user.click(within(screen.getByRole('region', { name: 'Alpha' })).getByRole('button', { name: /Alpha, Stückzahl März 2026/ }));
    expect(screen.queryByRole('option', { name: 'Lassen' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Als Kauf ergänzen (geschätzt)' })).toBeTruthy();
  });

  test('ein Preiskonflikt ist aufgeklappt und offen', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [quantity('q-alpha', { defaultAction: 'leave', allowed: ['leave'] })],
          prices: [price('pr-a', { status: 'conflict', excelMicro: 1_100_000, appMicro: 1_000_000 })],
        }),
      ]),
    });
    const toggle = screen.getByRole('button', { name: 'Kurse: 0 neu, 1 abweichend' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect((next() as HTMLButtonElement).disabled).toBe(true);
  });

  test('Kurse ohne offenen Konflikt sind zugeklappt', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [quantity('q-alpha', { defaultAction: 'leave', allowed: ['leave'] })],
          prices: [price('pr-a', { status: 'new', defaultAction: 'take_excel' })],
        }),
      ]),
    });
    const toggle = screen.getByRole('button', { name: 'Kurse: 1 neu, 0 abweichend' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('PortfolioStep: Vorlesenamen und Anzeige', () => {
  test('Stückzahl und Kurs im selben Monat haben verschiedene Vorlesenamen', async () => {
    const user = userEvent.setup();
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [quantity('q-alpha')],
          prices: [price('k-alpha', { status: 'conflict', defaultAction: null, allowed: ['take_excel', 'keep_app'] })],
        }),
      ]),
    });
    expect(screen.getByRole('button', { name: /Alpha, Stückzahl März 2026/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Alpha, Kurs März 2026/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Alpha, Kurs März 2026/ }));
    expect(screen.getByRole('option', { name: 'Bitte wählen' })).toBeTruthy();
  });

  test('„Geschätzt“ steht ohne Betrag, wenn die Zeile keinen Betrag hat', () => {
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [quantity('q-alpha', { defaultAction: 'estimate', amountCents: null, allowed: ['estimate', 'leave'] })],
        }),
      ]),
      decisions: { 'q-alpha': 'estimate' },
    });
    expect(screen.getByRole('button', { name: /Alpha, Stückzahl März 2026/ }).textContent).toContain('Geschätzt');
  });

  test('ein offener Anfangsbestand zeigt denselben Platzhalter wie die anderen offenen Auswahlen', async () => {
    const user = userEvent.setup();
    renderStep({
      review: review([
        position('p1', 'Alpha', {
          quantities: [],
          openingMove: { key: 'open-alpha', from: '2026-01', to: '2026-03', allowed: ['reset', 'keep'] },
        }),
      ]),
    });
    await user.click(screen.getByRole('button', { name: /Alpha, Anfangsbestand März 2026/ }));
    expect(screen.getByRole('option', { name: 'Bitte wählen' })).toBeTruthy();
  });
});

describe('PortfolioStep: doppelte Buchung', () => {
  test('dieselbe Buchung in zwei Zeilen sperrt Weiter und nennt den Grund', () => {
    const evidence = [{ ref: 7, date: '2026-03-05', text: 'Kauf', cents: -10_000 }];
    renderStep({
      review: review([
        position('p1', 'Alpha', { quantities: [quantity('q1', { evidence, allowed: ['booking:7', 'estimate', 'leave'] })] }),
        position('p2', 'Beta', { quantities: [quantity('q2', { evidence, allowed: ['booking:7', 'estimate', 'leave'] })] }),
      ]),
      decisions: { q1: 'booking:7', q2: 'booking:7' },
    });
    expect(next().hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Dieselbe Buchung ist in zwei Zeilen gewählt.')).toBeTruthy();
  });

  test('ohne doppelte Buchung ist Weiter frei', () => {
    renderStep({
      review: review([position('p1', 'Alpha', { quantities: [quantity('q1', { defaultAction: 'leave', allowed: ['leave'] })] })]),
    });
    expect(next().hasAttribute('disabled')).toBe(false);
    expect(screen.queryByText('Dieselbe Buchung ist in zwei Zeilen gewählt.')).toBeNull();
  });
});

describe('Depot-Namen: vorhandene und zu lange Namen', () => {
  const proposal = (key: string, name: string, depot: string | null = null) => ({
    key, name, code: null, sheets: ['2026-03'], source: 'new' as const,
    target: { create: { name, depot: depot === null ? null : (`new:${depot}` as const) } },
  });
  const securities = [{ id: 1, name: 'Fonds A' }];
  const depots = [{ id: 2, name: 'Hauptdepot' }];

  test('ein neuer Wertpapiername, der ohne Groß/Klein schon existiert, ist belegt', () => {
    expect(positionNameProblem([proposal('k1', '  fonds a ')], {}, securities, depots)).toBe('taken');
  });

  test('ein neuer Depotname, der schon existiert, ist belegt', () => {
    expect(positionNameProblem([proposal('k1', 'Neu', 'hauptdepot')], {}, securities, depots)).toBe('taken');
  });

  test('Wertpapier und Depot dürfen gleich heißen', () => {
    expect(positionNameProblem([proposal('k1', 'Hauptdepot')], {}, securities, depots)).toBeNull();
    expect(positionNameProblem([proposal('k1', 'Neu', 'Fonds A')], {}, securities, depots)).toBeNull();
  });

  test('ein Name über 60 Zeichen ist zu lang', () => {
    expect(positionNameProblem([proposal('k1', 'A'.repeat(61))], {}, securities, depots)).toBe('long');
    expect(positionNameProblem([proposal('k1', 'A'.repeat(60))], {}, securities, depots)).toBeNull();
  });

  test('ein vorhandenes Wertpapier als Ziel oder ein neues ohne Konflikt ist frei', () => {
    expect(positionNameProblem([proposal('k1', 'Fonds A')], { k1: { securityId: 1 } }, securities, depots)).toBeNull();
    expect(positionNameProblem([proposal('k1', 'Neu', 'Frisch')], {}, securities, depots)).toBeNull();
  });

  test('der Hinweis erscheint neben der Zeile', () => {
    render(<PositionTargets
      proposals={[proposal('k1', 'fonds a')]}
      chosen={{}}
      securities={securities}
      depots={depots}
      onPick={vi.fn()}
    />);
    expect(screen.getByText('Der Name eines neuen Wertpapiers oder Depots ist schon vorhanden.')).toBeTruthy();
  });
});

describe('PortfolioStep: Spalten, Herkunft und Gutschrift', () => {
  const withRow = (over: Partial<QuantityRow>, decisions: Record<string, PortfolioAction> = {}) => renderStep({
    decisions,
    review: review([position('p1', 'Alpha', { quantities: [quantity('q-alpha', over)] })]),
  });

  test('jede Position hat Spaltentitel', () => {
    withRow({});
    const section = screen.getByRole('region', { name: 'Alpha' });
    for (const title of ['Monat', 'Bestand laut Excel', 'Differenz', 'Herkunft']) {
      expect(within(section).getByText(title)).toBeTruthy();
    }
  });

  test('die Gutschrift ist wählbar und steht mit 0 € in der Auswahl', async () => {
    const user = userEvent.setup();
    const props = withRow({ allowed: ['estimate', 'gift', 'leave'] });
    await user.click(screen.getByRole('button', { name: /Alpha, Stückzahl März 2026/ }));
    await user.click(screen.getByRole('option', { name: 'Kostenfreie Gutschrift (Reward, Staking, Cashback)' }));
    expect(props.onDecide).toHaveBeenCalledWith('q-alpha', 'gift');
  });

  test('der Auslöser zeigt Herkunft und Betrag kurz', () => {
    withRow({ allowed: ['estimate', 'gift', 'leave'] }, { 'q-alpha': 'gift' });
    expect(screen.getByRole('button', { name: /Alpha, Stückzahl März 2026/ }).textContent).toContain('Gutschrift · 0,00');
  });

  test('„Alle ergänzen“ wählt nie die Gutschrift', async () => {
    const user = userEvent.setup();
    const props = withRow({ allowed: ['estimate', 'gift', 'leave'] });
    await user.click(screen.getByRole('button', { name: 'Alle ergänzen' }));
    expect(props.onDecideMany).toHaveBeenCalledWith({ 'q-alpha': 'estimate' });
  });

  test('eine umsortierte Karte gleitet an ihren neuen Platz', () => {
    const animate = vi.fn();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) { return this.parentElement ? Array.from(this.parentElement.children).indexOf(this) * 100 : 0; },
    });
    try {
      const done = { defaultAction: 'leave' as const, allowed: ['leave' as const] };
      const data = review([
        position('p1', 'Alpha', { quantities: [quantity('q-alpha', { allowed: ['leave'] })] }),
        position('p2', 'Beta', { quantities: [quantity('q-beta', done)] }),
      ]);
      // Alpha ist offen und steht vorn; nach der Wahl gilt wieder die Excel-Reihenfolge, Beta steht vor Alpha.
      data.positions.reverse();
      const props: PortfolioStepProps = {
        review: data, decisions: {}, busy: false, error: null, onDecide: vi.fn(), onDecideMany: vi.fn(), onBack: vi.fn(), onNext: vi.fn(),
      };
      const view = render(<PortfolioStep {...props} />);
      expect(animate).not.toHaveBeenCalled();
      view.rerender(<PortfolioStep {...props} decisions={{ 'q-alpha': 'leave' }} />);
      expect(animate).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
      delete (HTMLElement.prototype as { offsetTop?: unknown }).offsetTop;
    }
  });
});
