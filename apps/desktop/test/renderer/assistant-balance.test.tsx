import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { BalanceFix, TokenValue } from '@mosaix/core/assistant';
import type { FixEntry } from '../../src/renderer/src/api/assistant';
import { ChatLog } from '../../src/renderer/src/assistant/ChatLog';
import { FixCard } from '../../src/renderer/src/assistant/FixCard';
import type { AssistantControl } from '../../src/renderer/src/assistant/useAssistant';
import { ReplyText } from '../../src/renderer/src/assistant/replyText';
import { SentEntry } from '../../src/renderer/src/assistant/SentEntry';
import { t } from '../../src/renderer/src/i18n';
import { formatEuro } from '../../src/renderer/src/reports/format';

const booking = (over: Partial<BalanceFix['bookings'][number]> = {}) => ({
  id: 1, date: '2026-06-02', cents: -5000, text: 'Bäcker', accountId: 1, accountName: 'Giro', source: 'statement' as const, ...over,
});

const fix = (over: Partial<BalanceFix> = {}): BalanceFix => ({
  kind: 'duplicate', field: null, reason: 'Gleicher Betrag', values: {}, bookings: [booking(), booking({ id: 2 })],
  missing: null, block: null, beforeCents: -1200, afterCents: -700, ...over,
});

const entry = (over: Partial<BalanceFix> = {}, stale = false): FixEntry => ({
  type: 'fix', messageId: 'm1', id: 'f1', fix: fix(over), stale,
});

describe('ReplyText mit Werten', () => {
  const values: Record<string, TokenValue> = {
    '[a]': { type: 'name', text: 'Maier GmbH' },
    '[b1]': { type: 'booking', date: '2026-06-02', cents: -5000, name: 'Bäcker' },
    '[c]': { type: 'amount', cents: 123456 },
  };

  test('ersetzt Namen, Beträge und Buchungen', () => {
    const { container } = render(<ReplyText text="[a] zahlte [c], siehe [b1]" values={values} />);
    expect(container.textContent).toBe(`Maier GmbH zahlte ${formatEuro(123456)}, siehe Bäcker · 02.06.2026 · \u221250,00 €`);
  });

  test('Text, der wie HTML oder Auszeichnung aussieht, bleibt wörtlich', () => {
    const { container } = render(<ReplyText text="<b>x</b> **y** [b1]" values={values} />);
    expect(container.querySelector('b')).toBeNull();
    expect(container.querySelector('strong')!.textContent).toBe('y');
    expect(container.textContent).toBe('<b>x</b> y Bäcker · 02.06.2026 · \u221250,00 €');
  });

  test('eingesetzter Text wird nicht erneut ersetzt oder ausgezeichnet', () => {
    const { container } = render(
      <ReplyText text="[a]" values={{ ...values, '[a]': { type: 'name', text: '**x** [b1]' } }} />,
    );
    expect(container.querySelector('strong')).toBeNull();
    expect(container.textContent).toBe('**x** [b1]');
  });

  test('unbekannte Marken bleiben stehen', () => {
    const { container } = render(<ReplyText text="Wert [b9]" values={values} />);
    expect(container.textContent).toBe('Wert [b9]');
  });
});

describe('FixCard', () => {
  test('zeigt Quelle, Buchungen und Wirkung', () => {
    const { container } = render(<FixCard entry={entry()} busy={false} onOpen={() => {}} />);
    expect(container.textContent).toContain(t('statements.source.assistant'));
    expect(container.textContent).toContain(t('assistant.balance.fix.duplicate'));
    expect(container.textContent).toContain('Bäcker');
    expect(container.textContent).toContain('Giro');
    expect(container.textContent).toContain(t('assistant.balance.fix.effect', { before: formatEuro(-1200), after: formatEuro(-700) }));
  });

  test('ohne afterCents keine Wirkung', () => {
    const { container } = render(<FixCard entry={entry({ afterCents: null })} busy={false} onOpen={() => {}} />);
    expect(container.textContent).not.toContain(formatEuro(-700));
    expect(container.textContent).not.toContain(t('assistant.balance.fix.effect', { before: formatEuro(-1200), after: formatEuro(-700) }));
  });

  test('bei block steht der Grund statt des Knopfs', () => {
    const { container } = render(<FixCard entry={entry({ block: 'transfer_pair' })} busy={false} onOpen={() => {}} />);
    expect(container.textContent).toContain(t('ledger.dup.block.transfer_pair'));
    expect(container.querySelector('button')).toBeNull();
  });

  test('bei stale steht der Hinweis statt des Knopfs', () => {
    const { container } = render(<FixCard entry={entry({}, true)} busy={false} onOpen={() => {}} />);
    expect(container.textContent).toContain(t('assistant.balance.fix.stale'));
    expect(container.querySelector('button')).toBeNull();
  });

  test('der Knopf öffnet die Karte, busy sperrt ihn', () => {
    const onOpen = vi.fn();
    const { rerender } = render(<FixCard entry={entry()} busy={false} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    rerender(<FixCard entry={entry()} busy onOpen={onOpen} />);
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  });

  test('fehlende Buchung zeigt den Hinweis zum erneuten Import', () => {
    const missing = { sourceId: 9, accountId: 1, date: '2026-06-03', cents: -800, name: 'Kiosk', accountName: 'Giro' };
    const { container } = render(
      <FixCard entry={entry({ kind: 'missing', bookings: [], missing, beforeCents: -800, afterCents: 0 })} busy={false} onOpen={() => {}} />,
    );
    expect(container.textContent).toContain(t('assistant.balance.fix.missing'));
    expect(container.textContent).toContain(t('assistant.balance.fix.missingHint'));
    expect(container.querySelector('button')).toBeNull();
  });
});

describe('ChatLog mit Karten', () => {
  test('ein fix-Eintrag wird als Karte gezeigt und gibt onFix weiter', () => {
    const onFix = vi.fn();
    const control = {
      view: {
        status: { available: true, enabled: true, connection: { state: 'ready', name: 'Claude Code' } },
        busy: false, entries: [entry()], discardable: [], memory: [],
      },
      stalled: false,
    } as unknown as AssistantControl;
    render(<ChatLog control={control} enableRef={{ current: null }} onFix={onFix} />);
    fireEvent.click(screen.getByRole('button', { name: t('assistant.balance.fix.merge') }));
    expect(onFix).toHaveBeenCalledWith(expect.objectContaining({ kind: 'duplicate' }));
  });
});

describe('SentEntry beim Differenzfall', () => {
  test('der Titel zählt die Buchungen als Kürzel', () => {
    const payload = JSON.stringify({ month: '2026-06', difference: '[amount]', accounts: [], months: [], bookings: [{ ref: '[b1]', date: '2026-06-02' }] });
    const { container } = render(<SentEntry payload={payload} tool="get_balance_case" />);
    expect(container.querySelector('summary span')!.textContent).toBe(t('assistant.balance.sentOne'));
  });
});
