import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Account, Category, CategoryKind, CategoryNode } from '@mosaix/core';
import type { LedgerApi } from '../api/ledger';
import { ApiError } from '../api/client';
import { ChoiceEditor, type Choice } from '../ledger/ChoiceEditor';
import { categoryPath } from '../ledger/listModel';
import { errorText, t, useLocale, type MessageKey } from '../i18n';

const KINDS: readonly CategoryKind[] = ['income', 'expense', 'saving', 'transfer'];

const KIND_LABEL: Record<CategoryKind, MessageKey> = {
  income: 'cats.kind.income',
  expense: 'cats.kind.expense',
  saving: 'cats.kind.saving',
  transfer: 'cats.kind.transfer',
};

/** Fehlertext: Belegung durch den Server, sonst die Standardmeldung. */
function failText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'category_in_use') return t('cats.inUse');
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
  const [mergeFor, setMergeFor] = useState<number | null>(null);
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
    return (
      <div className="cat-row">
        <EditableName name={node.name} onRename={(name) => void run(() => api.updateCategory(node.id, { name }))} />
        <select
          aria-label={`${t('cats.kind')}: ${node.name}`}
          value={node.kind}
          onChange={(event) => void run(() => api.updateCategory(node.id, { kind: event.target.value as CategoryKind }))}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>{t(KIND_LABEL[kind])}</option>
          ))}
        </select>
        <button type="button" className="btn" onClick={() => setOpenMenu(menuOpen ? null : node.id)}>…</button>
        {menuOpen && (
          <div className="cat-menu" role="menu">
            {isTop && (
              <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpenMenu(null); setAddingChildOf(node.id); }}>
                {t('cats.addChild')}
              </button>
            )}
            {!isTop && (
              <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpenMenu(null); setMergeFor(node.id); }}>
                {t('cats.merge')}
              </button>
            )}
            <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpenMenu(null); void run(() => api.deleteCategory(node.id)); }}>
              {t('cats.delete')}
            </button>
          </div>
        )}
        {mergeFor === node.id && (
          <ChoiceEditor
            choices={siblings}
            initial=""
            onCancel={() => setMergeFor(null)}
            onPick={(choice) => {
              setMergeFor(null);
              const targetId = choice.id;
              if (targetId !== null) void run(() => api.mergeCategory(node.id, targetId));
            }}
          />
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
          <button type="button" className="btn" onClick={() => setAddingTop(true)}>{t('cats.addTop')}</button>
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
                onClick={() => void run(() => api.updateAccount(account.id, { archived: !account.archived }))}
              >
                {account.archived ? t('accounts.restore') : t('accounts.archive')}
              </button>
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
          <button type="button" className="btn" onClick={() => setAddingAccount(true)}>{t('accounts.add')}</button>
        )}
      </section>
    </div>
  );
}
