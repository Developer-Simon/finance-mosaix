import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Account, Category, CategoryKind, CategoryNode } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import { ApiError } from '../api/client';
import { ChoiceEditor, type Choice } from '../ledger/ChoiceEditor';
import { categoryPath } from '../ledger/listModel';
import { errorText, t, useLocale, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';
import { Popover } from '../ui/Popover';

const KINDS: readonly CategoryKind[] = ['income', 'expense', 'saving', 'transfer'];

const KIND_LABEL: Record<CategoryKind, MessageKey> = {
  income: 'cats.kind.income',
  expense: 'cats.kind.expense',
  saving: 'cats.kind.saving',
  transfer: 'cats.kind.transfer',
};

/** Ankerpunkt in Fensterkoordinaten; `altY` ist die Kante, an der das Menü nach oben aufklappt. */
interface Anchor { x: number; y: number; altY: number; alignRight: boolean }

const EDGE = 8;

/**
 * Schwebende Fläche am Fenster (position: fixed): wird von keinem überlaufenden Bereich abgeschnitten
 * und bleibt im sichtbaren Fenster, indem sie bei Platzmangel nach oben und nach links ausweicht.
 */
function Floating({ anchor, open, className, role, children }: {
  anchor: Anchor;
  open: boolean;
  className: string;
  role?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let left = anchor.alignRight ? anchor.x - width : anchor.x;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE));
    let top = anchor.y;
    if (top + height > window.innerHeight - EDGE) top = anchor.altY - height;
    top = Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE));
    setPos({ left, top });
  }, [anchor]);
  return (
    <Popover
      ref={ref}
      open={open}
      className={className}
      role={role}
      style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      {children}
    </Popover>
  );
}

/** Reihenfolge, in der der Schalter am Art-Icon weiterschaltet. */
function nextKind(kind: CategoryKind): CategoryKind {
  return KINDS[(KINDS.indexOf(kind) + 1) % KINDS.length]!;
}

/** Fehlertext: Belegung durch den Server, sonst die Standardmeldung. */
function failText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'category_in_use') return t('cats.inUse');
    if (err.code === 'account_in_use') return t('accounts.inUse');
    if (['duplicate_name', 'invalid_name', 'invalid_category'].includes(err.code) && err.message) return err.message;
  }
  return errorText(err);
}

/** Inline-Eingabe für Namen: Enter speichert, Esc bricht ab. */
function NameInput({ initial, placeholder, onSubmit, onCancel }: {
  initial: string;
  placeholder?: string;
  onSubmit(name: string): void;
  onCancel(): void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.select();
  }, []);
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      onSubmit(event.currentTarget.value.trim());
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  }
  return (
    <input
      ref={ref}
      type="text"
      className="cat-input"
      autoFocus
      defaultValue={initial}
      placeholder={placeholder}
      onKeyDown={onKeyDown}
    />
  );
}

/** Name als Text; Doppelklick oder Enter startet das Umbenennen. */
function EditableName({ name, onRename }: { name: string; onRename(name: string): void }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <NameInput
        initial={name}
        onCancel={() => setEditing(false)}
        onSubmit={(next) => {
          setEditing(false);
          if (next !== '' && next !== name) onRename(next);
        }}
      />
    );
  }
  return (
    <span
      className="cat-name"
      tabIndex={0}
      onDoubleClick={() => setEditing(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') setEditing(true);
      }}
    >
      {name}
    </span>
  );
}

export function CategoriesScreen({ api }: { api: LedgerApi }) {
  useLocale();
  const [tree, setTree] = useState<CategoryNode[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<number | null>(null);
  /** Position des Kontextmenüs relativ zur Zeile; null = unter dem „…“-Knopf. */
  // Bleibt nach dem Schließen stehen, damit die Fläche den Weg zurück animieren kann.
  const [menuAnchor, setMenuAnchor] = useState<(Anchor & { id: number }) | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [mergeFor, setMergeFor] = useState<{ id: number; anchor: Anchor; open: boolean } | null>(null);
  const [accountMergeFor, setAccountMergeFor] = useState<{ id: number; anchor: Anchor; open: boolean } | null>(null);
  const [addingChildOf, setAddingChildOf] = useState<number | null>(null);
  const [addingTop, setAddingTop] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    const [categories, accountList] = await Promise.all([api.categories(), api.accounts()]);
    setTree(categories);
    setAccounts(accountList);
  }, [api]);

  useEffect(() => {
    load().catch((err: unknown) => setError(failText(err)));
  }, [load]);

  function closeMenu() {
    setOpenMenu(null);
  }

  function closeMerge() {
    setMergeFor((m) => (m?.open ? { ...m, open: false } : m));
  }

  function closeAccountMerge() {
    setAccountMergeFor((m) => (m?.open ? { ...m, open: false } : m));
  }

  function toggleCollapsed(id: number, force?: boolean) {
    setCollapsed((current) => {
      const next = new Set(current);
      const shouldCollapse = force ?? !next.has(id);
      if (shouldCollapse) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // Menü schließt bei Klick außerhalb und mit Esc.
  const floatingOpen = openMenu !== null || !!mergeFor?.open || !!accountMergeFor?.open;
  useEffect(() => {
    if (!floatingOpen) return;
    const close = () => {
      closeMenu();
      closeMerge();
      closeAccountMerge();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('.cat-menu, .cat-menu-toggle, .cat-merge')) close();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    // Die Fläche hängt am Fenster, nicht am Inhalt: beim Scrollen oder Ändern der Größe schließt sie.
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    const onScroll = (event: Event) => {
      // Scrollen innerhalb der Fläche selbst (lange Auswahlliste) schließt sie nicht.
      if (!(event.target as Element | null)?.closest?.('.cat-menu, .cat-merge')) close();
    };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [floatingOpen]);

  async function run(action: () => Promise<unknown>): Promise<void> {
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(failText(err));
    }
  }

  function renderRow(node: Category, isTop: boolean) {
    const menuOpen = openMenu === node.id;
    const siblings: Choice[] = tree.flatMap((top) => top.children)
      .filter((child) => child.id !== node.id)
      .map((child) => ({ id: child.id, label: categoryPath(child.id, tree) }));
    const hasChildren = isTop && 'children' in node && (node as CategoryNode).children.length > 0;
    return (
      <div
        className="cat-row"
        onContextMenu={(event) => {
          event.preventDefault();
          setOpenMenu(node.id);
          setMenuAnchor({ id: node.id, x: event.clientX, y: event.clientY, altY: event.clientY, alignRight: false });
        }}
      >
        {isTop ? (
          hasChildren ? (
            <button
              type="button"
              className="cat-toggle"
              aria-expanded={!collapsed.has(node.id)}
              aria-label={`${node.name}: ${collapsed.has(node.id) ? t('cats.expand') : t('cats.collapse')}`}
              onClick={() => toggleCollapsed(node.id)}
            >
              <Icon name="chevron" />
            </button>
          ) : (
            <span className="cat-toggle-spacer" />
          )
        ) : null}
        <EditableName name={node.name} onRename={(name) => void run(() => api.updateCategory(node.id, { name }))} />
        <button
          type="button"
          className={`kind-icon kind-${node.kind}`}
          title={`${t(KIND_LABEL[node.kind])} → ${t(KIND_LABEL[nextKind(node.kind)])}`}
          aria-label={`${t('cats.kind')}: ${t(KIND_LABEL[node.kind])}. ${t('cats.kindToggle')}`}
          onClick={() => void run(() => api.updateCategory(node.id, { kind: nextKind(node.kind) }))}
        >
          <Icon name={node.kind} />
        </button>
        <select
          aria-label={`${t('cats.kind')}: ${node.name}`}
          value={node.kind}
          onChange={(event) => void run(() => api.updateCategory(node.id, { kind: event.target.value as CategoryKind }))}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>{t(KIND_LABEL[kind])}</option>
          ))}
        </select>
        <button
          type="button"
          className="btn cat-menu-toggle"
          aria-label={t('cats.more')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setMenuAnchor({ id: node.id, x: rect.right, y: rect.bottom + 4, altY: rect.top - 4, alignRight: true });
            setOpenMenu(menuOpen ? null : node.id);
          }}
        >
          …
        </button>
        {menuAnchor?.id === node.id && (
          <Floating anchor={menuAnchor} open={menuOpen} className="cat-menu" role="menu">
            {isTop && (
              <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); toggleCollapsed(node.id, false); setAddingChildOf(node.id); }}>
                <Icon name="plus" />{t('cats.addChild')}
              </button>
            )}
            {!isTop && (
              <button type="button" role="menuitem" className="menu-item" onClick={() => { closeMenu(); setMergeFor({ id: node.id, anchor: menuAnchor, open: true }); }}>
                <Icon name="merge" />{t('cats.merge')}
              </button>
            )}
            <button type="button" role="menuitem" className="menu-item danger" onClick={() => { closeMenu(); void run(() => api.deleteCategory(node.id)); }}>
              <Icon name="trash" />{t('cats.delete')}
            </button>
          </Floating>
        )}
        {mergeFor?.id === node.id && (
          <Floating anchor={mergeFor.anchor} open={mergeFor.open} className="cat-merge">
            <ChoiceEditor
              choices={siblings}
              initial=""
              onCancel={closeMerge}
              onPick={(choice) => {
                closeMerge();
                const targetId = choice.id;
                if (targetId !== null) void run(() => api.mergeCategory(node.id, targetId));
              }}
            />
          </Floating>
        )}
      </div>
    );
  }

  return (
    <div className="categories">
      {error !== null && <p role="alert" className="cat-error">{error}</p>}

      <section className="cat-card">
        <h2>{t('cats.title')}</h2>
        <ul className="cat-tree">
          {tree.map((top) => (
            <li key={top.id}>
              {renderRow(top, true)}
              <div className="cat-children" data-collapsed={collapsed.has(top.id)}>
              <ul>
                {top.children.map((child) => (
                  <li key={child.id}>{renderRow(child, false)}</li>
                ))}
                {addingChildOf === top.id && (
                  <li>
                    <NameInput
                      initial=""
                      placeholder={t('common.newName')}
                      onCancel={() => setAddingChildOf(null)}
                      onSubmit={(name) => {
                        setAddingChildOf(null);
                        if (name !== '') void run(() => api.createCategory({ name, parentId: top.id }));
                      }}
                    />
                  </li>
                )}
              </ul>
              </div>
            </li>
          ))}
        </ul>
        {addingTop ? (
          <NameInput
            initial=""
            placeholder={t('common.newName')}
            onCancel={() => setAddingTop(false)}
            onSubmit={(name) => {
              setAddingTop(false);
              if (name !== '') void run(() => api.createCategory({ name, parentId: null }));
            }}
          />
        ) : (
          <button type="button" className="btn with-icon" onClick={() => setAddingTop(true)}><Icon name="plus" />{t('cats.addTop')}</button>
        )}
        <p className="cat-hint">{t('cats.kindHint')}</p>
      </section>

      <section className="cat-card">
        <h2>{t('accounts.title')}</h2>
        <ul className="cat-accounts">
          {accounts.map((account) => (
            <li key={account.id} className={account.archived ? 'cat-row archived' : 'cat-row'}>
              <EditableName
                name={account.name}
                onRename={(name) => void run(() => api.updateAccount(account.id, { name }))}
              />
              <button
                type="button"
                className="btn"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  const anchor = { x: rect.right, y: rect.bottom + 4, altY: rect.top - 4, alignRight: true };
                  setAccountMergeFor({ id: account.id, anchor, open: true });
                }}
              >
                {t('accounts.merge')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void run(() => api.updateAccount(account.id, { archived: !account.archived }))}
              >
                {account.archived ? t('accounts.restore') : t('accounts.archive')}
              </button>
              {account.archived && (
                <button
                  type="button"
                  className="btn with-icon danger"
                  onClick={() => void run(() => api.deleteAccount(account.id))}
                >
                  <Icon name="trash" />{t('cats.delete')}
                </button>
              )}
              {accountMergeFor?.id === account.id && (
                <Floating anchor={accountMergeFor.anchor} open={accountMergeFor.open} className="cat-merge">
                  <ChoiceEditor
                    choices={accounts
                      .filter((other) => other.id !== account.id)
                      .map((other) => ({ id: other.id, label: other.name }))}
                    initial=""
                    onCancel={closeAccountMerge}
                    onPick={(choice) => {
                      closeAccountMerge();
                      const targetId = choice.id;
                      if (targetId !== null) void run(() => api.mergeAccount(account.id, targetId));
                    }}
                  />
                </Floating>
              )}
            </li>
          ))}
        </ul>
        {addingAccount ? (
          <NameInput
            initial=""
            placeholder={t('common.newName')}
            onCancel={() => setAddingAccount(false)}
            onSubmit={(name) => {
              setAddingAccount(false);
              if (name !== '') void run(() => api.createAccount(name));
            }}
          />
        ) : (
          <button type="button" className="btn with-icon" onClick={() => setAddingAccount(true)}><Icon name="plus" />{t('accounts.add')}</button>
        )}
      </section>
    </div>
  );
}
