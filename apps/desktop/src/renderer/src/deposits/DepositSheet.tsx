import { useEffect, useMemo, useRef, useState } from 'react';
import type { Account, BookingShare, CategoryNode, Deposit, DepositDetail, DepositRole, LinkCandidate } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { DepositsApi } from '../api/deposits';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { CloseDialog } from './CloseDialog';
import { DeleteDialog } from './DeleteDialog';
import { DepositBookings } from './DepositBookings';
import { DepositFacts } from './DepositFacts';
import { DepositStands } from './DepositStands';
import { LinkDialog } from './LinkDialog';
import { monthLabel } from './format';
import { SplitDialog } from './SplitDialog';
import { VirtualBookingDialog } from './VirtualBookingDialog';
import { type DepositForm, emptyForm, nextName } from './formModel';
import { useDetail } from './useDetail';
import { useSheet } from './useSheet';

export interface DepositSheetProps {
  /** Die gewählte Festgeld-Id; null, wenn das Blatt zu ist. */
  selected: number | null;
  api: DepositsApi;
  /** Der angezeigte Monat. */
  month: string;
  /** Heute als „YYYY-MM-DD“, vom Bericht. */
  today: string;
  /** Zählt nach jedem Schritt hoch; die Einzelheiten werden dann neu geholt. */
  revision: number;
  /** Namen aller Festgelder im Bericht, für „Name 2“ beim Neuanlegen. */
  names: readonly string[];
  /** Kontonamen nach Konto-Id, für die Buchungen. */
  accountNames: ReadonlyMap<number, string>;
  /** Alle Festgelder im Bericht, für die Anteile einer Buchung. */
  deposits: { id: number; name: string }[];
  /** Alle Konten, für den Dialog „Buchung verknüpfen“. */
  accounts: Account[];
  onClose(): void;
  /** Führt einen Schritt aus und meldet ihn; wirft bei Ablehnung. */
  commit(step: () => Promise<unknown>, text?: string): Promise<void>;
  onEdit(deposit: Deposit): void;
  onRenew(initial: DepositForm): void;
  loadCategories(): Promise<CategoryNode[]>;
  /** Das Festgeld ist jetzt ein Tagesgeldkonto; das Blatt wechselt dorthin. */
  onConverted(bankAccountId: number): void;
}

/** Ein Festgeld im Seitenblatt: Vertrag, Ende, Stände und Löschen. Dialoge liegen außerhalb der Leiste. */
export function DepositSheet({ selected, api, month, today, revision, names, accountNames, deposits, accounts, onClose, commit, onEdit, onRenew, loadCategories, onConverted }: DepositSheetProps) {
  useLocale();
  const { id, open, asideRef, dismiss } = useSheet(selected, onClose);

  // Der Fehler gehört zu einem Festgeld; ein anderes Festgeld zeigt ihn nicht.
  const [failure, setFailure] = useState<{ id: number; text: string } | null>(null);
  // Beim Monatswechsel und beim Schließen (auch beim erneuten Öffnen) ist eine alte Meldung hinfällig.
  useEffect(() => {
    setFailure(null);
  }, [month, selected]);
  const [ending, setEnding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [virtual, setVirtual] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [splitting, setSplitting] = useState(false);
  // Läuft gerade ein Schritt? Dann werden weitere Klicks verworfen (kein Doppelklick).
  const busy = useRef(false);

  const detail = useDetail<DepositDetail | null>(
    () => (id === null
      ? Promise.resolve(null)
      : api.detail(id, month).catch((err: unknown) => {
        // Die Festgeld-Id gibt es nicht mehr (etwa nach Rückgängig): das Blatt schließt still.
        if ((err as { code?: unknown } | null)?.code === 'not_found') onClose();
        throw err;
      })),
    [id, month, revision],
    id,
  );

  /** Ein Schritt mit Sperre gegen Doppelklick; die Fehler reicht er weiter. */
  const step = async (action: () => Promise<unknown>, text?: string): Promise<void> => {
    busy.current = true;
    try {
      await commit(action, text);
    } finally {
      busy.current = false;
    }
  };

  /** Führt einen Schritt aus; Fehler stehen oben im Blatt. Solange ein Schritt läuft, wird nichts Weiteres gestartet. */
  const run = async (action: () => Promise<unknown>, text?: string): Promise<boolean> => {
    if (busy.current || id === null) return false;
    setFailure(null);
    try {
      await step(action, text);
      return true;
    } catch (err) {
      setFailure({ id, text: errorText(err) });
      return false;
    }
  };

  const d = detail.data;
  const deposit = d?.deposit;
  const repayments = d === null || d === undefined ? [] : d.bookings.filter((b) => b.role === 'repayment');
  const repaid = repayments.length > 0;
  const repaidCents = repayments.reduce((sum, b) => sum + b.cents, 0);
  const endDate = d?.closeDate ?? repayments.reduce<string | null>((latest, b) => (latest === null || b.date > latest ? b.date : latest), null);
  const closedOn = deposit?.closedOn ?? null;
  const shownError = (failure !== null && failure.id === id ? failure.text : null) ?? (open ? detail.error : null);

  const update = (closedOn: string | null, text: string) => {
    if (deposit === undefined) return;
    void run(() => api.update(deposit.id, { name: deposit.name, terms: deposit.terms, closedOn }), text);
  };

  const renew = () => {
    if (deposit === undefined) return;
    onRenew({
      ...emptyForm(today),
      name: nextName(deposit.name, names),
      amount: formatCents(repaidCents),
      start: endDate ?? today,
    });
  };

  /** Aus der Rückfrage; Fehler gehen an den Dialog, der sie zeigt. */
  const remove = async () => {
    if (deposit === undefined || busy.current) return;
    await step(() => api.remove(deposit.id), t('deposits.toast.deleted'));
    setDeleting(false);
    onClose();
  };

  const depositNames = useMemo(() => new Map(deposits.map((d) => [d.id, d.name])), [deposits]);

  /** Vorschlag mit Anteilen: die Anteile ersetzen alle Verknüpfungen, Anteile anderer Festgelder bleiben. */
  const link = (candidate: LinkCandidate, role: DepositRole, shares?: BookingShare[]) => {
    if (deposit === undefined) return;
    if (shares !== undefined) {
      const others = candidate.shares
        .filter((c) => !shares.some((s) => s.depositId === c.depositId))
        .map(({ depositId, role: r, cents }) => ({ depositId, role: r, cents }));
      void run(() => api.shareBooking(candidate.transactionId, [...shares, ...others]), t('deposits.toast.shared'));
      return;
    }
    void run(() => api.link(deposit.id, candidate.transactionId, role), t(`deposits.toast.linked.${role}`));
  };

  /** Verknüpft aus dem Dialog; Fehler gehen zurück an den Dialog, der sie zeigt. */
  const linkPicked = async (candidate: LinkCandidate, role: DepositRole): Promise<void> => {
    if (deposit === undefined || busy.current) throw new Error('a deposit step is running');
    await step(() => api.link(deposit.id, candidate.transactionId, role), t(`deposits.toast.linked.${role}`));
  };

  /** Verteilt aus dem Dialog; Fehler gehen zurück an den Dialog, der sie zeigt. */
  const sharePicked = async (transactionId: number, shares: BookingShare[]): Promise<void> => {
    if (deposit === undefined || busy.current) throw new Error('a deposit step is running');
    await step(() => api.shareBooking(transactionId, shares), t('deposits.toast.shared'));
  };

  const unlink = (transactionId: number) => {
    if (deposit === undefined) return;
    void run(() => api.unlink(deposit.id, transactionId), t('deposits.toast.unlinked'));
  };

  const toSavings = async () => {
    if (deposit === undefined) return;
    let bankAccountId: number | null = null;
    const done = await run(async () => {
      bankAccountId = (await api.toSavings(deposit.id, month)).id;
    }, t('deposits.toast.toSavings'));
    if (done && bankAccountId !== null) onConverted(bankAccountId);
  };

  return (
    <>
      <aside
        ref={asideRef}
        className={`dep-sheet${open ? ' on' : ''}`}
        aria-label={t('deposits.sheet')}
        {...(open ? {} : ({ inert: '' } as object))}
      >
        <header className="dep-sheet-head">
          <div className="dep-sheet-title">
            <h2 title={deposit?.name ?? undefined}>{deposit?.name ?? ''}</h2>
            <span className="dep-sub">{`${t('deposits.fixed')} · ${monthLabel(month)}`}</span>
          </div>
          <button
            type="button"
            className="btn ghost icon-only dep-sheet-close"
            aria-label={t('deposits.close')}
            title={t('deposits.close')}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="dep-sheet-body">
          {shownError !== null && <p className="dep-alert" role="alert">{shownError}</p>}
          {d !== null && deposit !== undefined && (
            <>
              <div className="dep-sheet-stand num">{formatEuro(d.stand.cents)}</div>
              <div className="dep-sheet-pills">
                {repaid && <span className="dep-pill dep-pill-ok"><Icon name="check" />{t('deposits.repaid')}</span>}
                {!repaid && closedOn !== null && <span className="dep-pill">{t('deposits.ended')}</span>}
                {!repaid && closedOn === null && d.due && <span className="dep-pill dep-pill-warn">{t('deposits.due')}</span>}
              </div>

              <section className="dep-sheet-sec">
                {deposit.terms !== null ? (
                  <>
                    <div className="dep-sheet-sechead">
                      <h3>{t('deposits.contract')}</h3>
                      <button type="button" className="btn" onClick={() => onEdit(deposit)}>{t('deposits.edit')}</button>
                    </div>
                    <DepositFacts
                      terms={deposit.terms}
                      ended={d.closeDate !== null}
                      maturity={d.maturity}
                      today={today}
                      totalInterestCents={d.totalInterestCents}
                    />
                  </>
                ) : (
                  <button type="button" className="btn primary" onClick={() => onEdit(deposit)}>{t('deposits.addTerms')}</button>
                )}
              </section>

              <section className="dep-sheet-sec">
                <DepositBookings
                  key={deposit.id}
                  onVirtual={() => setVirtual(true)}
                  bookings={d.bookings}
                  suggestions={d.suggestions}
                  accountNames={accountNames}
                  depositNames={depositNames}
                  onLink={link}
                  onOther={() => setPicking(true)}
                  onUnlink={unlink}
                />
              </section>

              <section className="dep-sheet-sec">
                <DepositStands
                  months={d.months}
                  onSave={(m, input) => commit(
                    () => api.setStand(deposit.id, m, input),
                    input.trim() === '' ? t('deposits.toast.computed') : t('deposits.toast.stand'),
                  )}
                />
              </section>

              <section className="dep-sheet-sec dep-sheet-manage">
                <div className="dep-actions-row">
                  {repaid && (
                    <button type="button" className="btn with-icon" onClick={renew}>
                      <Icon name="plus" />{t('deposits.renew')}
                    </button>
                  )}
                  {!repaid && closedOn === null && (
                    <button type="button" className="btn with-icon" onClick={() => setEnding(true)}><Icon name="stop" />{t('deposits.markEnded')}</button>
                  )}
                  {closedOn !== null && (
                    <button type="button" className="btn" onClick={() => update(null, t('deposits.toast.reopened'))}>{t('deposits.reopen')}</button>
                  )}
                  {deposit.terms === null && closedOn === null && (
                    <button type="button" className="btn with-icon" onClick={() => void toSavings()}><Icon name="wallet" />{t('deposits.toSavings')}</button>
                  )}
                  <button type="button" className="btn with-icon" onClick={() => setSplitting(true)}><Icon name="split" />{t('deposits.split')}</button>
                </div>
                {deposit.terms === null && closedOn === null && <p className="dep-sub">{t('deposits.toSavingsNote')}</p>}
              </section>

              <section className="dep-sheet-sec dep-sheet-delete">
                <button type="button" className="btn danger dep-danger with-icon" onClick={() => setDeleting(true)}>
                  <Icon name="trash" />{t('deposits.delete')}
                </button>
                <p className="dep-sub">{t('deposits.deleteNote')}</p>
              </section>
            </>
          )}
        </div>
      </aside>

      {deleting && deposit !== undefined && (
        <DeleteDialog name={deposit.name} onDelete={remove} onClose={() => setDeleting(false)} />
      )}

      {virtual && deposit !== undefined && (
        <VirtualBookingDialog
          deposit={deposit}
          accounts={accounts}
          today={today}
          loadCategories={loadCategories}
          onBook={async (input) => {
            if (busy.current) throw new Error('a deposit step is running');
            await step(() => api.virtualOpening(deposit.id, input), t('deposits.toast.virtual'));
          }}
          onClose={() => setVirtual(false)}
        />
      )}

      {picking && deposit !== undefined && (
        <LinkDialog
          api={api}
          deposit={deposit}
          deposits={deposits}
          accounts={accounts}
          onLink={linkPicked}
          onShare={sharePicked}
          onClose={() => setPicking(false)}
        />
      )}

      {splitting && deposit !== undefined && (
        <SplitDialog
          api={api}
          deposit={deposit}
          month={month}
          standCents={d?.stand.cents ?? 0}
          today={today}
          names={names}
          onSplit={async (input) => {
            if (busy.current) throw new Error('a deposit step is running');
            await step(() => api.split(deposit.id, input), t('deposits.toast.split'));
            setSplitting(false);
            onClose();
          }}
          onClose={() => setSplitting(false)}
        />
      )}

      {ending && d !== null && deposit !== undefined && (
        <CloseDialog
          defaultDate={d.maturity !== null && d.maturity <= today ? d.maturity : today}
          onClose={() => setEnding(false)}
          onSave={async (date) => {
            await commit(
              () => api.update(deposit.id, { name: deposit.name, terms: deposit.terms, closedOn: date }),
              t('deposits.toast.ended'),
            );
            setEnding(false);
          }}
        />
      )}
    </>
  );
}
