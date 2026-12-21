import { useState, type FormEvent } from 'react';
import type { CategoryNode } from '@mosaix/core';
import type { RuleInput } from '@mosaix/core/suggestions';
import { CategoryPicker } from '../statements/CategoryPicker';
import { categoryPath } from '../ledger/listModel';
import type { Choice } from '../ledger/ChoiceEditor';
import { ApiError } from '../api/client';
import { errorText, t, useLocale } from '../i18n';
import { Segmented } from '../ui/Segmented';

/** Fehlertext des Formulars: doppeltes Suchwort mit eigenem Satz, sonst die allgemeine Meldung. */
function formErrorText(err: unknown): string {
  if (err instanceof ApiError && err.code === 'duplicate_name') return t('rules.duplicate');
  return errorText(err);
}

/**
 * Formular für eine festgelegte Regel. Speichern bleibt gesperrt, solange das Suchwort fehlt oder
 * sowohl Text als auch Kategorie leer sind. Ein Fehler beim Speichern bleibt im offenen Formular stehen.
 */
export function RuleForm({ initial, tree, onSubmit, onCancel }: {
  initial: RuleInput;
  tree: CategoryNode[];
  onSubmit(input: RuleInput): Promise<void>;
  onCancel(): void;
}) {
  useLocale();
  const [kind, setKind] = useState<RuleInput['kind']>(initial.kind);
  const [pattern, setPattern] = useState(initial.pattern);
  const [text, setText] = useState(initial.text ?? '');
  const [categoryId, setCategoryId] = useState<number | null>(initial.categoryId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = pattern.trim() !== '' && (text.trim() !== '' || categoryId !== null);
  const choices: Choice[] = tree.flatMap((top) => [top, ...top.children]).map((node) => ({
    id: node.id,
    label: categoryPath(node.id, tree),
  }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ kind, pattern: pattern.trim(), text: text.trim() || null, categoryId });
    } catch (err) {
      // Das Formular bleibt offen; der Fehler steht darüber.
      setError(formErrorText(err));
      setBusy(false);
    }
  }

  return (
    <form
      className="rule-form"
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        // Esc in der offenen Kategorie-Auswahl schließt nur diese.
        if (event.key !== 'Escape' || event.currentTarget.querySelector('.category-pop:not(.closing)') !== null) return;
        onCancel();
      }}
    >
      <Segmented<RuleInput['kind']>
        label={t('rules.form.kind')}
        value={kind}
        choices={[
          { value: 'exact', label: t('rules.kind.exact') },
          { value: 'contains', label: t('rules.kind.contains') },
        ]}
        onChange={setKind}
      />
      <div className="rule-form-fields">
        <label className="rule-field">
          <span>{t('rules.form.pattern')}</span>
          <input type="text" className="cat-input" value={pattern} onChange={(event) => setPattern(event.target.value)} autoFocus />
        </label>
        <label className="rule-field">
          <span>{t('rules.form.text')}</span>
          <input type="text" className="cat-input" value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <div className="rule-field">
          <span>{t('rules.form.category')}</span>
          <CategoryPicker
            label={t('rules.form.category')}
            choices={choices}
            noneLabel={t('rules.form.none')}
            onPick={setCategoryId}
            onNone={() => setCategoryId(null)}
          >
            {categoryPath(categoryId, tree) || t('rules.form.none')}
          </CategoryPicker>
        </div>
      </div>
      {error !== null && <p role="alert" className="cat-error">{error}</p>}
      <div className="rule-form-actions">
        <button type="button" className="btn" onClick={onCancel}>{t('rules.form.cancel')}</button>
        <button type="submit" className="btn primary" disabled={!ready || busy}>{t('rules.form.save')}</button>
      </div>
    </form>
  );
}
