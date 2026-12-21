import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CategoryNode } from '@mosaix/core';
import type { LearnedEntry, RuleInput, RuleOverview, SuggestionRule } from '@mosaix/core/suggestions';
import type { LedgerApi } from '../api/ledger';
import { ApiError } from '../api/client';
import { categoryPath } from '../ledger/listModel';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { RuleForm } from './RuleForm';

/** Anzahl gelernter Einträge, die anfangs sichtbar sind. */
const LEARNED_LIMIT = 50;

/** Geöffnetes Formular; `id` ist null beim Anlegen, sonst die Regel, die geändert wird. */
interface FormState { key: number; id: number | null; initial: RuleInput }

/** Ziel einer Regel: Text und Kategorie, mit „·“ getrennt, leere Teile entfallen. */
function Target({ text, category }: { text: string | null; category: ReactNode }) {
  const hasText = text !== null && text !== '';
  const hasCategory = category !== null && category !== '' && category !== false;
  if (!hasText && !hasCategory) return null;
  return (
    <span className="rule-target">
      → {hasText ? text : null}
      {hasText && hasCategory ? ' · ' : null}
      {hasCategory ? category : null}
    </span>
  );
}

/** Abschnitt „Regeln“ unter dem Kategorienbaum: festgelegte, gelernte und abgeschaltete Einträge. */
export function RulesSection({ api, tree }: { api: LedgerApi; tree: CategoryNode[] }) {
  useLocale();
  const [open, setOpen] = useState(true);
  const [data, setData] = useState<RuleOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const formSeq = useRef(0);

  /** Zähler gegen veraltete Antworten: nur die jüngste Anfrage darf den Stand setzen. */
  const loadSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    // Fehlt die Methode (Test-Fake), bleibt der Abschnitt still leer, wie bei transferCategory.
    if (typeof api.suggestionRules !== 'function') return;
    const seq = ++loadSeq.current;
    try {
      const next = await api.suggestionRules();
      if (seq === loadSeq.current) setData(next);
    } catch (err) {
      if (seq === loadSeq.current) setError(errorText(err));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, tree]);

  async function run(action: () => Promise<unknown>): Promise<void> {
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  }

  /** Speichern wirft bei Fehlern, damit das Formular offen bleibt und die Meldung zeigt. */
  async function save(input: RuleInput): Promise<void> {
    const id = form?.id ?? null;
    if (id === null) await api.createSuggestionRule(input);
    else await api.updateSuggestionRule(id, input);
    setForm(null);
    await load();
  }

  function openForm(id: number | null, initial: RuleInput) {
    formSeq.current += 1;
    setForm({ key: formSeq.current, id, initial });
  }

  const categoryName = (categoryId: number | null) => categoryPath(categoryId, tree);
  const defined: SuggestionRule[] = data?.rules ?? [];
  const learnedAll: LearnedEntry[] = data?.learned ?? [];
  const off = data?.disabled ?? [];
  const q = query.trim().toLowerCase();
  const learnedFiltered = learnedAll.filter((entry) => q === '' || entry.key.toLowerCase().includes(q) || (entry.text ?? '').toLowerCase().includes(q));
  const learnedVisible = showAll ? learnedFiltered : learnedFiltered.slice(0, LEARNED_LIMIT);
  const empty = data !== null && defined.length === 0 && learnedAll.length === 0 && off.length === 0;

  return (
    <section className="rules">
      <header className="rules-head">
        <h3 className="rules-title">
          <button
            type="button"
            className="rules-toggle"
            aria-expanded={open}
            aria-controls="rules-body"
            aria-label={`${t('rules.title')}: ${open ? t('cats.collapse') : t('cats.expand')}`}
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name="chevron" />
            {t('rules.title')}
          </button>
        </h3>
        {open && (
          <button
            type="button"
            className="btn with-icon"
            onClick={() => openForm(null, { kind: 'contains', pattern: '', text: null, categoryId: null })}
          >
            <Icon name="plus" />{t('rules.add')}
          </button>
        )}
      </header>

      {/* Bleibt im DOM, damit aria-controls nicht ins Leere zeigt; Eingaben im Formular überleben das Einklappen. */}
      <div id="rules-body" className="rules-body" hidden={!open}>
        {error !== null && <p role="alert" className="cat-error">{error}</p>}

          {form !== null && (
            <RuleForm
              key={form.key}
              initial={form.initial}
              tree={tree}
              onSubmit={save}
              onCancel={() => setForm(null)}
            />
          )}

          {empty && <p className="rules-empty">{t('rules.empty')}</p>}

          {defined.length > 0 && (
            <div className="rules-group">
              <h4>{t('rules.group.defined')}</h4>
              <ul>
                {defined.map((rule) => (
                  <li key={rule.id} className="rule-row">
                    <span className="rule-main">
                      <span className="rule-kind">{t(rule.kind === 'exact' ? 'rules.kind.exact' : 'rules.kind.contains')}</span>
                      <span className="rule-key">{rule.pattern}</span>
                      <Target text={rule.text} category={categoryName(rule.categoryId)} />
                    </span>
                    <span className="rule-actions">
                      <button
                        type="button"
                        className="btn icon-only"
                        aria-label={t('rules.edit')}
                        title={t('rules.edit')}
                        onClick={() => openForm(rule.id, { kind: rule.kind, pattern: rule.pattern, text: rule.text, categoryId: rule.categoryId })}
                      >
                        <Icon name="edit" />
                      </button>
                      <button
                        type="button"
                        className="btn icon-only"
                        aria-label={t('rules.delete')}
                        title={t('rules.delete')}
                        onClick={() => void run(() => api.deleteSuggestionRule(rule.id))}
                      >
                        <Icon name="trash" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {learnedAll.length > 0 && (
            <div className="rules-group">
              <div className="rules-group-head">
                <h4>{t('rules.group.learned')}</h4>
                <input
                  type="search"
                  className="cat-input rule-search"
                  aria-label={t('rules.search')}
                  placeholder={t('rules.search')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <ul>
                {learnedVisible.map((entry) => (
                  <li key={entry.key} className="rule-row">
                    <span className="rule-main">
                      <span className="rule-key">{entry.key}</span>
                      <Target
                        text={entry.text}
                        category={entry.mixed ? <span className="rule-mixed">{t('rules.mixed')}</span> : categoryName(entry.categoryId)}
                      />
                      <span className="rule-count">{entry.count}×</span>
                    </span>
                    <span className="rule-actions">
                      <button
                        type="button"
                        className="btn icon-only"
                        aria-label={t('rules.edit')}
                        title={t('rules.edit')}
                        onClick={() => openForm(null, { kind: 'exact', pattern: entry.key, text: entry.text, categoryId: entry.categoryId })}
                      >
                        <Icon name="edit" />
                      </button>
                      <button
                        type="button"
                        className="btn icon-only"
                        aria-label={t('rules.stop')}
                        title={t('rules.stop')}
                        onClick={() => void run(() => api.disableSuggestions(entry.key))}
                      >
                        <Icon name="ban" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              {!showAll && learnedFiltered.length > LEARNED_LIMIT && (
                <button type="button" className="cat-add rules-showall" onClick={() => setShowAll(true)}>
                  {t('rules.showAll', { n: learnedFiltered.length })}
                </button>
              )}
            </div>
          )}

          {off.length > 0 && (
            <div className="rules-group">
              <h4>{t('rules.group.off')}</h4>
              <ul>
                {off.map((entry) => (
                  <li key={entry.id} className="rule-row">
                    <span className="rule-main">
                      <span className="rule-key">{entry.key}</span>
                    </span>
                    <span className="rule-actions">
                      <button
                        type="button"
                        className="btn icon-only"
                        aria-label={t('rules.resume')}
                        title={t('rules.resume')}
                        onClick={() => void run(() => api.deleteSuggestionRule(entry.id))}
                      >
                        <Icon name="undo" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="cat-hint">{t('rules.hint')}</p>
      </div>
    </section>
  );
}
