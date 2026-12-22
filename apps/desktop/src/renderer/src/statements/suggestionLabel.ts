import type { SuggestionSource } from '@mosaix/core/suggestions';
import { t } from '../i18n';
import type { EffectiveRow } from './rowsModel';

/** Satz zu einer Quelle, in der Sprache der Oberfläche. */
function sourceText(source: SuggestionSource): string {
  switch (source.kind) {
    case 'rule': return t('statements.source.rule');
    case 'learned': return source.count === 1
      ? t('statements.source.learnedOne')
      : t('statements.source.learned', { n: source.count });
    case 'excel': return t('statements.source.excel', { text: source.text });
    case 'booking': return t('statements.source.booking', { text: source.text });
    case 'keyword': return t('statements.source.keyword', { word: source.word });
    case 'assistant': return t('statements.source.assistant');
  }
}

export interface SourceLabel {
  label: string;
  /** Vom Assistenten: hervorgehoben. */
  assistant: boolean;
  /** Gilt nur für den Text: „Text: …“. */
  textOnly: boolean;
}

/**
 * Quellen neben der Kategorie: die der Kategorie, sonst „Text: …“. Ein Text vom Assistenten steht auch neben
 * einer anderen Quelle der Kategorie.
 */
export function suggestionLabels({ categorySource, textSource }: EffectiveRow): SourceLabel[] {
  const labels: SourceLabel[] = [];
  if (categorySource !== null) {
    labels.push({ label: sourceText(categorySource), assistant: categorySource.kind === 'assistant', textOnly: false });
  }
  const byAssistant = textSource?.kind === 'assistant';
  if (textSource !== null && (categorySource === null || (byAssistant && categorySource.kind !== 'assistant'))) {
    labels.push({
      label: t('statements.source.text', { source: sourceText(textSource) }),
      assistant: byAssistant,
      textOnly: true,
    });
  }
  return labels;
}
