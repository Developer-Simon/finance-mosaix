import type { InterestMode } from '@mosaix/core';
import type { ConfirmationDecision, ConfirmationDecisions, ConfirmationPlan } from '@mosaix/core/statements';

/** Entwurf einer Karte: die Auswahl und die Eingaben, bevor die Entscheidung vollständig ist. */
export interface ConfirmationDraft {
  as: 'new' | 'fill' | 'part' | 'skip';
  depositId: number | null;
  name: string;
  mode: InterestMode | null;
  overwrite: boolean;
}
/** Entwürfe je Bestätigung, Schlüssel ist die sha256 der Datei. */
export type ConfirmationDrafts = Record<string, ConfirmationDraft>;

/** Startzustand aus den Vorschlägen des Kerns. */
export function initialDrafts(plan: ConfirmationPlan): ConfirmationDrafts {
  const drafts: ConfirmationDrafts = {};
  for (const item of plan.items) {
    const preset = item.preset;
    drafts[item.key] = {
      as: preset.as,
      depositId: preset.as === 'fill' ? preset.depositId : null,
      name: item.name,
      mode: item.mode,
      overwrite: false,
    };
  }
  return drafts;
}

/** Wert des Auswahlfelds: 'new', 'skip', 'fill:3' oder 'part:3'. */
export function choiceValue(draft: ConfirmationDraft): string {
  if (draft.as === 'new' || draft.as === 'skip') return draft.as;
  return `${draft.as}:${draft.depositId}`;
}

/**
 * Neue Auswahl einer Karte. „Vorhandenes ergänzen“ übernimmt die Zinsart der Vertragsdaten
 * und setzt das Überschreiben zurück. Der Name bleibt bei jedem Wechsel erhalten.
 * Unbekannte Werte und „Teil von“ ohne canSplit lassen den Entwurf unverändert.
 */
export function choose(plan: ConfirmationPlan, key: string, draft: ConfirmationDraft, value: string): ConfirmationDraft {
  if (value === 'new' || value === 'skip') return { ...draft, as: value, depositId: null, overwrite: false };
  const [as, id] = value.split(':');
  const depositId = Number(id);
  const target = plan.targets.find((t) => t.depositId === depositId);
  if (target === undefined) return draft;
  if (as === 'fill') return { ...draft, as: 'fill', depositId, mode: target.terms?.mode ?? draft.mode, overwrite: false };
  if (as === 'part' && target.canSplit) return { ...draft, as: 'part', depositId, overwrite: false };
  return draft;
}

/** Entscheidung aus einem Entwurf, null solange Name oder Zinsart oder das Ziel fehlt. */
function decide(draft: ConfirmationDraft): ConfirmationDecision | null {
  if (draft.as === 'skip') return { as: 'skip' };
  if (draft.mode === null) return null;
  const name = draft.name.trim();
  if (draft.as === 'new') return name === '' ? null : { as: 'new', name, mode: draft.mode };
  if (draft.depositId === null) return null;
  if (draft.as === 'fill') return { as: 'fill', depositId: draft.depositId, mode: draft.mode, overwrite: draft.overwrite };
  return name === '' ? null : { as: 'part', depositId: draft.depositId, name, mode: draft.mode };
}

/** Nur vollständige Entscheidungen; open zählt die Karten, denen Name, Zinsart oder Ziel fehlt. */
export function toDecisions(drafts: ConfirmationDrafts): { decisions: ConfirmationDecisions; open: number } {
  const decisions: ConfirmationDecisions = {};
  let open = 0;
  for (const [key, draft] of Object.entries(drafts)) {
    const decision = decide(draft);
    if (decision === null) open += 1;
    else decisions[key] = decision;
  }
  return { decisions, open };
}
