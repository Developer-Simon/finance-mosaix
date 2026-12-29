import { useCallback, useEffect, useRef, useState } from 'react';
import type { Security } from '@mosaix/core';
import type { PortfolioApi } from '../api/portfolio';
import { DialogHead } from '../balances/DialogHead';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { Popover, useDismiss } from '../ui/Popover';
import { Modal } from '../ui/Modal';
import { SelectMenu } from '../ui/SelectMenu';

/** Führt einen Schritt aus und meldet ihn mit „Rückgängig“, wenn ein Text kommt; wirft bei Ablehnung. */
export type Commit = (step: () => Promise<unknown>, text?: string) => Promise<void>;

export interface SecurityMenuProps {
  onEdit(): void;
  onMerge(): void;
  onDelete(): void;
}

/**
 * Menü des Wertpapiers im Kopf des Blatts. Escape schließt zuerst das Menü (und gibt den Fokus zurück),
 * danach das Blatt; die Dialoge daneben schließen sich mit ihrem eigenen Escape.
 */
export function SecurityMenu({ onEdit, onMerge, onDelete }: SecurityMenuProps) {
  useLocale();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Schließen per Escape gibt den Fokus an den Auslöser zurück, ein Klick daneben nicht.
  const close = useCallback((byKey: boolean) => {
    setOpen(false);
    if (byKey) trigger.current?.focus();
  }, []);
  useDismiss(open, wrap, close);

  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [open]);

  // Vor dem Öffnen eines Dialogs geht der Fokus auf den Auslöser, damit der Dialog ihn beim Schließen zurückgibt.
  const pick = (action: () => void) => {
    setOpen(false);
    trigger.current?.focus();
    action();
  };

  return (
    <div className="pf-menu-wrap" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t('portfolio.sheet.menu')}
      </button>
      <Popover open={open} role="menu" label={t('portfolio.sheet.menu')} className="pf-menu" origin="top right">
        <button type="button" role="menuitem" className="menu-item" onClick={() => pick(onEdit)}>
          <Icon name="edit" />{t('portfolio.edit')}
        </button>
        <button type="button" role="menuitem" className="menu-item" onClick={() => pick(onMerge)}>
          <Icon name="merge" />{t('portfolio.merge.menu')}
        </button>
        <button type="button" role="menuitem" className="menu-item danger" onClick={() => pick(onDelete)}>
          <Icon name="trash" />{t('portfolio.delete')}
        </button>
      </Popover>
    </div>
  );
}

/** Bearbeiten-Dialog des Wertpapiers: Name, ISIN und Symbol. Leere ISIN und Symbol werden gelöscht. */
export function SecurityEditDialog({ api, security, commit, onClose }: {
  api: PortfolioApi;
  security: Security;
  commit: Commit;
  onClose(): void;
}) {
  useLocale();
  const [name, setName] = useState(security.name);
  const [isin, setIsin] = useState(security.isin ?? '');
  const [symbol, setSymbol] = useState(security.symbol ?? security.excelCode ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);

  const submit = async () => {
    if (name.trim() === '' || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await commit(() => api.updateSecurity(security.id, {
        name: name.trim(),
        isin: isin.trim() === '' ? null : isin.trim(),
        symbol: symbol.trim() === '' ? null : symbol.trim(),
      }));
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('portfolio.security.edit')} className="dep-dialog">
      <DialogHead icon="edit" title={t('portfolio.security.edit')} />
      <form className="dep-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="wide">
          {t('portfolio.dlg.name')}
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          {t('portfolio.dlg.isin')}
          <input value={isin} onChange={(e) => setIsin(e.target.value)} />
        </label>
        <label>
          {t('portfolio.dlg.symbol')}
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        </label>
        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={name.trim() === '' || busy}>{t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Zusammenführen: wählt das Ziel; die Zahl der wechselnden Vorgänge steht im Text. */
export function MergeDialog({ api, id, trades, commit, onDone, onClose }: {
  api: PortfolioApi;
  id: number;
  /** Zahl der Vorgänge des Wertpapiers, die wechseln. */
  trades: number;
  commit: Commit;
  /** Nach Erfolg mit der Id des Ziels. */
  onDone(intoId: number): void;
  onClose(): void;
}) {
  useLocale();
  // null, solange kein Ziel gewählt ist; die Auswahl beginnt also leer.
  const [target, setTarget] = useState<number | null>(null);
  const [choices, setChoices] = useState<Security[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    let live = true;
    api.options().then(
      (o) => {
        if (live) setChoices(o.securities.filter((s) => s.id !== id));
      },
      (err: unknown) => {
        if (live) setError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [api, id]);

  const submit = async () => {
    if (target === null || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await commit(() => api.merge(id, target), t('portfolio.toast.merged'));
      onDone(target);
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const none = choices !== null && choices.length === 0;

  return (
    <Modal open onClose={onClose} label={t('portfolio.merge.title')} className="dep-dialog">
      <DialogHead icon="merge" title={t('portfolio.merge.title')} subtitle={t('portfolio.merge.text', { n: trades })} />
      <div className="dep-form">
        {none ? (
          <p className="wide dep-sub">{t('portfolio.merge.none')}</p>
        ) : (
          <div className="wide">
            <SelectMenu
              label={t('portfolio.merge.target')}
              value={target ?? 0}
              choices={(choices ?? []).map((s) => ({ value: s.id, label: s.name }))}
              onChange={(next) => setTarget(next)}
            />
          </div>
        )}
        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn primary" disabled={target === null || busy} onClick={() => void submit()}>
            {t('portfolio.merge.submit')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Löschen des Wertpapiers: der Text nennt die Zahl der Vorgänge und Kurse, die Buchungen bleiben. */
export function SecurityDeleteDialog({ api, id, trades, prices, commit, onDone, onClose }: {
  api: PortfolioApi;
  id: number;
  trades: number;
  prices: number;
  commit: Commit;
  onDone(): void;
  onClose(): void;
}) {
  useLocale();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const submit = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await commit(() => api.removeSecurity(id), t('portfolio.toast.removed'));
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label={t('portfolio.delete.title')} className="dep-dialog">
      <DialogHead icon="trash" title={t('portfolio.delete.title')} subtitle={t('portfolio.delete.text', { n: trades, m: prices })} />
      <div className="dep-form">
        {error !== null && <p className="wide dep-alert" role="alert">{error}</p>}
        <div className="wide dep-foot">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void submit()}>
            {t('portfolio.delete.submit')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Depot umbenennen: ein Knopf in der Zeile, danach ein Feld mit Speichern und Abbrechen. Ohne Depot gibt es keinen Knopf. */
export function RenameDepot({ api, depotId, name, commit }: {
  api: PortfolioApi;
  depotId: number;
  name: string;
  commit: Commit;
}) {
  useLocale();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setValue(name);
    setError(null);
    setEditing(true);
  };

  // Sperre gegen Doppelklick: Speichern läuft nur einmal gleichzeitig.
  const pending = useRef(false);
  const save = async () => {
    const next = value.trim();
    if (next === '' || pending.current) return;
    pending.current = true;
    setError(null);
    try {
      await commit(() => api.renameDepot(depotId, next));
      setEditing(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
    }
  };

  if (!editing) {
    return <button type="button" className="btn" onClick={start}>{t('portfolio.sheet.rename')}</button>;
  }
  return (
    <form
      className="pf-rename"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input aria-label={t('portfolio.sheet.depotName')} value={value} autoFocus onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="btn primary" disabled={value.trim() === ''}>{t('common.save')}</button>
      <button type="button" className="btn" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
      {error !== null && <p className="dep-alert" role="alert">{error}</p>}
    </form>
  );
}
