import { useEffect, useMemo, useRef, useState } from 'react';
import type { Account, CategoryNode, Deposit, VirtualOpeningInput } from '@mosaix/core';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';

export interface VirtualBookingDialogProps {
  deposit: Deposit;
  accounts: Account[];
  /** Heute als „YYYY-MM-DD“, für ein Festgeld ohne Vertragsdaten. */
  today: string;
  loadCategories(): Promise<CategoryNode[]>;
  /** Wirft bei Ablehnung; der Dialog bleibt dann offen und zeigt die Meldung. */
  onBook(input: VirtualOpeningInput): Promise<void>;
  onClose(): void;
}

/** Cent eines Betrags, sonst null; die Prüfung mit Meldung macht der Kern. */
function centsOf(text: string): number | null {
  try {
    const { cents } = parseAmountInput(text.trim());
    return cents > 0 ? cents : null;
  } catch {
    return null;
  }
}

/** Die Unterkategorie mit diesem Namen, sonst die erste der Art. */
function preferred(tree: CategoryNode[], kind: CategoryNode['kind'], name: string): number | null {
  const leaves = tree.flatMap((c) => c.children);
  return (leaves.find((c) => c.kind === kind && c.name === name) ?? leaves.find((c) => c.kind === kind))?.id ?? null;
}

/** Anlage mit Geld, das nie auf einem Konto ankommt: eine Einnahme und dagegen die Anlage. */
export function VirtualBookingDialog({ deposit, accounts, today, loadCategories, onBook, onClose }: VirtualBookingDialogProps) {
  useLocale();
  const open = accounts.filter((a) => !a.archived);
  const [date, setDate] = useState(deposit.terms?.start ?? today);
  const [amount, setAmount] = useState(deposit.terms === null ? '' : formatCents(deposit.terms.principalCents || (deposit.terms.saving?.cents ?? 0)));
  const [text, setText] = useState(() => t('deposits.virtual.defaultText', { name: deposit.name }));
  const [accountId, setAccountId] = useState(open[0]?.id ?? 0);
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [income, setIncome] = useState<number | null>(null);
  const [invest, setInvest] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);

  // Nur beim Öffnen; die Ladefunktion darf sich danach ändern, ohne die Wahl zu überschreiben.
  const load = useRef(loadCategories);
  useEffect(() => {
    load.current().then(
      (next) => {
        setTree(next);
        setIncome(preferred(next, 'income', 'Einnahmen'));
        setInvest(preferred(next, 'saving', 'Long-Pos'));
      },
      (err: unknown) => setError(errorText(err)),
    );
  }, []);

  const choices = useMemo<MenuChoice<number>[]>(() => tree.flatMap((main) => [
    { value: main.id, label: main.name },
    ...main.children.map((c) => ({ value: c.id, label: c.name, indent: true })),
  ]), [tree]);
  const nameOf = (id: number | null) => choices.find((c) => c.value === id)?.label ?? '–';

  const cents = centsOf(amount);
  const valid = cents !== null && date !== '' && accountId !== 0 && income !== null && invest !== null;

  const submit = async () => {
    if (!valid || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onBook({ date, amount, accountId, text, incomeCategoryId: income, investCategoryId: invest });
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const title = t('deposits.virtual.title');
  return (
    <Modal open onClose={onClose} label={title} className="dep-dialog">
      <DialogHead icon="plus" title={title} subtitle={t('deposits.virtual.subtitle')} />
      <form
        className="dep-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          {t('deposits.virtual.date')}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          {t('deposits.virtual.amount')}
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </label>
        <label className="wide">
          {t('deposits.virtual.text')}
          <input value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <SelectMenu<number>
          className="stacked wide"
          label={t('deposits.virtual.account')}
          value={accountId}
          choices={open.map((a) => ({ value: a.id, label: a.name }))}
          onChange={setAccountId}
        />
        <SelectMenu<number> className="stacked" label={t('deposits.virtual.income')} value={income ?? 0} choices={choices} onChange={setIncome} />
        <SelectMenu<number> className="stacked" label={t('deposits.virtual.invest')} value={invest ?? 0} choices={choices} onChange={setInvest} />

        <div className="wide dep-pair num">
          <div><span>{nameOf(income)}</span><b>{cents === null ? '–' : `+${formatEuro(cents)}`}</b></div>
          <div><span>{nameOf(invest)}</span><b>{cents === null ? '–' : formatEuro(-cents)}</b></div>
          <p className="dep-sub">{t('deposits.virtual.neutral')}</p>
        </div>

        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={!valid || busy}>{t('deposits.virtual.book')}</button>
        </div>
      </form>
    </Modal>
  );
}
