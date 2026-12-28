import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type {
  AssistantStatus, AssistantView, BalanceSubject, ConversationEntry, DataScope, ScopeSample,
} from '../../src/renderer/src/api/assistant';
import type { ImportStep } from '../../src/renderer/src/assistant/AssistantContext';
import { AssistantPanel, type ReviewTarget } from '../../src/renderer/src/assistant/AssistantPanel';
import type { AssistantControl } from '../../src/renderer/src/assistant/useAssistant';
import { useAssistantWidth } from '../../src/renderer/src/assistant/width';
import { de } from '../../src/renderer/src/i18n/de';
import { en } from '../../src/renderer/src/i18n/en';

const status: AssistantStatus = {
  available: true, enabled: true, connection: { state: 'ready', name: 'Claude Code' },
  startCommand: 'claude --model haiku', desktop: { config: '{"mcpServers":{}}', prompt: '/chat' },
  model: 'haiku', cacheExpiresAt: null, keepCacheWarm: false,
};
const scope: DataScope = {
  fields: { counterparty: true, purpose: true, direction: true, amount: false, date: false, account: false },
  examples: false, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
};
const view = (over: Partial<AssistantView> = {}): AssistantView => ({
  revision: 1, status, busy: false, entries: [], discardable: [], suggestions: [], scope, consent: { message: true, rows: true, balances: false }, memory: [], balance: { obscure: false, active: null, namesSent: false }, ...over,
});
const review: ReviewTarget = {
  attachment: { importId: 'imp', accounts: {}, keys: ['k1', 'k2'] },
  count: 2,
};
const sample = (over: Partial<ScopeSample> = {}): ScopeSample => ({
  count: 2, withheld: 0, sample: { ref: 'u1', counterparty: 'Muster AG' }, ...over,
});

const fake = (over: Partial<AssistantControl> = {}): AssistantControl => ({
  view: view(), scope, error: null, stalled: false,
  previewBalance: vi.fn(), setObscure: vi.fn(), refresh: vi.fn().mockResolvedValue(null),
  start: vi.fn(),
  setEnabled: vi.fn().mockResolvedValue(undefined),
  setModel: vi.fn().mockResolvedValue(undefined),
  setKeepCacheWarm: vi.fn().mockResolvedValue(undefined),
  setScope: vi.fn(),
  send: vi.fn().mockResolvedValue(true),
  cancel: vi.fn(),
  clear: vi.fn().mockResolvedValue(undefined),
  forget: vi.fn().mockResolvedValue(undefined),
  discard: vi.fn(),
  sample: vi.fn().mockResolvedValue(sample()),
  ...over,
});

interface Props {
  control: AssistantControl; review?: ReviewTarget | null; text?: string; open?: boolean; step?: ImportStep | null;
}

function Harness({ control, review: target = null, text: initial = '', open = true, step = 'preview' }: Props) {
  const [text, setText] = useState(initial);
  const [balance, setBalance] = useState<BalanceSubject | null>(null);
  const size = useAssistantWidth();
  return (
    <AssistantPanel
      open={open} instant={false} control={control} size={size} review={target} step={step}
      text={text} onText={setText} balance={balance} onBalance={setBalance} onFix={vi.fn()} onClose={vi.fn()}
    />
  );
}

const input = () => screen.getByRole('textbox', { name: 'Nachricht an den Assistenten' }) as HTMLTextAreaElement;
const sendButton = () => screen.getByRole('button', { name: 'Senden' }) as HTMLButtonElement;
const scopeButton = () => document.querySelector('.as-scope') as HTMLButtonElement;
const flush = () => act(async () => {});

afterEach(() => vi.useRealTimers());

test('andere Agenten: Eintrag, Befehl, Argumente, Umgebung und ein Startsatz ohne Claude-Namen', async () => {
  const user = userEvent.setup();
  const config = JSON.stringify({ mcpServers: { 'finance-mosaix': { command: '/opt/app', args: ['proxy.js', '/run/c.json'], env: { A: '1' } } } });
  const offline = { ...status, connection: { state: 'disconnected' as const, name: null }, desktop: { config, prompt: '/chat' } };
  render(<Harness control={fake({ view: view({ status: offline }) })} />);
  const codes = () => [...document.querySelectorAll('[data-open="true"] code')].map((e) => e.textContent);
  await user.click(screen.getByRole('button', { name: /GitHub Copilot/ }));
  expect(codes()[0]).toContain('"type": "local"');
  await user.click(screen.getByRole('button', { name: /Anderes Programm/ }));
  const shown = codes();
  expect(shown).toContain(config);
  expect(shown).toContain('/opt/app');
  expect(shown).toContain('proxy.js\n/run/c.json');
  expect(shown).toContain('A=1');
  const prompt = shown.find((text) => text!.includes('wait_for_message'))!;
  expect(prompt).not.toContain('mcp__');
});

test('andere Agenten: ein unlesbarer Eintrag bleibt als Text stehen', async () => {
  const user = userEvent.setup();
  const offline = { ...status, connection: { state: 'disconnected' as const, name: null }, desktop: { config: 'kein json', prompt: '/chat' } };
  render(<Harness control={fake({ view: view({ status: offline }) })} />);
  await user.click(screen.getByRole('button', { name: /Anderes Programm/ }));
  expect([...document.querySelectorAll('[data-open="true"] code')].map((e) => e.textContent)).toContain('kein json');
});

test('ein stummer Agent steht als „antwortet nicht“ mit Hinweis da', () => {
  const connection = { state: 'ready' as const, name: 'copilot', stale: true as const };
  render(<Harness control={fake({ view: view({ status: { ...status, connection } }) })} />);
  expect(screen.getByText('copilot antwortet nicht').className).toContain('stale');
  expect(screen.getByRole('status').textContent).toBe(de['assistant.stale.hint']);
});

describe('end of the conversation', () => {
  const at = (over: Partial<AssistantStatus>, rest: Partial<AssistantView> = {}) =>
    fake({ view: view({ status: { ...status, ...over }, ...rest }) });

  test('unavailable', () => {
    render(<Harness control={at({ available: false })} />);
    expect(screen.getByText(de['assistant.unavailable'])).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  test('switched off: no text field, focus on the switch button', () => {
    const control = at({ enabled: false, connection: { state: 'disconnected', name: null } });
    render(<Harness control={control} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    const button = screen.getByRole('button', { name: 'Einschalten' });
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(control.setEnabled).toHaveBeenCalledWith(true);
  });

  test('disconnected: setup with both agents and the model choice', async () => {
    const user = userEvent.setup();
    const control = at({ connection: { state: 'disconnected', name: null } });
    render(<Harness control={control} text="Hallo" />);
    expect(screen.getByText('claude --model haiku')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    expect(screen.getByText(de['assistant.setup.mcp'])).toBeTruthy();
    // Claude zuerst und offen, Codex als Zweites.
    const rows = [...document.querySelectorAll('.as-program > button')];
    expect(rows.slice(0, 2).map((row) => row.querySelector('.as-program-name')!.textContent)).toEqual(['Claude', 'OpenAI Codex']);
    expect(rows[0]!.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Standard' }));
    expect(control.setModel).toHaveBeenCalledWith(null);
    await user.click(screen.getByRole('button', { name: 'Desktop-App' }));
    expect(screen.getByText('/chat')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Modell' })).toBeNull();
    await user.click(rows[1]!);
    expect(rows[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(rows[1]!.getAttribute('aria-expanded')).toBe('true');
  });

  test('copy shows the confirmation for 1.5 seconds', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<Harness control={at({ connection: { state: 'disconnected', name: null } })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kopieren' }));
    await flush();
    expect(writeText).toHaveBeenCalledWith('claude --model haiku');
    expect(screen.getByRole('button', { name: 'Kopiert' })).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(1500); });
    expect(screen.getByRole('button', { name: 'Kopieren' })).toBeTruthy();
  });

  test('ready only with an empty log, focus in the text field', () => {
    const { rerender } = render(<Harness control={fake()} />);
    expect(screen.getByText(de['assistant.ready'])).toBeTruthy();
    expect(document.activeElement).toBe(input());
    rerender(<Harness control={fake({ view: view({ entries: [{ type: 'user', id: 'm1', text: 'Hallo' }] }) })} />);
    expect(screen.queryByText(de['assistant.ready'])).toBeNull();
  });

  test('busy: waiting, then working, then stalled', () => {
    const user: ConversationEntry = { type: 'user', id: 'm1', text: 'Hallo' };
    const busy = (entries: ConversationEntry[], stalled = false) =>
      fake({ view: view({ busy: true, entries }), stalled });
    const { rerender } = render(<Harness control={busy([user])} />);
    expect(screen.getByText('Wartet auf Claude Code …')).toBeTruthy();
    const sent: ConversationEntry = { type: 'sent', messageId: 'm1', tool: 'get_open_transactions', payload: '{}' };
    rerender(<Harness control={busy([user, sent], true)} />);
    expect(screen.getByText('Arbeitet …')).toBeTruthy();
    expect(screen.getByText(de['assistant.stalled'])).toBeTruthy();
  });

  test('the log follows only near the end or after an own message', () => {
    const first: ConversationEntry = { type: 'user', id: 'm1', text: 'eins' };
    const reply: ConversationEntry = { type: 'reply', messageId: 'm1', text: 'zwei', suggestionCount: 0, discarded: false };
    const control = (entries: ConversationEntry[]) => fake({ view: view({ entries }) });
    const { rerender } = render(<Harness control={control([first])} />);
    const log = document.querySelector('.as-log') as HTMLDivElement;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 400 });
    log.scrollTop = 100;
    fireEvent.scroll(log);
    rerender(<Harness control={control([first, reply])} />);
    expect(log.scrollTop).toBe(100);
    rerender(<Harness control={control([first, reply, { type: 'user', id: 'm2', text: 'drei' }])} />);
    expect(log.scrollTop).toBe(1000);
  });
});

describe('composer', () => {
  test('asks again before the first rows', async () => {
    const user = userEvent.setup();
    const control = fake({ view: view({ consent: { message: true, rows: false, balances: false } }) });
    render(<Harness control={control} review={review} text="Hallo" />);
    await user.click(sendButton());
    expect(control.send).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Was der Assistent sehen darf' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Zweck' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Freigeben und senden' }));
    expect(control.send).toHaveBeenCalledWith('Hallo', review.attachment, true);
    expect(input().value).toBe('');
  });

  test('without rows the release for the message is enough', async () => {
    const user = userEvent.setup();
    const control = fake({ view: view({ consent: { message: true, rows: false, balances: false } }) });
    render(<Harness control={control} text="Hallo" />);
    await user.click(sendButton());
    expect(control.send).toHaveBeenCalledWith('Hallo', null, false);
  });

  test('a double click sends once and does not cancel', async () => {
    const user = userEvent.setup();
    const send = vi.fn().mockResolvedValue(true);
    const cancel = vi.fn();
    function Busy() {
      const [busy, setBusy] = useState(false);
      const control = fake({
        view: view({ busy }),
        send: (...args) => { setBusy(true); return send(...args); },
        cancel,
      });
      return <Harness control={control} text="Hallo" />;
    }
    render(<Busy />);
    await user.dblClick(sendButton());
    expect(send).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test('enter sends, shift enter does not', async () => {
    const control = fake();
    render(<Harness control={control} text="Hallo" />);
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true });
    expect(control.send).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: 'Enter' });
    await flush();
    expect(control.send).toHaveBeenCalledWith('Hallo', null, false);
  });

  test('enter during composition does not send', () => {
    const control = fake();
    render(<Harness control={control} text="Hallo" />);
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });
    expect(control.send).not.toHaveBeenCalled();
  });

  test('a failed send keeps the text', async () => {
    const control = fake({ send: vi.fn().mockResolvedValue(false) });
    render(<Harness control={control} text="Hallo" />);
    fireEvent.click(sendButton());
    await flush();
    expect(input().value).toBe('Hallo');
  });

  test('send is locked without text, and with rows but no field', () => {
    const none: DataScope = {
      fields: { counterparty: false, purpose: false, direction: false, amount: false, date: false, account: false },
      examples: true, examplesMonths: 12, rows: 'uncategorised', replaceRules: false, memory: true,
    };
    const { unmount } = render(<Harness control={fake()} />);
    expect(sendButton().disabled).toBe(true);
    unmount();
    render(<Harness control={fake({ scope: none })} review={review} text="Hallo" />);
    expect(sendButton().disabled).toBe(true);
    expect(scopeButton().textContent).toBe(de['assistant.scope.nothing']);
  });

  test('the line at the send button names everything that is sent', () => {
    const control = fake({ scope: { ...scope, examples: true, examplesMonths: 12, rows: 'uncategorised', replaceRules: false } });
    const { rerender } = render(<Harness control={control} review={review} />);
    expect(scopeButton().textContent).toBe(
      'Übermittelt zu 2 Umsätzen: Gegenpartei, Zweck, Ein-/Ausgang, Kategorienamen, frühere Buchungen',
    );
    rerender(<Harness control={control} />);
    expect(scopeButton().textContent).toBe(de['assistant.scope.messageOnly']);
  });
});

const unreleased = () => view({ consent: { message: false, rows: false, balances: false } });
const confirmDialog = () => screen.queryByRole('dialog', { name: de['assistant.consent.messageOnly'] });

describe('outside the review', () => {
  test.each<ImportStep | null>([null, 'files', 'preview'])('without rows only a short confirmation is asked (%s)', async (step) => {
    const user = userEvent.setup();
    const control = fake({ view: unreleased() });
    render(<Harness control={control} step={step} text="Hallo" />);
    await user.click(sendButton());
    expect(control.send).not.toHaveBeenCalled();
    expect(confirmDialog()).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(confirmDialog()).toBeNull());
    await user.click(sendButton());
    await user.click(screen.getByRole('button', { name: 'Freigeben und senden' }));
    expect(control.send).toHaveBeenCalledWith('Hallo', null, true);
  });

  test('rows arriving while the confirmation is open bring up the picker', async () => {
    const user = userEvent.setup();
    const control = fake({ view: unreleased() });
    const { rerender } = render(<Harness control={control} text="Hallo" />);
    await user.click(sendButton());
    rerender(<Harness control={control} review={review} text="Hallo" />);
    await waitFor(() => expect(confirmDialog()).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Was der Assistent sehen darf' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Zweck' })).toBeTruthy();
  });

  test('idle page shows the collapsed hint and no picker', () => {
    render(<Harness control={fake()} step={null} />);
    const hint = screen.getByText(de['assistant.idle.title']).closest('details')!;
    expect(hint.open).toBe(false);
    expect(hint.textContent).toContain(de['assistant.idle.text']);
    expect(scopeButton()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('rows are never attached outside the review', async () => {
    const user = userEvent.setup();
    const control = fake();
    render(<Harness control={control} step="commit" review={review} text="Hallo" />);
    await user.click(sendButton());
    expect(control.send).toHaveBeenCalledWith('Hallo', null, false);
  });

  test.each<[ImportStep, string]>([
    ['files', 'Umsätze gehen ab dem Schritt Prüfung mit'],
    ['accounts', 'Umsätze gehen ab dem Schritt Prüfung mit'],
    ['preview', 'Nur die Nachricht, keine Umsätze'],
    ['commit', 'Nur die Nachricht, keine Umsätze'],
  ])('the line in step %s', (step, line) => {
    render(<Harness control={fake()} step={step} />);
    expect(scopeButton().textContent).toBe(line);
    expect(screen.queryByText(de['assistant.idle.title'])).toBeNull();
  });
});

describe('clear history', () => {
  const entries: ConversationEntry[] = [{ type: 'user', id: 'm1', text: 'Hallo' }];
  const clearButton = () => screen.queryByRole('button', { name: 'Verlauf löschen' });
  const disconnect = () => screen.getByRole('switch', { name: 'Agenten trennen' }) as HTMLInputElement;

  test('no button with an empty log', () => {
    render(<Harness control={fake()} />);
    expect(clearButton()).toBeNull();
  });

  test('clear passes the disconnect switch', async () => {
    const user = userEvent.setup();
    const control = fake({ view: view({ entries }) });
    render(<Harness control={control} />);
    await user.click(clearButton()!);
    expect(screen.getByText(de['assistant.clear.text'])).toBeTruthy();
    expect(disconnect().checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    expect(control.clear).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(input());
    await user.click(clearButton()!);
    await user.click(disconnect());
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    expect(control.clear).toHaveBeenLastCalledWith(true);
  });

  test('cancel and escape close only the popover and reset the switch', async () => {
    const user = userEvent.setup();
    const control = fake({ view: view({ entries }) });
    render(<Harness control={control} />);
    await user.click(clearButton()!);
    await user.click(disconnect());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(clearButton());
    await user.click(clearButton()!);
    expect(disconnect().checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(control.clear).not.toHaveBeenCalled();
    expect(input()).toBeTruthy();
  });
});

describe('scope popover', () => {
  test('a switch asks for a new sample and an older answer is ignored', async () => {
    const answers: ((value: ScopeSample) => void)[] = [];
    const ask = vi.fn(() => new Promise<ScopeSample>((resolve) => { answers.push(resolve); }));
    const narrow: DataScope = { ...scope, fields: { ...scope.fields, purpose: false } };
    function Scoped() {
      const [current, setCurrent] = useState(scope);
      return <Harness control={fake({ scope: current, setScope: setCurrent, sample: ask })} review={review} />;
    }
    const user = userEvent.setup();
    render(<Scoped />);
    await user.click(scopeButton());
    await user.click(screen.getByRole('switch', { name: 'Zweck' }));
    expect(ask).toHaveBeenLastCalledWith(review.attachment, narrow);
    await act(async () => { answers[1]!(sample({ sample: { ref: 'u1', counterparty: 'neu' }, withheld: 1 })); });
    await act(async () => { answers[0]!(sample({ sample: { ref: 'u1', counterparty: 'alt' } })); });
    expect(screen.getByText('neu')).toBeTruthy();
    expect(screen.queryByText('alt')).toBeNull();
    expect(screen.getByText(de['assistant.withheldOne'])).toBeTruthy();
  });

  test('without rows there is no sample; escape closes and returns the focus', async () => {
    const user = userEvent.setup();
    const control = fake();
    render(<Harness control={control} />);
    await user.click(scopeButton());
    expect(screen.getByRole('dialog', { name: 'Was der Assistent sehen darf' })).toBeTruthy();
    expect(screen.queryByText('So kommt ein Umsatz an')).toBeNull();
    expect(control.sample).not.toHaveBeenCalled();
    expect((screen.getByRole('switch', { name: 'Kategorienamen' }) as HTMLInputElement).disabled).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(scopeButton());
  });
});

describe('scope choices', () => {
  const open = async (current: DataScope = scope) => {
    const user = userEvent.setup();
    const control = fake({ scope: current });
    render(<Harness control={control} />);
    await user.click(scopeButton());
    return { user, control };
  };

  test('rows and rules are chosen', async () => {
    const { user, control } = await open();
    await user.click(screen.getByRole('button', { name: 'Alle' }));
    expect(control.setScope).toHaveBeenLastCalledWith({ ...scope, rows: 'all' });
    await user.click(screen.getByRole('switch', { name: 'Eigene Regeln ersetzen' }));
    expect(control.setScope).toHaveBeenLastCalledWith({ ...scope, replaceRules: true });
    expect(screen.queryByRole('group', { name: 'Zeitraum' })).toBeNull();
  });

  test('the period appears with earlier bookings', async () => {
    const { user, control } = await open({ ...scope, examples: true });
    const period = within(screen.getByRole('group', { name: 'Zeitraum' }));
    expect(period.getByRole('button', { name: '12 Monate' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(period.getByRole('button', { name: '3 Monate' }));
    expect(control.setScope).toHaveBeenLastCalledWith({ ...scope, examples: true, examplesMonths: 3 });
    await user.click(period.getByRole('button', { name: 'Alle' }));
    expect(control.setScope).toHaveBeenLastCalledWith({ ...scope, examples: true, examplesMonths: null });
  });
});

describe('entries', () => {
  const show = (entries: ConversationEntry[], over: Partial<AssistantView> = {}, rest: Partial<AssistantControl> = {}) =>
    render(<Harness control={fake({ view: view({ entries, ...over }), ...rest })} />);
  const sent = (payload: string): ConversationEntry =>
    ({ type: 'sent', messageId: 'm1', tool: 'get_open_transactions', payload });

  test('a sent entry shows the unchanged payload and only present columns', () => {
    const payload = JSON.stringify({
      transactions: [{ ref: 'u1', counterparty: 'Muster AG', direction: 'out' }],
      categories: [{ id: 1, path: 'Wohnen > Strom', kind: 'expense' }],
      examples: [{ text: 'Stadtwerke', category: 'Wohnen > Strom' }],
    });
    show([sent(payload)]);
    expect(screen.getByText('1 Umsatz, frühere Buchungen und Kategorienamen übermittelt')).toBeTruthy();
    expect(document.querySelector('pre')!.textContent).toBe(payload);
    const headers = [...document.querySelectorAll('.as-sent th')].map((th) => th.textContent);
    expect(headers).toEqual(['Gegenpartei', 'Ein-/Ausgang']);
    expect(screen.getByText('Ausgang')).toBeTruthy();
    expect(screen.getByText('Stadtwerke')).toBeTruthy();
  });

  test.each(['kaputt {', 'null', '{"transactions":[null],"categories":[]}'])('a broken payload is shown as is: %s', (payload) => {
    show([sent(payload)]);
    expect(document.querySelector('pre')!.textContent).toBe(payload);
    expect(document.querySelector('.as-sent table')).toBeNull();
  });

  test.each([
    ['{"notes":[{"id":1,"text":"A","created":"2026-12-22"},{"id":2,"text":"B","created":"2026-12-22"}]}', '2 Notizen gesendet'],
    ['{"notes":[{"id":1,"text":"A","created":"2026-12-22"}]}', '1 Notiz gesendet'],
    ['{"notes":[]}', 'Keine Notizen gesendet'],
    ['{"id":1,"text":"A","created":"2026-12-22"}', 'Notiz gespeichert'],
    ['{"removed":true}', 'Notiz entfernt'],
    ['{"removed":false}', 'Keine Notiz entfernt'],
  ])('a memory payload is named and stays expandable: %s', (payload, title) => {
    show([sent(payload)]);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(de['assistant.sent.raw'])).toBeTruthy();
    expect(document.querySelector('pre')!.textContent).toBe(payload);
  });

  test.each([
    [[], '1 Umsatz und Kategorienamen übermittelt'],
    [[{ id: 1, text: '<b>A</b>' }], '1 Umsatz und Kategorienamen übermittelt · 1 Notiz'],
    [[{ id: 1, text: '<b>A</b>' }, { id: 2, text: 'B' }], '1 Umsatz und Kategorienamen übermittelt · 2 Notizen'],
  ])('notes sent with transactions are named and listed: %j', (memory, title) => {
    show([sent(JSON.stringify({ transactions: [{ ref: 'u1' }], categories: [], memory }))]);
    expect(screen.getByText(title)).toBeTruthy();
    expect([...document.querySelectorAll('.as-sent li')].map((li) => li.textContent)).toEqual(memory.map((n) => n.text));
    expect(screen.queryByText('Notizen') !== null).toBe(memory.length > 0);
    expect(document.querySelector('.as-sent b')).toBeNull();
  });

  test('discard is offered only when possible and then reads as discarded', () => {
    const reply: ConversationEntry = { type: 'reply', messageId: 'm1', text: 'Fertig', suggestionCount: 3, discarded: false };
    const discard = vi.fn();
    const { rerender } = show([reply], { discardable: ['m1'] }, { discard });
    expect(screen.getByText('3 Vorschläge stehen in der Prüfung. Gebucht ist noch nichts.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Vorschläge verwerfen' }));
    expect(discard).toHaveBeenCalledWith('m1');
    rerender(<Harness control={fake({ view: view({ entries: [{ ...reply, discarded: true }] }) })} />);
    expect(screen.getByText('Verworfen')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Vorschläge verwerfen' })).toBeNull();
  });
});

describe('cache window', () => {
  const now = new Date('2026-01-01T12:00:00Z');
  const expiring = (minutes: number, over: Partial<AssistantStatus> = {}) =>
    fake({ view: view({ status: { ...status, cacheExpiresAt: new Date(now.getTime() + minutes * 60_000).toISOString(), ...over } }) });
  const advance = (minutes: number) => act(async () => { vi.advanceTimersByTime(minutes * 60_000); });
  const start = () => { vi.useFakeTimers(); vi.setSystemTime(now); };

  test('counts down, warns from 10 minutes and after the end; new activity resets', async () => {
    start();
    const { rerender } = render(<Harness control={expiring(12)} />);
    expect(screen.getByText(/Cache noch 12 Min\./)).toBeTruthy();
    expect(screen.queryByText(/Der Cache/)).toBeNull();
    await advance(2);
    expect(screen.getByText(/Der Cache läuft in 10 Minuten ab/)).toBeTruthy();
    await advance(9);
    expect(screen.getByText(/Der Cache läuft in 1 Minute ab/)).toBeTruthy();
    await advance(1);
    expect(screen.getByText(de['assistant.cache.expired'])).toBeTruthy();
    expect(screen.queryByText(/Cache noch/)).toBeNull();
    rerender(<Harness control={expiring(72)} />);
    expect(screen.getByText(/Cache noch 60 Min\./)).toBeTruthy();
    expect(screen.queryByText(/Der Cache/)).toBeNull();
  });

  test('keeping the cache warm drops the warning; null shows nothing', () => {
    start();
    const { rerender } = render(<Harness control={expiring(5, { keepCacheWarm: true })} />);
    expect(screen.getByText(/Cache noch 5 Min\./)).toBeTruthy();
    expect(screen.queryByText(/Der Cache/)).toBeNull();
    rerender(<Harness control={fake()} />);
    expect(screen.queryByText(/Cache/)).toBeNull();
  });
});

test('assistant texts address nobody', () => {
  const pairs = [[de, /(?<![\p{L}])(wir|du)(?![\p{L}])/iu], [en, /(?<![\p{L}])(we|you)(?![\p{L}])/iu]] as const;
  for (const [catalog, word] of pairs) {
    const texts = Object.entries(catalog).filter(([key]) => key.startsWith('assistant.'));
    expect(texts.length).toBeGreaterThan(50);
    expect(texts.filter(([, text]) => word.test(text))).toEqual([]);
  }
});

describe('memory', () => {
  const entries: ConversationEntry[] = [{ type: 'remembered', noteId: 3, text: '<b>Sport</b> unter Freizeit' }];
  const notes = [{ id: 3, text: '<b>Sport</b> unter Freizeit', created: '2026-12-22' }];

  test('a remembered entry can be undone and then shows as removed', () => {
    const control = fake({ view: view({ entries, memory: notes }) });
    const { rerender } = render(<Harness control={control} />);
    expect(screen.getByText('Gemerkt: <b>Sport</b> unter Freizeit')).toBeTruthy();
    expect(document.querySelector('.as-log b')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    expect(control.forget).toHaveBeenCalledWith(3);
    rerender(<Harness control={fake({ view: view({ entries, memory: [] }) })} />);
    expect(screen.getByText('Entfernt')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
  });

  test('dollar patterns in a note stay as written', () => {
    const literal: ConversationEntry[] = [{ type: 'remembered', noteId: 3, text: 'A $& B $$' }];
    render(<Harness control={fake({ view: view({ entries: literal }) })} />);
    expect(screen.getByText('Gemerkt: A $& B $$')).toBeTruthy();
  });

  test('the switch in the scope popover saves memory', () => {
    const control = fake();
    render(<Harness control={control} />);
    fireEvent.click(scopeButton());
    fireEvent.click(screen.getByRole('switch', { name: 'Notizen verwenden' }));
    expect(control.setScope).toHaveBeenLastCalledWith({ ...scope, memory: false });
  });
});
