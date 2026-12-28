import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CombineBlock, InterestChoice, InterestMark, LedgerOp, SeparateState, Transaction } from '@mosaix/core';
import { t, useLocale, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';
import { MonthGrid } from '../shell/MonthGrid';
import { Popover, useDismiss } from '../ui/Popover';
import { deleteOps, duplicateOps, moveToMonthOp } from './rowActions';

const EDGE = 8;

interface Point { x: number; y: number }

/** Eintrag der Zinswahl: ein Auswahlpunkt, der die aktuelle Wahl markiert. */
function InterestItem({ checked, label, onPick }: { checked: boolean; label: string; onPick(): void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={checked} className="menu-item" onClick={onPick}>
      <span className="tick" aria-hidden="true">{checked && <Icon name="check" />}</span>
      {label}
    </button>
  );
}

/**
 * Kontextmenü zur Zeile (bzw. Markierung). Wächst aus dem Klickpunkt; weicht am Fensterrand nach links oben aus.
 * Jede Aktion ergibt genau einen `onOps`-Aufruf, also einen Undo-Schritt.
 */
export function RowMenu({ at, targets, month, check, interestChoice, onSplit, onOps, onCombine, onSeparate, onMergeDuplicate, onInterest, onClose }: {
  at: Point | null;
  targets: Transaction[];
  month: string;
  check(ids: number[]): Promise<{ combine: CombineBlock | null; separate: SeparateState }>;
  /** Als wessen Zins sich die Buchung zuordnen lässt; fehlt er, erscheint der Eintrag nicht. */
  interestChoice?(id: number): Promise<InterestChoice>;
  onSplit(tx: Transaction): void;
  onOps(ops: LedgerOp[]): void;
  onCombine(txs: Transaction[]): void;
  onSeparate(tx: Transaction): void;
  onMergeDuplicate(txs: Transaction[]): void;
  /** Ordnet die Buchung einem Konto zu (Id), markiert sie als „kein Zins“ (`'none'`) oder stellt die Automatik her (`null`). */
  onInterest?(id: number, mark: InterestMark): void;
  onClose(): void;
}) {
  useLocale();
  const [view, setView] = useState<'items' | 'move' | 'interest'>('items');
  const [pos, setPos] = useState<Point | null>(null);
  const [answer, setAnswer] = useState<{ combine: CombineBlock | null; separate: SeparateState } | null>(null);
  // Die Antwort zur Zinszuordnung; nur bei genau einer Zeile gefragt.
  const [interest, setInterest] = useState<InterestChoice | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // Aktuelle Prüfung und Ziele; der Öffnen-Effekt liest sie, ohne bei jedem Render neu zu fragen.
  const checkRef = useRef({ check, interestChoice, ids: targets.map((tx) => tx.id) });
  checkRef.current = { check, interestChoice, ids: targets.map((tx) => tx.id) };
  // Fokus vor dem Öffnen; kommt beim Schließen per Escape oder Aktion dorthin zurück.
  const opener = useRef<HTMLElement | null>(null);
  // Welcher Öffnen-Vorgang den ersten Eintrag bereits fokussiert hat.
  const focusedFor = useRef<object | null>(null);
  const open = at !== null;
  const single = targets.length === 1 ? targets[0] : undefined;
  const combineOk = answer !== null && answer.combine === null;
  const separateShown = single !== undefined && answer !== null && answer.separate !== 'hidden';
  const separateOk = answer?.separate === 'ready';
  const interestShown = single !== undefined && interest !== null && interest.allowed && onInterest !== undefined;

  const restoreFocus = useCallback(() => opener.current?.focus?.(), []);
  // Eine Zinswahl schließt das Menü wie jede andere Aktion und gibt den Fokus zurück.
  const pickInterest = (id: number, mark: InterestMark) => {
    onInterest?.(id, mark);
    restoreFocus();
    onClose();
  };
  // Escape (byKey) gibt den Fokus zurück, ein Klick außerhalb nicht: dort hat der Nutzer schon woanders hingeklickt.
  const close = useCallback((byKey: boolean) => {
    if (byKey) restoreFocus();
    onClose();
  }, [onClose, restoreFocus]);
  useDismiss(open, ref, close);

  // Jeder Öffnen-Vorgang beginnt mit den Einträgen, nicht mit dem Monatsraster.
  useEffect(() => {
    if (at === null) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setView('items');
  }, [at]);

  // Einmal pro Öffnen prüfen. Eine Antwort nach dem Schließen (oder nach einem neuen Öffnen) wird verworfen.
  useEffect(() => {
    if (at === null) return;
    setAnswer(null);
    setInterest(null);
    let live = true;
    const { check: ask, interestChoice: askInterest, ids } = checkRef.current;
    ask(ids).then(
      (res) => {
        if (live) setAnswer(res);
      },
      () => {
        // Fehler: „Zusammenrechnen“ bleibt gesperrt, „Trennen“ fehlt.
      },
    );
    const single = ids.length === 1 ? ids[0] : undefined;
    if (single !== undefined && askInterest !== undefined) {
      askInterest(single).then(
        (res) => {
          if (live) setInterest(res);
        },
        () => {
          // Fehler: der Eintrag fehlt.
        },
      );
    }
    return () => {
      live = false;
    };
  }, [at]);

  // Erst nach dem Platzieren (sichtbar) fokussieren, sonst nimmt ein verstecktes Element den Fokus nicht an.
  useEffect(() => {
    if (at === null || pos === null || view !== 'items' || focusedFor.current === at) return;
    focusedFor.current = at;
    ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [at, pos, view]);

  useEffect(() => {
    if (view === 'interest') ref.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')?.focus();
  }, [view]);

  // Am Klickpunkt platzieren; bei Platzmangel rechts bzw. unten nach links bzw. oben ausweichen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || at === null) return;
    const { width, height } = el.getBoundingClientRect();
    let left = Math.min(at.x, window.innerWidth - width - EDGE);
    left = Math.max(EDGE, left);
    let top = Math.min(at.y, window.innerHeight - height - EDGE);
    top = Math.max(EDGE, top);
    setPos({ x: left, y: top });
  }, [at, view, answer, interest]);

  // Pfeiltasten bewegen den Fokus durch die aktiven Einträge.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)') ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = index === -1 ? 0 : (index + step + items.length) % items.length;
    items[next]?.focus();
  }

  return (
    <Popover
      ref={ref}
      open={open}
      role="menu"
      origin="top left"
      className="row-menu"
      style={{ position: 'fixed', left: pos?.x ?? 0, top: pos?.y ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      <div onKeyDown={onKeyDown}>
        {view === 'items' ? (
          <>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={single === undefined}
              onClick={() => {
                if (single === undefined) return;
                onClose();
                onSplit(single);
              }}
            >
              <Icon name="split" />{t('ledger.splitAction')}
            </button>
            <button
              type="button"
              role="menuitem"
              className={answer?.combine ? 'menu-item has-reason' : 'menu-item'}
              disabled={!combineOk}
              onClick={() => {
                if (!combineOk) return;
                restoreFocus();
                onClose();
                onCombine(targets);
              }}
            >
              <Icon name="combine" />
              <span className="menu-text">
                <span className="menu-label">{t('ledger.menu.combine')}</span>
                {answer?.combine ? <span className="menu-reason">{t(`combine.block.${answer.combine}` as MessageKey)}</span> : null}
              </span>
            </button>
            {separateShown && (
              <button
                type="button"
                role="menuitem"
                className={answer?.separate === 'blocked' ? 'menu-item has-reason' : 'menu-item'}
                disabled={!separateOk}
                onClick={() => {
                  if (!separateOk || single === undefined) return;
                  restoreFocus();
                  onClose();
                  onSeparate(single);
                }}
              >
                <Icon name="separate" />
                <span className="menu-text">
                  <span className="menu-label">{t('ledger.menu.separate')}</span>
                  {answer?.separate === 'blocked' ? <span className="menu-reason">{t('combine.separateBlocked')}</span> : null}
                </span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={targets.length > 2 ? 'menu-item has-reason' : 'menu-item'}
              disabled={targets.length > 2}
              onClick={() => {
                restoreFocus();
                onClose();
                onMergeDuplicate(targets);
              }}
            >
              <Icon name="merge" />
              <span className="menu-text">
                <span className="menu-label">{t('ledger.menu.mergeDuplicate')}</span>
                {targets.length > 2 ? <span className="menu-reason">{t('ledger.menu.duplicateTooMany')}</span> : null}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                onOps(duplicateOps(targets));
                restoreFocus();
                onClose();
              }}
            >
              <Icon name="duplicate" />{t('ledger.menu.duplicate')}
            </button>
            {interestShown && (
              <button type="button" role="menuitem" className="menu-item" onClick={() => setView('interest')}>
                <Icon name="link" />{t('ledger.menu.interest')}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={single === undefined}
              onClick={() => setView('move')}
            >
              <Icon name="calendar" />{t('ledger.menu.move')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="menu-item danger"
              onClick={() => {
                onOps(deleteOps(targets));
                restoreFocus();
                onClose();
              }}
            >
              <Icon name="trash" />{t('ledger.menu.delete')}
            </button>
          </>
        ) : view === 'interest' ? (
          single !== undefined && interest !== null && onInterest !== undefined && (
            <div role="group" aria-label={t('ledger.menu.interest')}>
              <button type="button" role="menuitem" className="menu-item menu-back" onClick={() => setView('items')}>
                <Icon name="chevron" />{t('ledger.interest.back')}
              </button>
              <div className="menu-sep" />
              <InterestItem checked={interest.mark === null} label={t('ledger.interest.auto')} onPick={() => pickInterest(single.id, null)} />
              <InterestItem checked={interest.mark === 'none'} label={t('ledger.interest.none')} onPick={() => pickInterest(single.id, 'none')} />
              {interest.accounts.length > 0 && <div className="menu-sep" />}
              {interest.accounts.map((account) => (
                <InterestItem
                  key={account.id}
                  checked={interest.mark === account.id}
                  label={t('ledger.interest.account', { name: account.name })}
                  onPick={() => pickInterest(single.id, account.id)}
                />
              ))}
            </div>
          )
        ) : (
          single !== undefined && (
            <MonthGrid
              month={month}
              filled={new Set()}
              autoFocus
              onPick={(picked) => {
                if (picked !== month) onOps([moveToMonthOp(single, picked)]);
                restoreFocus();
                onClose();
              }}
            />
          )
        )}
      </div>
    </Popover>
  );
}
