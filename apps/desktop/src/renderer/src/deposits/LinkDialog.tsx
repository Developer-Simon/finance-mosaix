import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Account, BookingShare, Deposit, DepositRole, LinkCandidate } from '@mosaix/core';
import type { DepositsApi } from '../api/deposits';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { Modal } from '../ui/Modal';
import { type Choice, Segmented } from '../ui/Segmented';
import { formatDate } from './format';
import { defaultRole } from './formModel';
import { ShareFields, type ShareRow, planShares, shareText } from './ShareFields';

/** Wie viele Treffer die Suche liefert; steht auch in der Kernfunktion. */
const LIMIT = 50;
/** Nach dem letzten Tastendruck wartet die Suche so lange. */
const DEBOUNCE_MS = 200;

const ROLES: DepositRole[] = ['open', 'interest', 'repayment'];

export interface LinkDialogProps {
  api: DepositsApi;
  deposit: Deposit;
  /** Alle Festgelder, für die Betragsfelder beim Verteilen. */
  deposits: { id: number; name: string }[];
  accounts: Account[];
  /** Verknüpft die Buchung; wirft bei Ablehnung, dann bleibt der Dialog offen und zeigt die Meldung. */
  onLink(candidate: LinkCandidate, role: DepositRole): Promise<void>;
  /** Verteilt die Buchung auf die Anteile; ersetzt alle Verknüpfungen der Buchung. */
  onShare(transactionId: number, shares: BookingShare[]): Promise<void>;
  onClose(): void;
}

/** Dialog „Buchung verknüpfen“: neueste unverknüpfte Buchungen, Suche nach Text oder Betrag, Rolle wählen. */
export function LinkDialog({ api, deposit, deposits, accounts, onLink, onShare, onClose }: LinkDialogProps) {
  useLocale();
  const [query, setQuery] = useState('');
  // null, solange die erste Antwort fehlt; danach die Treffer der letzten Suche.
  const [rows, setRows] = useState<LinkCandidate[] | null>(null);
  const [picked, setPicked] = useState<LinkCandidate | null>(null);
  const [role, setRole] = useState<DepositRole>('repayment');
  const [error, setError] = useState<string | null>(null);
  // Verteilen statt ganz verknüpfen: die Beträge je Festgeld als Text.
  const [sharing, setSharing] = useState(false);
  const [shareTexts, setShareTexts] = useState<Record<number, string>>({});
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  // Jede Suche bekommt eine Nummer; nur die Antwort der neuesten Suche wird angezeigt.
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);

  const search = useCallback((q: string) => {
    seq.current += 1;
    const mine = seq.current;
    api.candidates(q).then(
      (found) => {
        if (mine !== seq.current) return;
        setRows(found);
        setError(null);
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setError(errorText(err));
      },
    );
  }, [api]);

  // Beim Öffnen die neuesten Buchungen; danach sucht das Tippen mit Verzögerung.
  useEffect(() => {
    search('');
    return () => {
      seq.current += 1;
      clearTimeout(timer.current);
    };
  }, [search]);

  const onQuery = (value: string) => {
    setQuery(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => search(value), DEBOUNCE_MS);
  };

  const choose = (candidate: LinkCandidate) => {
    setPicked(candidate);
    setRole(defaultRole(candidate.cents, candidate.date, deposit.terms));
    setSharing(false);
  };

  // Vorbelegung: vorhandene Anteile, sonst beim aktuellen Festgeld der offene Rest.
  const startSharing = (candidate: LinkCandidate) => {
    const texts: Record<number, string> = {};
    for (const d of deposits) {
      const existing = candidate.shares.find((s) => s.depositId === d.id);
      const cents = existing !== undefined ? existing.cents : d.id === deposit.id ? candidate.openCents : 0;
      texts[d.id] = shareText(cents);
    }
    setShareTexts(texts);
    setSharing(true);
  };

  const shareRows: ShareRow[] = deposits.map((d) => ({ depositId: d.id, name: d.name, role, text: shareTexts[d.id] ?? '' }));
  const plan = picked === null ? null : planShares(
    shareRows,
    picked.shares.filter((s) => !deposits.some((d) => d.id === s.depositId)).map(({ depositId, role: r, cents }) => ({ depositId, role: r, cents })),
    picked.cents,
  );

  const submit = async () => {
    if (picked === null || pending.current) return;
    if (sharing && (plan === null || !plan.ok)) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      if (sharing && plan !== null) await onShare(picked.transactionId, plan.shares);
      else await onLink(picked, role);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const roleChoices: Choice<DepositRole>[] = ROLES.map((r) => ({ value: r, label: t(`deposits.role.${r}`) }));

  return (
    <Modal open onClose={onClose} label={t('deposits.pick.title')} className="dep-dialog">
      <DialogHead icon="link" title={t('deposits.pick.title')} />
      <div className="dep-form">
        <label className="wide">
          {t('deposits.pick.search')}
          <input
            type="search"
            aria-label={t('deposits.pick.search')}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter verknüpft nichts; die Auswahl geschieht mit der Maus, den Pfeiltasten oder „Verknüpfen“.
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
        </label>

        <fieldset className="wide dep-pick-list">
          <legend>{t('deposits.pick.results')}</legend>
          {rows !== null && rows.length === 0 && <p className="dep-sub">{t('deposits.pick.none')}</p>}
          {(rows ?? []).map((c) => (
            <label key={c.transactionId} className="dep-pick-row">
              <input
                type="radio"
                name="booking"
                checked={picked?.transactionId === c.transactionId}
                onChange={() => choose(c)}
              />
              <span>
                {c.text}
                <br />
                <span className="dep-sub">{`${formatDate(c.date)} · ${accountNames.get(c.accountId) ?? ''}`}</span>
                {c.openCents !== c.cents && (
                  <>
                    <br />
                    <span className="dep-sub">{t('deposits.share.partly', { open: formatEuro(c.openCents), total: formatEuro(c.cents) })}</span>
                  </>
                )}
              </span>
              <b className="num">{formatEuro(c.cents)}</b>
            </label>
          ))}
        </fieldset>
        {rows !== null && rows.length === LIMIT && <p className="wide dep-sub">{t('deposits.pick.limit')}</p>}

        {picked !== null && (
          <div className="wide">
            <Segmented<DepositRole> label={t('deposits.pick.role')} value={role} choices={roleChoices} onChange={setRole} />
            {role === 'repayment' && (
              <p className="dep-sub">{t('deposits.pick.ends', { date: formatDate(picked.date) })}</p>
            )}
            {!sharing && (
              <button type="button" className="btn" onClick={() => startSharing(picked)}>{t('deposits.share.button')}</button>
            )}
          </div>
        )}

        {picked !== null && sharing && plan !== null && (
          <ShareFields
            rows={shareRows}
            open={plan.open}
            onChange={(id, text) => setShareTexts((cur) => ({ ...cur, [id]: text }))}
          />
        )}

        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button
            type="button"
            className="btn primary"
            disabled={picked === null || busy || (sharing && (plan === null || !plan.ok))}
            onClick={() => void submit()}
          >
            {sharing ? t('common.save') : t('deposits.link')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
