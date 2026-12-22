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

/** Quelle neben der Kategorie. Stammt nur der Text aus einer Stufe, dann „Text: …“. Null, wenn keine Quelle gilt. */
export function suggestionLabel(eff: EffectiveRow): string | null {
  if (eff.categorySource !== null) return sourceText(eff.categorySource);
  if (eff.textSource !== null) return t('statements.source.text', { source: sourceText(eff.textSource) });
  return null;
}
