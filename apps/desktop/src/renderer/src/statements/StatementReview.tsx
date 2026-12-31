import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CategoryNode, CombineBlock } from '@mosaix/core';
import { formatCents } from '@mosaix/core/money';
import type { BookingCandidate, GroupSuggestion, PlannedStatement, RowDecision, StatementPlan, StatementRow } from '@mosaix/core/statements';
import type { PlannedRowLink } from '@mosaix/core/documents';
import { errorText, t, type MessageKey } from '../i18n';
import { counted } from '../assistant/fields';
import { Icon } from '../shell/icons';
import { assistantRows } from './assistantRows';
import { canSelect, groupParts, makeGroup, openGroups, type DraftGroup } from './groupsModel';
import { applyToSameParty, decide, effective, openCount, sameParty, type Decisions } from './rowsModel';
import { GroupHint } from './GroupHint';
import { StatementGroupLine } from './StatementGroupLine';
import { StatementRowLine } from './StatementRowLine';
import { useArrivals } from './useArrivals';

/** Ids aller Kategorien und Unterkategorien im Buch. */
function categoryIds(nodes: CategoryNode[]): Set<number> {
  return new Set(nodes.flatMap((main) => [main.id, ...main.children.map((c) => c.id)]));
}

/** Setzt die Kategorie der Vorlage nur bei Zeilen ohne eigene Entscheidung und nur, wenn das Buch sie kennt. */
function withSuggestedCategories(decisions: Decisions, keys: string[], suggestion: GroupSuggestion, known: ReadonlySet<number>): Decisions {
  let next = decisions;
  for (const key of keys) {
    const categoryId = suggestion.categories[key];
    if (next[key]?.categoryId !== undefined || typeof categoryId !== 'number' || !known.has(categoryId)) continue;
    next = { ...next, [key]: { ...next[key], categoryId } };
  }
  return next;
}

/** Hinweise je Auszug: Lücken (Salden), Kontostände und ungelesene Dateien. */
function statementNotes(statement: PlannedStatement): string[] {
  const notes: string[] = [];
  for (const gap of statement.gaps) {
    if (gap.side === 'before') {
      notes.push(t('statements.review.gapBefore', { a: formatCents(gap.actualCents), b: formatCents(gap.expectedCents) }));
    } else {
      notes.push(t('statements.review.gapAfter', { a: formatCents(gap.expectedCents), b: formatCents(gap.actualCents) }));
    }
  }
  return notes;
}

/** Buchung-Id → Besitzer: der Schlüssel einer Zeile oder `group:<Id>` einer Gruppe. */
function takenLinksOf(plan: StatementPlan, decisions: Decisions, groups: readonly DraftGroup[]): Map<number, string> {
  const taken = new Map<number, string>();
  for (const row of plan.statements.flatMap((s) => s.rows)) {
    const booking = effective(row, decisions[row.key]).booking;
    if (typeof booking === 'object' && booking !== null) taken.set(booking.link, row.key);
  }
  for (const group of groups) {
    if (typeof group.booking === 'object' && group.booking !== null) taken.set(group.booking.link, `group:${group.id}`);
  }
  return taken;
}

/** Prüfung: links die Auszüge, rechts die Umsätze. Weiter erst, wenn nichts offen ist. */
export function StatementReview({ plan, decisions, categories, groups, kept, onKeep, mode = 'uncategorised', onChange, onGroups, checkGroup, blocked = false, before, extra, links = [], onLink, onBack, onNext, onAsk }: {
  plan: StatementPlan;
  decisions: Decisions;
  categories: CategoryNode[];
  /** Gruppen in der Prüfung: mehrere Zeilen, die als eine Buchung gelten. */
  groups: DraftGroup[];
  /** Vorschläge, die mit „Einzeln lassen“ ausgeblendet sind. */
  kept: ReadonlySet<string>;
  onKeep(id: string): void;
  /** Welche Zeilen der Assistent bekommt. */
  mode?: 'uncategorised' | 'all';
  onChange(next: Decisions): void;
  onGroups(next: DraftGroup[]): void;
  /** Prüft die Auswahl beim Server; ohne Sperrgrund kommen die Kandidaten für die Buchung. */
  checkGroup(keys: string[]): Promise<{ block: CombineBlock | null; candidates: BookingCandidate[] }>;
  /** Sperrt „Weiter“, etwa solange die Bestätigungen darüber offen sind. */
  blocked?: boolean;
  /** Zusatz neben „Weiter“, etwa der Knopf für offene Belegentscheidungen. */
  /** Teile über den Umsätzen; sie gehören zum selben Bereich, damit die Fußleiste auch dort unten steht. */
  before?: ReactNode;
  extra?: ReactNode;
  /** Neue Einzelbuchungen, die zu einem älteren Vorgang aus den Belegen gehören. */
  links?: PlannedRowLink[];
  /** Schalter an einer Zeile: zählt sie zu dem Vorgang oder nicht. */
  onLink?(row: string, linked: boolean): void;
  onBack(): void;
  onNext(): void;
  onAsk?: (count: number, byKey: boolean) => void;
}) {
  const all = plan.statements.flatMap((s) => s.rows);
  const rowsByKey = new Map(all.map((row) => [row.key, row]));
  const duplicates = plan.statements.reduce((sum, s) => sum + s.duplicates, 0);
  const conflicts = plan.statements.reduce((sum, s) => sum + s.stands.filter((stand) => stand.conflict).length, 0);
  const open = openCount(plan, decisions) + openGroups(groups);
  const { count } = assistantRows(plan, decisions, mode);
  const { arrivals, settle } = useArrivals(plan);
  const linkByRow = new Map(links.map((link) => [link.row, link]));

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Sperrgrund oder Fehler: `where` ist „bar“ für die Auswahlleiste oder die ID des Vorschlags.
  const [notice, setNotice] = useState<{ where: string; text: string } | null>(null);
  const lineRefs = useRef(new Map<string, HTMLLIElement>());
  const boxRefs = useRef(new Map<string, HTMLInputElement>());
  // Fokus nach dem nächsten Rendern: Gruppenzeile oder Kontrollkästchen.
  const pendingFocus = useRef<(() => HTMLElement | undefined) | null>(null);
  // Die Antwort des Servers gilt nur, wenn die Prüfung noch da ist und die Zeilen noch wählbar sind.
  const alive = useRef(false);
  const latest = useRef({ plan, decisions, groups });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    latest.current = { plan, decisions, groups };
  });
  useEffect(() => {
    const focus = pendingFocus.current;
    if (focus === null) return;
    pendingFocus.current = null;
    focus()?.focus();
  });

  const grouped = new Set(groups.flatMap((group) => group.keys));
  const takenLinks = takenLinksOf(plan, decisions, groups);
  // Wirksam sind nur Schlüssel, die noch wählbar sind und in keiner Gruppe stehen, in Planreihenfolge.
  const chosen = all
    .map((row) => row.key)
    .filter((key) => selected.has(key) && canSelect(rowsByKey.get(key)!, decisions[key]) && !grouped.has(key));
  const chosenSum = chosen.reduce((sum, key) => sum + (rowsByKey.get(key)?.cents ?? 0), 0);
  // Sichtbar, solange alle Zeilen wählbar und in keiner Gruppe sind und der Vorschlag nicht ausgeblendet ist.
  const hints = (plan.groups ?? []).filter((suggestion) => !kept.has(suggestion.id) && suggestion.keys.every((key) => {
    const row = rowsByKey.get(key);
    return row !== undefined && canSelect(row, decisions[key]) && !grouped.has(key);
  }));

  function patch(key: string, change: RowDecision) {
    settle();
    onChange(decide(plan, decisions, key, change));
  }

  function toggle(key: string, checked: boolean) {
    setNotice(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  // Zusammenrechnen von Hand (ohne Vorschlag) oder über einen Vorschlag; beide Wege teilen die Prüfung.
  async function combineKeys(keys: string[], suggestion?: GroupSuggestion) {
    if (keys.length < 2) return;
    const where = suggestion?.id ?? 'bar';
    setBusy(true);
    setNotice(null);
    try {
      const answer = await checkGroup(keys);
      if (!alive.current) return;
      const now = latest.current;
      const groupedNow = new Set(now.groups.flatMap((group) => group.keys));
      const stillOk = keys.every((key) => {
        const row = now.plan.statements.flatMap((s) => s.rows).find((r) => r.key === key);
        return row !== undefined && canSelect(row, now.decisions[key]) && !groupedNow.has(key);
      });
      if (!stillOk) return;
      if (answer.block !== null) {
        setNotice({ where, text: t(`combine.block.${answer.block}` as MessageKey) });
        return;
      }
      const taken = new Set(takenLinksOf(now.plan, now.decisions, now.groups).keys());
      let decided = now.decisions;
      if (suggestion !== undefined) {
        decided = withSuggestedCategories(decided, keys, suggestion, categoryIds(categories));
        if (decided !== now.decisions) onChange(decided);
      }
      const group = makeGroup(now.plan, decided, keys, answer.candidates, taken, suggestion?.text);
      pendingFocus.current = () => lineRefs.current.get(group.id);
      onGroups([...now.groups, group]);
      // Beim Vorschlag bleibt die Handauswahl, nur die Zeilen der neuen Gruppe fallen heraus.
      setSelected((prev) => (suggestion === undefined ? new Set() : new Set([...prev].filter((key) => !keys.includes(key)))));
    } catch (err) {
      if (alive.current) setNotice({ where, text: errorText(err) });
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function separate(group: DraftGroup) {
    // Der Fokus geht auf das Kontrollkästchen der ersten Zeile in Planreihenfolge.
    const first = all.find((row) => group.keys.includes(row.key));
    if (first !== undefined) pendingFocus.current = () => boxRefs.current.get(first.key);
    onGroups(groups.filter((g) => g.id !== group.id));
  }

  function keep(suggestion: GroupSuggestion) {
    // Der Fokus geht auf das Kontrollkästchen der ersten Zeile des Hinweises.
    pendingFocus.current = () => boxRefs.current.get(suggestion.keys[0]!);
    onKeep(suggestion.id);
  }

  function renderRow(row: StatementRow, member?: 'new' | 'linked') {
    const key = row.key;
    const eff = effective(row, decisions[key]);
    const edited = decisions[key]?.text !== undefined || decisions[key]?.categoryId !== undefined;
    const party = sameParty(plan, decisions, key);
    const selectable = canSelect(row, decisions[key]) && !grouped.has(key);
    return (
      <StatementRowLine
        key={key}
        plan={plan}
        row={row}
        decision={decisions[key]}
        takenLinks={takenLinks}
        categories={categories}
        edited={edited && eff.booking === 'new'}
        arrival={arrivals.get(key)}
        partyCount={party.length}
        select={selectable ? {
          checked: selected.has(key),
          disabled: busy,
          onToggle: (checked) => toggle(key, checked),
          inputRef: (el) => {
            if (el) boxRefs.current.set(key, el);
            else boxRefs.current.delete(key);
          },
        } : undefined}
        member={member}
        grouped={grouped}
        link={linkByRow.get(key)}
        onLink={onLink ? (linked) => onLink(key, linked) : undefined}
        onDecide={(change) => patch(key, change)}
        onApplyParty={() => {
          settle();
          onChange(applyToSameParty(plan, decisions, key));
        }}
      />
    );
  }

  function renderGroup(group: DraftGroup) {
    const members = all.filter((row) => group.keys.includes(row.key));
    return (
      <StatementGroupLine
        key={`group:${group.id}`}
        plan={plan}
        group={group}
        parts={groupParts(plan, decisions, group)}
        takenLinks={takenLinks}
        busy={busy}
        onChange={(next) => onGroups(groups.map((g) => (g.id === next.id ? next : g)))}
        onSeparate={() => separate(group)}
        lineRef={(el) => {
          if (el) lineRefs.current.set(group.id, el);
          else lineRefs.current.delete(group.id);
        }}
      >
        {members.map((row) => renderRow(row, group.booking !== null && typeof group.booking === 'object' ? 'linked' : 'new'))}
      </StatementGroupLine>
    );
  }

  // Die Gruppe steht an der Stelle ihrer ersten Zeile; ihre übrigen Zeilen entfallen hier.
  const firstKeyOf = new Map<string, string>();
  const groupOfKey = new Map<string, DraftGroup>();
  for (const group of groups) {
    for (const key of group.keys) groupOfKey.set(key, group);
  }
  for (const row of all) {
    const group = groupOfKey.get(row.key);
    if (group && !firstKeyOf.has(group.id)) firstKeyOf.set(group.id, row.key);
  }

  return (
    <div className="statement-review">
      {before}
      <div className="statement-review-head">
        <p>{t('statements.review.head', { n: all.length, m: duplicates })}</p>
        {onAsk && count > 0 && (
          <button type="button" className="btn with-icon" onClick={(e) => onAsk(count, e.detail === 0)}>
            <Icon name="sparkle" />
            {counted('assistant.ask', count)}
          </button>
        )}
      </div>
      <div className="statement-review-grid">
        <aside className="statement-review-side">
          <ul className="statement-list">
            {plan.statements.map((s) => {
              const newCount = s.rows.length;
              return (
                <li key={s.iban} className="statement-file">
                  <div className="statement-file-name">{s.name}</div>
                  <div className="statement-period">{t('statements.period', { from: s.from, to: s.to })}</div>
                  <div className="statement-period">
                    {newCount > 0 ? t('statements.review.newCount', { n: newCount }) : t('statements.review.allImported')}
                  </div>
                  {statementNotes(s).map((note) => (
                    <p key={note} className="statement-rejection">{note}</p>
                  ))}
                </li>
              );
            })}
          </ul>
          {conflicts > 0 && <p className="statement-rejection">{t('statements.review.balanceConflicts', { n: conflicts })}</p>}
          {plan.omitted.length > 0 && (
            <p className="statement-rejection">{t('statements.review.omitted', { names: plan.omitted.join(', ') })}</p>
          )}
        </aside>
        <section className="statement-review-rows">
          {plan.statements.map((s) => (
            <div key={s.iban} className="statement-review-group">
              <h4>{s.name}</h4>
              {hints.filter((suggestion) => s.rows.some((row) => row.key === suggestion.keys[0])).map((suggestion) => (
                <GroupHint
                  key={suggestion.id}
                  suggestion={suggestion}
                  busy={busy}
                  notice={notice?.where === suggestion.id ? notice.text : null}
                  onAccept={() => void combineKeys(suggestion.keys, suggestion)}
                  onKeep={() => keep(suggestion)}
                />
              ))}
              <ul className="statement-rows">
                {s.rows.map((row) => {
                  const group = groupOfKey.get(row.key);
                  if (group === undefined) return renderRow(row);
                  if (firstKeyOf.get(group.id) !== row.key) return null;
                  return renderGroup(group);
                })}
              </ul>
            </div>
          ))}
        </section>
      </div>
      {/* Ein gemeinsamer Sockel, damit die Fußleiste die Auswahlleiste nicht verdeckt. */}
      <div className="statement-review-dock">
        {chosen.length > 0 && (
          <div className="statement-group-bar">
            <span role="status">
              {chosen.length === 1
                ? t('statements.group.selectedOne')
                : t('statements.group.selected', { n: chosen.length, amount: formatCents(chosenSum) })}
            </span>
            {notice?.where === 'bar' && <span role="alert">{notice.text}</span>}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setNotice(null);
                setSelected(new Set());
              }}
            >
              {t('statements.group.clear')}
            </button>
            <button type="button" className="btn tinted" disabled={chosen.length < 2 || busy} onClick={() => void combineKeys(chosen)}>
              {t('statements.group.combine')}
            </button>
          </div>
        )}
        <footer className="review-foot">
          <button type="button" className="btn review-back" onClick={onBack}>{t('import.back')}</button>
          {open > 0 && (
            <span className="review-warn review-open"><Icon name="alert" />{t('statements.review.open', { n: open })}</span>
          )}
          {extra}
          <button type="button" className="btn primary with-icon" disabled={open > 0 || busy || blocked} onClick={onNext}>
            {t('import.next')}<Icon name="chevron" />
          </button>
        </footer>
      </div>
    </div>
  );
}
