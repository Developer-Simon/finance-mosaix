import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CategoryNode } from '@mosaix/core';
import type { LearnedEntry, RuleInput, RuleOverview, SuggestionRule } from '@mosaix/core/suggestions';
import type { LedgerApi } from '../api/ledger';
import { ApiError } from '../api/client';
import { categoryPath } from '../ledger/listModel';
import { errorText, t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { CategoryPill } from '../ui/CategoryPill';
import { RuleForm } from './RuleForm';

/** Anzahl gelernter Einträge, die anfangs sichtbar sind. */
const LEARNED_LIMIT = 50;

/** `at` sagt, wo das Formular steht; `id` ist null beim Anlegen, sonst die Regel, die geändert wird. */
interface FormState { key: number; at: string; id: number | null; initial: RuleInput }

/** Geöffnetes Formular: beim Anlegen oben, beim Bearbeiten an der Stelle der Zeile. */
const NEW = 'new';

/** Ziel einer Regel: Text und Kategorie, leere Teile entfallen. */
function Target({ text, children }: { text: string | null; children: ReactNode }) {
  return (
    <span className="rule-target">
      <span aria-hidden="true">→</span>
      {text !== null && text !== '' && <span>{text}</span>}
      {children}
    </span>
  );
}

/** Zeile mit Aktionen; die Schaltflächen tragen ihren Namen auch als Tooltip. */
function RowAction({ icon, label, onClick }: { icon: 'edit' | 'trash' | 'ban' | 'undo'; label: string; onClick(): void }) {
  return (
    <button type="button" className="btn icon-only" aria-label={label} title={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}

/** Gruppe als Karte mit Überschrift, Anzahl und einem erklärenden Satz. */
function Group({ title, hint, count, children }: { title: string; hint: string; count: number; children: ReactNode }) {
  return (
    <section className="rules-group">
      <header className="rules-group-head">
        <h3>{title}</h3>
        <span className="cat-count">{count}</span>
        <p>{hint}</p>
      </header>
      <ul>{children}</ul>
    </section>
  );
}

/** Reiter „Regeln“ in „Kategorien“: festgelegte, gelernte und abgeschaltete Einträge. */
export function RulesSection({ api, tree, onCount }: { api: LedgerApi; tree: CategoryNode[]; onCount?(count: number): void }) {
  useLocale();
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

  function openForm(at: string, id: number | null, initial: RuleInput) {
    formSeq.current += 1;
    setForm({ key: formSeq.current, at, id, initial });
  }

  useEffect(() => {
    if (data !== null) onCount?.(data.rules.length + data.learned.length);
  }, [data, onCount]);

  const q = query.trim().toLowerCase();
  const matches = (...fields: (string | null)[]) => q === '' || fields.some((f) => (f ?? '').toLowerCase().includes(q));
  const defined: SuggestionRule[] = (data?.rules ?? []).filter((rule) => matches(rule.pattern, rule.text, categoryPath(rule.categoryId, tree)));
  const learned: LearnedEntry[] = (data?.learned ?? []).filter((entry) => matches(entry.key, entry.text, categoryPath(entry.categoryId, tree)));
  const off = (data?.disabled ?? []).filter((entry) => matches(entry.key));
  const learnedVisible = showAll ? learned : learned.slice(0, LEARNED_LIMIT);
  const empty = data !== null && data.rules.length === 0 && data.learned.length === 0 && data.disabled.length === 0;
  const noHits = data !== null && !empty && defined.length === 0 && learned.length === 0 && off.length === 0;

  const formFor = (at: string) => form !== null && form.at === at && (
    <RuleForm key={form.key} initial={form.initial} tree={tree} onSubmit={save} onCancel={() => setForm(null)} />
  );
  const pill = (categoryId: number | null) => categoryId !== null && (
    <CategoryPill categoryId={categoryId} label={categoryPath(categoryId, tree)} tree={tree} />
  );

  return (
    <div className="rules">
      <div className="rules-bar">
        <input
          type="search"
          className="rule-search"
          aria-label={t('rules.search')}
          placeholder={t('rules.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className="btn primary with-icon"
          onClick={() => openForm(NEW, null, { kind: 'contains', pattern: '', text: null, categoryId: null })}
        >
          <Icon name="plus" />{t('rules.add')}
        </button>
      </div>

      {error !== null && <p role="alert" className="cat-error">{error}</p>}
      {formFor(NEW)}
      {empty && <p className="rules-empty">{t('rules.empty')}</p>}
      {noHits && <p className="rules-empty">{t('rules.noHits', { q: query.trim() })}</p>}

      {defined.length > 0 && (
        <Group title={t('rules.group.defined')} hint={t('rules.group.definedHint')} count={defined.length}>
          {defined.map((rule) => (
            <li key={rule.id}>
              {formFor(`rule:${rule.id}`) || (
                <div className="rule-row">
                  <span className="rule-main">
                    <span className="rule-head">
                      <span className="rule-kind">{t(rule.kind === 'exact' ? 'rules.kind.exact' : 'rules.kind.contains')}</span>
                      <span className="rule-key">{rule.pattern}</span>
                    </span>
                    <Target text={rule.text}>{pill(rule.categoryId)}</Target>
                  </span>
                  <span className="rule-actions">
                    <RowAction icon="edit" label={t('rules.edit')} onClick={() => openForm(`rule:${rule.id}`, rule.id, { kind: rule.kind, pattern: rule.pattern, text: rule.text, categoryId: rule.categoryId })} />
                    <RowAction icon="trash" label={t('rules.delete')} onClick={() => void run(() => api.deleteSuggestionRule(rule.id))} />
                  </span>
                </div>
              )}
            </li>
          ))}
        </Group>
      )}

      {learned.length > 0 && (
        <Group title={t('rules.group.learned')} hint={t('rules.group.learnedHint')} count={learned.length}>
          {learnedVisible.map((entry) => (
            <li key={entry.key}>
              {formFor(`learned:${entry.key}`) || (
                <div className="rule-row">
                  <span className="rule-main">
                    <span className="rule-head"><span className="rule-key">{entry.key}</span></span>
                    <Target text={entry.text}>
                      {entry.mixed ? <span className="rule-mixed">{t('rules.mixed')}</span> : pill(entry.categoryId)}
                    </Target>
                  </span>
                  <span className="rule-count">{entry.count}×</span>
                  <span className="rule-actions">
                    <RowAction icon="edit" label={t('rules.edit')} onClick={() => openForm(`learned:${entry.key}`, null, { kind: 'exact', pattern: entry.key, text: entry.text, categoryId: entry.categoryId })} />
                    <RowAction icon="ban" label={t('rules.stop')} onClick={() => void run(() => api.disableSuggestions(entry.key))} />
                  </span>
                </div>
              )}
            </li>
          ))}
          {!showAll && learned.length > LEARNED_LIMIT && (
            <li>
              <button type="button" className="cat-add rules-showall" onClick={() => setShowAll(true)}>
                {t('rules.showAll', { n: learned.length })}
              </button>
            </li>
          )}
        </Group>
      )}

      {off.length > 0 && (
        <Group title={t('rules.group.off')} hint={t('rules.group.offHint')} count={off.length}>
          {off.map((entry) => (
            <li key={entry.id}>
              <div className="rule-row">
                <span className="rule-main"><span className="rule-head"><span className="rule-key">{entry.key}</span></span></span>
                <span className="rule-actions">
                  <RowAction icon="undo" label={t('rules.resume')} onClick={() => void run(() => api.deleteSuggestionRule(entry.id))} />
                </span>
              </div>
            </li>
          ))}
        </Group>
      )}

      <p className="cat-hint">{t('rules.hint')}</p>
    </div>
  );
}
