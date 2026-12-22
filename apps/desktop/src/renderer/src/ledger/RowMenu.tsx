import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CombineBlock, LedgerOp, SeparateState, Transaction } from '@mosaix/core';
import { t, useLocale, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';
import { MonthGrid } from '../shell/MonthGrid';
import { Popover, useDismiss } from '../ui/Popover';
import { deleteOps, duplicateOps, moveToMonthOp } from './rowActions';

const EDGE = 8;

interface Point { x: number; y: number }

/**
 * Kontextmenü zur Zeile (bzw. Markierung). Wächst aus dem Klickpunkt; weicht am Fensterrand nach links oben aus.
 * Jede Aktion ergibt genau einen `onOps`-Aufruf, also einen Undo-Schritt.
 */
export function RowMenu({ at, targets, month, check, onSplit, onOps, onCombine, onSeparate, onClose }: {
  at: Point | null;
  targets: Transaction[];
  month: string;
  check(ids: number[]): Promise<{ combine: CombineBlock | null; separate: SeparateState }>;
  onSplit(tx: Transaction): void;
  onOps(ops: LedgerOp[]): void;
  onCombine(txs: Transaction[]): void;
  onSeparate(tx: Transaction): void;
  onClose(): void;
}) {
  useLocale();
  const [view, setView] = useState<'items' | 'move'>('items');
  const [pos, setPos] = useState<Point | null>(null);
  const [answer, setAnswer] = useState<{ combine: CombineBlock | null; separate: SeparateState } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // Aktuelle Prüfung und Ziele; der Öffnen-Effekt liest sie, ohne bei jedem Render neu zu fragen.
  const checkRef = useRef({ check, ids: targets.map((tx) => tx.id) });
  checkRef.current = { check, ids: targets.map((tx) => tx.id) };
  // Fokus vor dem Öffnen; kommt beim Schließen per Escape oder Aktion dorthin zurück.
  const opener = useRef<HTMLElement | null>(null);
  // Welcher Öffnen-Vorgang den ersten Eintrag bereits fokussiert hat.
  const focusedFor = useRef<object | null>(null);
  const open = at !== null;
  const single = targets.length === 1 ? targets[0] : undefined;
  const combineOk = answer !== null && answer.combine === null;
  const separateShown = single !== undefined && answer !== null && answer.separate !== 'hidden';
  const separateOk = answer?.separate === 'ready';

  const restoreFocus = useCallback(() => opener.current?.focus?.(), []);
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
    let live = true;
    const { check: ask, ids } = checkRef.current;
    ask(ids).then(
      (res) => {
        if (live) setAnswer(res);
      },
      () => {
        // Fehler: „Zusammenrechnen“ bleibt gesperrt, „Trennen“ fehlt.
      },
    );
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
  }, [at, view, answer]);

  // Pfeiltasten bewegen den Fokus durch die aktiven Einträge.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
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
              className="menu-item"
              onClick={() => {
                onOps(duplicateOps(targets));
                restoreFocus();
                onClose();
              }}
            >
              <Icon name="duplicate" />{t('ledger.menu.duplicate')}
            </button>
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
