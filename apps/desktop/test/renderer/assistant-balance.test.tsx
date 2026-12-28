import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import type { BalanceFix, TokenValue } from '@mosaix/core/assistant';
import type {
  AssistantView, BalancePreview, BalanceSubject, DataScope, FixEntry,
} from '../../src/renderer/src/api/assistant';
import type { ImportStep } from '../../src/renderer/src/assistant/AssistantContext';
import { AssistantPanel, type ReviewTarget } from '../../src/renderer/src/assistant/AssistantPanel';
import { ChatLog } from '../../src/renderer/src/assistant/ChatLog';
import { FixCard } from '../../src/renderer/src/assistant/FixCard';
import type { AssistantControl } from '../../src/renderer/src/assistant/useAssistant';
import { ReplyText } from '../../src/renderer/src/assistant/replyText';
import { SentEntry } from '../../src/renderer/src/assistant/SentEntry';
import { t } from '../../src/renderer/src/i18n';
import { formatEuro } from '../../src/renderer/src/reports/format';
import { monthLabel } from '../../src/renderer/src/deposits/format';
import { useAssistantWidth } from '../../src/renderer/src/assistant/width';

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
    expect(onFix).toHaveBeenCalledWith(expect.objectContaining({ kind: 'duplicate' }), 'f1');
  });
});

describe('SentEntry beim Differenzfall', () => {
  test('der Titel zählt die Buchungen als Kürzel', () => {
    const payload = JSON.stringify({ month: '2026-06', difference: '[amount]', accounts: [], months: [], bookings: [{ ref: '[b1]', date: '2026-06-02' }] });
    const { container } = render(<SentEntry payload={payload} tool="get_balance_case" />);
    expect(container.querySelector('summary span')!.textContent).toBe(t('assistant.balance.sentOne'));
  });
});

describe('Kontostand im Assistenten', () => {
  const status = {
    available: true, enabled: true, connection: { state: 'ready' as const, name: 'Claude Code' },
    startCommand: null, desktop: null, model: null, cacheExpiresAt: null, keepCacheWarm: false,
  };
  const scope: DataScope = {
    fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
    examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
  };
  const subject: BalanceSubject = { month: '2026-06', accountId: 1, from: null, accountName: 'Giro' };
  const view = (over: Partial<AssistantView> = {}): AssistantView => ({
    revision: 1, status, busy: false, entries: [], discardable: [], suggestions: [], scope,
    consent: { message: true, rows: true, balances: true }, memory: [],
    balance: { obscure: false, active: null, namesSent: false }, ...over,
  });
  const preview = (over: Partial<BalancePreview> = {}): BalancePreview => ({
    from: '2026-05', count: 3, limit: 200, tooLarge: false,
    starts: [{ month: '2026-04', count: 5 }, { month: '2026-05', count: 3 }],
    payload: '{"month":"2026-06"}', outgoingText: '', ...over,
  });
  const control = (over: Partial<AssistantControl> = {}) => ({
    view: view(), scope, error: null, stalled: false,
    previewBalance: vi.fn().mockResolvedValue(preview()),
    setObscure: vi.fn(), send: vi.fn().mockResolvedValue(true), refresh: vi.fn().mockResolvedValue(null),
    cancel: vi.fn(), discard: vi.fn(), clear: vi.fn().mockResolvedValue(undefined),
    forget: vi.fn().mockResolvedValue(undefined),
    sample: vi.fn().mockResolvedValue({ count: 1, withheld: 0, sample: { ref: 'u1' } }),
    setScope: vi.fn(), start: vi.fn(),
    setEnabled: vi.fn(), setModel: vi.fn(), setKeepCacheWarm: vi.fn(),
    ...over,
  }) as unknown as AssistantControl & { previewBalance: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> };

  // Hält Text und Fall selbst, wie die echte Fläche; rerender ändert nur die Ansicht.
  function Harness({ ctl, initial, text: start = '', step = null, review: target = null }: {
    ctl: AssistantControl; initial: BalanceSubject | null; text?: string; step?: ImportStep | null; review?: ReviewTarget | null;
  }) {
    const [text, setText] = useState(start);
    const [balance, setBalance] = useState<BalanceSubject | null>(initial);
    const size = useAssistantWidth();
    return (
      <AssistantPanel
        open instant={false} control={ctl} size={size} review={target} step={step} text={text} onText={setText}
        balance={balance} onBalance={setBalance} onFix={vi.fn()} onClose={vi.fn()}
      />
    );
  }

  const send = () => screen.getByRole('button', { name: 'Senden' }) as HTMLButtonElement;
  const area = () => screen.getByRole('textbox', { name: 'Nachricht an den Assistenten' }) as HTMLTextAreaElement;
  const line = (n: number, obscured = false) => t(n === 1 ? 'assistant.balance.lineOne' : 'assistant.balance.line', {
    account: 'Giro', month: monthLabel('2026-06'), n,
    amounts: t(obscured ? 'assistant.balance.amounts.obscured' : 'assistant.balance.amounts.real'),
  });

  test('mit Fall ersetzt der Kontostand die Auswahl; „Kontostand entfernen“ hebt ihn auf', async () => {
    render(<Harness ctl={control()} initial={subject} text="Hallo" />);
    expect(await screen.findByText(line(3))).toBeTruthy();
    expect(document.querySelector('.as-scope-pop')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('assistant.balance.remove') }));
    expect(screen.queryByText(line(3))).toBeNull();
    expect(screen.queryByRole('button', { name: t('assistant.balance.remove') })).toBeNull();
  });

  test('der Fall bleibt nach dem Senden für die nächste Nachricht', async () => {
    const ctl = control({ view: view({ consent: { message: true, rows: true, balances: true } }) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.click(send());
    await waitFor(() => expect(ctl.send).toHaveBeenCalledTimes(1));
    expect(screen.getByText(line(3))).toBeTruthy();
  });

  test('Vorschau lädt beim Anhängen sofort und nach Text erst 300 ms nach der letzten Eingabe', () => {
    vi.useFakeTimers();
    try {
      const ctl = control();
      render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
      act(() => { vi.advanceTimersByTime(0); });
      expect(ctl.previewBalance).toHaveBeenCalledTimes(1);
      expect(ctl.previewBalance).toHaveBeenLastCalledWith({ month: '2026-06', accountId: 1, from: null }, 'Hallo');
      fireEvent.change(area(), { target: { value: 'Hallo 2' } });
      act(() => { vi.advanceTimersByTime(299); });
      fireEvent.change(area(), { target: { value: 'Hallo 23' } });
      act(() => { vi.advanceTimersByTime(299); });
      expect(ctl.previewBalance).toHaveBeenCalledTimes(1);
      act(() => { vi.advanceTimersByTime(1); });
      expect(ctl.previewBalance).toHaveBeenCalledTimes(2);
      expect(ctl.previewBalance).toHaveBeenLastCalledWith({ month: '2026-06', accountId: 1, from: null }, 'Hallo 23');
    } finally {
      vi.useRealTimers();
    }
  });

  test('ein neuer Beginn lädt die Vorschau sofort neu', async () => {
    const ctl = control();
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(ctl.previewBalance).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: line(3) }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('assistant.balance.from')) }));
    fireEvent.click(await screen.findByRole('option', { name: /April 2026/ }));
    await waitFor(() => expect(ctl.previewBalance).toHaveBeenCalledTimes(2));
    expect(ctl.previewBalance).toHaveBeenLastCalledWith({ month: '2026-06', accountId: 1, from: '2026-04' }, 'Hallo');
  });

  test('ein Klick auf einen Beginn lässt das Popover offen, Escape schließt nur die Liste', async () => {
    const ctl = control();
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(ctl.previewBalance).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: line(3) }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('assistant.balance.from')) }));
    fireEvent.keyDown(await screen.findByRole('listbox'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(screen.getByText(t('assistant.balance.title'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('assistant.balance.from')) }));
    fireEvent.click(await screen.findByRole('option', { name: /April 2026/ }));
    await waitFor(() => expect(ctl.previewBalance).toHaveBeenCalledTimes(2));
    expect(screen.getByText(t('assistant.balance.title'))).toBeTruthy();
    expect(screen.getByRole('button', { name: new RegExp(t('assistant.balance.from')) })).toBeTruthy();
  });

  test('ein neuer Schalter für die Beträge lädt die Vorschau neu', async () => {
    const ctl = control();
    const { rerender } = render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(ctl.previewBalance).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: line(3) }));
    fireEvent.click(screen.getByRole('switch', { name: t('assistant.balance.obscure') }));
    expect(ctl.setObscure).toHaveBeenCalledWith(true);
    rerender(<Harness ctl={control({ view: view({ balance: { obscure: true, active: null, namesSent: false } }), previewBalance: ctl.previewBalance })} initial={subject} text="Hallo" />);
    await waitFor(() => expect(ctl.previewBalance).toHaveBeenCalledTimes(2));
  });

  test('ältere Antworten werden verworfen', async () => {
    const resolvers: ((value: BalancePreview) => void)[] = [];
    const ctl = control({
      previewBalance: vi.fn(() => new Promise<BalancePreview>((resolve) => { resolvers.push(resolve); })),
    });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(resolvers.length).toBe(1));
    fireEvent.change(area(), { target: { value: 'Hallo neu' } });
    await waitFor(() => expect(resolvers.length).toBe(2));
    await act(async () => { resolvers[1]!(preview({ count: 7 })); });
    await act(async () => { resolvers[0]!(preview({ count: 2 })); });
    expect(screen.getByText(line(7))).toBeTruthy();
    expect(screen.queryByText(line(2))).toBeNull();
  });

  test('weicht outgoingText ab, steht er über dem Eingabefeld', async () => {
    const ctl = control({ previewBalance: vi.fn().mockResolvedValue(preview({ outgoingText: 'Hallo [a]' })) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo Maier GmbH" />);
    expect(await screen.findByText('Hallo [a]')).toBeTruthy();
    expect(screen.getByText(t('assistant.balance.outgoing'))).toBeTruthy();
  });

  test('ohne Abweichung steht kein Vorab-Text über dem Eingabefeld', async () => {
    const ctl = control({ previewBalance: vi.fn().mockResolvedValue(preview({ outgoingText: 'Hallo' })) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(send().disabled).toBe(false));
    expect(screen.queryByText(t('assistant.balance.outgoing'))).toBeNull();
  });

  test('Senden ist gesperrt, solange die Vorschau fehlt', () => {
    const ctl = control({ previewBalance: vi.fn(() => new Promise<BalancePreview>(() => {})) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    expect(send().disabled).toBe(true);
  });

  test('Senden ist gesperrt, sobald der Text sich ändert, bis die Vorschau dazu da ist', async () => {
    const ctl = control({
      previewBalance: vi.fn()
        .mockResolvedValueOnce(preview())
        .mockImplementation(() => new Promise<BalancePreview>(() => {})),
    });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.change(area(), { target: { value: 'Hallo 2' } });
    expect(send().disabled).toBe(true);
  });

  test('Senden ist gesperrt bei zu vielen Buchungen; der Hinweis steht im Fall', async () => {
    const message = t('assistant.balance.tooLarge', { n: 300, limit: 200 });
    const ctl = control({ previewBalance: vi.fn().mockResolvedValue(preview({ tooLarge: true, count: 300, payload: null })) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
    expect(send().disabled).toBe(true);
  });

  test('Senden ist gesperrt bei einem Fehler der Vorschau; der Fehlertext steht im Fuß', async () => {
    const ctl = control({ previewBalance: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'no_case' })) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(send().disabled).toBe(true);
  });

  test('ohne Freigabe der Beträge öffnet Senden die Auswahl mit Abbrechen und Freigeben', async () => {
    const ctl = control({ view: view({ consent: { message: true, rows: true, balances: false } }) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.click(send());
    expect(ctl.send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: t('assistant.cancel') })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('assistant.consent.send') }));
    await waitFor(() => expect(ctl.send).toHaveBeenCalledTimes(1));
    expect(ctl.send).toHaveBeenCalledWith('Hallo', null, true, { month: '2026-06', accountId: 1, from: null });
  });

  test('ein Doppelklick auf Senden schickt einmal', async () => {
    const ctl = control();
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    await waitFor(() => expect(send().disabled).toBe(false));
    fireEvent.click(send(), { detail: 1 });
    fireEvent.click(send(), { detail: 2 });
    await waitFor(() => expect(ctl.send).toHaveBeenCalled());
    expect(ctl.send).toHaveBeenCalledTimes(1);
  });

  test('ein Fall mit Einstieg im Import-Schritt zeigt weiter die Auswahl des Imports', () => {
    const target: ReviewTarget = { attachment: { importId: 'imp', accounts: {}, keys: ['k1'] }, count: 1 };
    render(<Harness ctl={control()} initial={null} step="preview" review={target} />);
    fireEvent.click(document.querySelector('.as-scope') as HTMLButtonElement);
    expect(document.querySelector('.as-scope-pop')!.getAttribute('aria-label')).toBe(t('assistant.scope.title'));
  });

  test('die Zeile zeigt den Monat des Falls, nicht einen anderen Stand der Fläche', async () => {
    const ctl = control();
    const { rerender } = render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    expect(await screen.findByText(line(3))).toBeTruthy();
    rerender(<Harness ctl={control({ scope: { ...scope, rows: 'all' } })} initial={subject} text="Hallo" />);
    expect(screen.getByText(line(3))).toBeTruthy();
  });

  test('gesperrte Beträge zeigen den Grund und lassen den Schalter aus', async () => {
    const ctl = control({ view: view({ balance: { obscure: false, active: true, namesSent: true } }) });
    render(<Harness ctl={ctl} initial={subject} text="Hallo" />);
    fireEvent.click(await screen.findByRole('button', { name: line(3) }));
    expect((screen.getByRole('switch', { name: t('assistant.balance.obscure') }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(t('assistant.balance.obscureLocked'))).toBeTruthy();
    expect(screen.getByText(t('assistant.balance.namesSent'))).toBeTruthy();
  });
});
