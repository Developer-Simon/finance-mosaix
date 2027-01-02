import { useEffect, useId, useRef, useState } from 'react';
import type { BookingPick, DocumentDecisions, DocumentPlan, EntryChoice, EntryDecision, PlannedEntry } from '@mosaix/core/documents';
import { formatCents, parseAmountInput } from '@mosaix/core/money';
import { formatDate } from '../deposits/format';
import { formatQuantity } from '../portfolio/format';
import { t, useLocale } from '../i18n';
import { Icon } from '../shell/icons';
import { formatEuro } from '../reports/format';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import { Switch } from '../ui/Switch';
import { groupEntries, isOpenEntry, withEntry, withTransferDepot } from './documentModel';

/** Ab so vielen Vorgängen ist „Nur offene“ von selbst an. */
const FILTER_AT = 21;

/** Wahlfelder einer Zeile, die nach einer Änderung den Fokus zurückbekommen. */
type ChoiceField = 'choice' | 'depot' | 'booking';
const FIELD_LABEL: Record<ChoiceField, 'colChoice' | 'depot' | 'booking'> = { choice: 'colChoice', depot: 'depot', booking: 'booking' };

export interface DocumentEntriesProps {
  plan: DocumentPlan;
  decisions: DocumentDecisions;
  onChange(next: DocumentDecisions): void;
  /** Steigt der Zähler, öffnet sich die Gruppe der ersten offenen Stelle und der Fokus geht dorthin. */
  focusRequest?: number;
}

/** Vorgänge der Broker-Belege, gruppiert je Wertpapier. Gruppen ohne offene Wahl sind eingeklappt. */
export function DocumentEntries({ plan, decisions, onChange, focusRequest = 0 }: DocumentEntriesProps) {
  useLocale();
  const rootRef = useRef<HTMLElement>(null);
  const [onlyOpen, setOnlyOpen] = useState(() => plan.entries.length >= FILTER_AT);
  // Umschaltungen je Gruppe; ohne Umschaltung sind offene Gruppen auf, die übrigen zu.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // Zeilen, die der Nutzer geändert hat: sie bleiben bei „Nur offene“ stehen.
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  // Ein Zähler, der beim Einbau schon gesetzt ist, löst nichts aus.
  const seenRequest = useRef(focusRequest);
  // Bedienelement, das nach einer Änderung wieder den Fokus bekommt, falls der Neuaufbau ihn verliert.
  const refocus = useRef<{ entry: string; field: ChoiceField } | null>(null);
  const seenPlan = useRef(plan);
  const listBase = useId();
  // Gruppen, die schon einmal offen waren: ihre Zeilen bleiben eingebaut, damit auch das Zuklappen animiert.
  const opened = useRef(new Set<string>());

  const groups = groupEntries(plan);
  const openKeys = groups.flatMap((g) => g.entries.filter(isOpenEntry).map((e) => e.key));
  const openTotal = openKeys.length;

  // Nach dem Aufklappen den Fokus auf die gewählte Zeile setzen.
  useEffect(() => {
    if (focusKey === null) return;
    const row = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-entry]') ?? []).find((el) => el.dataset.entry === focusKey);
    row?.querySelector<HTMLElement>('button')?.focus();
    setFocusKey(null);
  }, [focusKey]);

  // Nach einer Änderung: geht der Fokus beim Neuaufbau verloren, geht er zurück aufs gewählte Feld.
  useEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    const row = findRow(rootRef.current, target.entry);
    const active = document.activeElement;
    if (row !== null && (active === null || active === document.body)) fieldTrigger(row, target.field)?.focus();
    // Mit dem neuen Plan ist die Änderung verarbeitet.
    if (seenPlan.current !== plan) {
      seenPlan.current = plan;
      refocus.current = null;
    }
  }, [plan, decisions]);

  // Jede Änderung klappt die Gruppe offen und hält die Zeile sichtbar.
  function edit(groupKey: string, entryKey: string, field: ChoiceField | null, next: DocumentDecisions) {
    setPinned((prev) => (prev.has(entryKey) ? prev : new Set([...prev, entryKey])));
    setToggled((prev) => ({ ...prev, [groupKey]: true }));
    if (field !== null) refocus.current = { entry: entryKey, field };
    onChange(next);
  }

  // Auf Anforderung: erste offene Stelle aufklappen und fokussieren.
  useEffect(() => {
    if (focusRequest === seenRequest.current) return;
    seenRequest.current = focusRequest;
    const first = openKeys[0];
    if (first === undefined) return;
    const group = groups.find((g) => g.entries.some((e) => e.key === first));
    if (group !== undefined) setToggled((prev) => ({ ...prev, [group.security.key]: true }));
    setFocusKey(first);
  }, [focusRequest, openKeys, groups]);

  // Sind alle sichtbaren Gruppen auf, klappt der Knopf alle zu, sonst alle auf.
  const shownGroups = groups.filter((g) => !onlyOpen || g.entries.some((e) => isOpenEntry(e) || pinned.has(e.key)));
  const allExpanded = shownGroups.length > 0 && shownGroups.every((g) => toggled[g.security.key] ?? g.open > 0);
  const toggleAll = () => setToggled(Object.fromEntries(groups.map((g) => [g.security.key, !allExpanded])));

  return (
    <section ref={rootRef} className="document-entries">
      <header className="document-head">
        <h3 className="document-title">
          {t('statements.entries.head', { n: plan.entries.length, open: openTotal, known: plan.known })}
        </h3>
        <label className="document-filter">
          <input
            type="checkbox"
            className="checkbox"
            checked={onlyOpen}
            onChange={(e) => {
              setOnlyOpen(e.target.checked);
              setPinned(new Set());
            }}
          />
          <span>{t('statements.entries.onlyOpen')}</span>
        </label>
        <button type="button" className="btn" disabled={shownGroups.length === 0} onClick={toggleAll}>
          {t(allExpanded ? 'statements.entries.collapseAll' : 'statements.entries.expandAll')}
        </button>
      </header>
      {plan.tradePrices > 0 && (
        <label className="document-switch">
          <Switch
            checked={decisions.tradePrices === true}
            label={t('statements.entries.tradePrices')}
            onChange={(on) => onChange({ ...decisions, tradePrices: on })}
          />
          <span>{t('statements.entries.tradePrices')}</span>
        </label>
      )}

      {groups.map((group) => {
        const visible = onlyOpen ? group.entries.filter((e) => isOpenEntry(e) || pinned.has(e.key)) : group.entries;
        if (visible.length === 0) return null;
        const key = group.security.key;
        const expanded = toggled[key] ?? group.open > 0;
        const panel = `${listBase}-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
        if (expanded) opened.current.add(key);
        return (
          <div className="document-group" key={key}>
            <button
              type="button"
              className="btn document-group-head"
              aria-expanded={expanded}
              aria-controls={panel}
              onClick={() => setToggled((prev) => ({ ...prev, [key]: !expanded }))}
            >
              <Icon name="chevron" />
              <strong>{group.security.ref.name}</strong>
              {group.open > 0 && <span className="document-group-open">{t('statements.entries.groupOpen', { n: group.open })}</span>}
            </button>
            <div className="document-group-body" data-collapsed={expanded ? undefined : true}>
              <ul id={panel} className="document-rows">
                {opened.current.has(key) && visible.map((entry) => (
                  <EntryRow key={entry.key} plan={plan} entry={entry} decisions={decisions} onEdit={(field, next) => edit(key, entry.key, field, next)} />
                ))}
              </ul>
            </div>
          </div>
        );
      })}
    </section>
  );
}

interface RowProps {
  plan: DocumentPlan;
  entry: PlannedEntry;
  decisions: DocumentDecisions;
  /** Eine Änderung der Zeile; das Feld bekommt danach den Fokus zurück, Betrag und Zielbetrag ohne Feld. */
  onEdit(field: ChoiceField | null, next: DocumentDecisions): void;
}

function EntryRow({ plan, entry, decisions, onEdit }: RowProps) {
  const open = isOpenEntry(entry);
  const decision = decisions.entries?.[entry.key];
  const name = (key: string) => plan.securities.find((s) => s.key === key)?.ref.name ?? key;
  const pair = entry.form === 'exchange' && entry.toSecurityKey !== null ? `${name(entry.securityKey)} → ${name(entry.toSecurityKey)}` : null;
  const lines = stateLines(entry);
  const transfer = entry.form === 'transfer';
  const investable = transfer && entry.label === 'in' && entry.otherDepot === 'foreign';

  return (
    <li className="document-row" data-entry={entry.key} data-open={open ? 'true' : undefined}>
      <span className="document-cell num">{formatDate(entry.date)}</span>
      <span className="document-cell">
        {t(`statements.entries.label.${entry.label}`)}
        {pair !== null && <span className="document-pair">{pair}</span>}
      </span>
      <span className="document-cell num">{formatQuantity(entry.quantity)}</span>
      <span className="document-cell num">{entry.amountCents === null ? '–' : formatEuro(entry.amountCents)}</span>
      <span className="document-cell document-state">
        {open && entry.choice === null && <strong className="document-todo">{t('statements.entries.openChoice')}</strong>}
        {open && entry.choice !== null && transfer && entry.otherDepot === null && <strong className="document-todo">{t('statements.entries.openDepot')}</strong>}
        {lines.map((line) => <span key={line} className={open ? 'document-todo' : undefined}>{line}</span>)}
      </span>
      <span className="document-cell document-choice">
        <SelectMenu<string>
          label={t('statements.entries.colChoice')}
          className="stacked"
          value={choiceValue(entry.choice)}
          choices={choiceMenu(entry)}
          onChange={(value) => {
            const choice = parseChoice(value);
            if (choice !== null) onEdit('choice', withEntry(decisions, entry.key, { choice }));
          }}
        />
        {transfer && entry.depotFixed === true && (
          <span>{`${t(`statements.entries.${depotField(entry)}`)}: ${depotName(plan, entry.otherDepot)}`}</span>
        )}
        {transfer && entry.depotFixed !== true && (
          <SelectMenu<string>
            label={t(`statements.entries.${depotField(entry)}`)}
            className="stacked"
            value={entry.otherDepot === null ? '' : String(entry.otherDepot)}
            choices={depotMenu(plan, entry)}
            onChange={(value) => {
              if (value === '') return;
              onEdit('depot', withTransferDepot(decisions, plan, entry.key, value === 'foreign' ? 'foreign' : Number(value)));
            }}
          />
        )}
        {investable && (
          <InvestField cents={decision?.investCents} onCommit={(investCents) => onEdit(null, withEntry(decisions, entry.key, { investCents }))} />
        )}
        {entry.estimates !== undefined && entry.estimates.length > 0 && (
          <SelectMenu<string>
            label={t('statements.entries.replaces')}
            className="stacked"
            value={entry.estimateId == null ? 'none' : String(entry.estimateId)}
            choices={[
              { value: 'none', label: t('statements.entries.replacesNone') },
              ...entry.estimates.map((e) => ({
                value: String(e.tradeId),
                label: t('statements.entries.option', { date: formatDate(e.date), n: formatQuantity(e.quantity) }),
              })),
            ]}
            onChange={(value) => onEdit(null, withEntry(decisions, entry.key, { estimate: value === 'none' ? null : Number(value) }))}
          />
        )}
        {entry.booking !== null && entry.booking.candidates.length > 0 && (
          <SelectMenu<string>
            label={t('statements.entries.booking')}
            className="stacked"
            value={bookingValue(entry, decision)}
            choices={bookingMenu(entry, decision)}
            onChange={(value) => {
              if (value === '') return;
              const booking: EntryDecision['booking'] = value === 'none' ? null : parsePick(value);
              onEdit('booking', withEntry(decisions, entry.key, { booking }));
            }}
          />
        )}
      </span>
    </li>
  );
}

/** Zeile im Dokument suchen. */
function findRow(root: HTMLElement | null, key: string): HTMLElement | null {
  return Array.from(root?.querySelectorAll<HTMLElement>('[data-entry]') ?? []).find((el) => el.dataset.entry === key) ?? null;
}

/** Auswahlfeld einer Zeile: sein Knopf trägt Feldname und Wert im Namen. */
function fieldTrigger(row: HTMLElement, field: ChoiceField): HTMLElement | null {
  // Das Depotfeld heißt je nach Richtung Quell- oder Zieldepot.
  const names = field === 'depot' ? (['depot', 'depotFrom'] as const) : [FIELD_LABEL[field]];
  const prefixes = names.map((name) => `${t(`statements.entries.${name}`)}:`);
  return Array.from(row.querySelectorAll<HTMLElement>('button'))
    .find((b) => prefixes.some((prefix) => b.getAttribute('aria-label')?.startsWith(prefix))) ?? null;
}

/** Zustand einer Zeile: Grund, fehlende Stücke und der Stand der Buchung. */
function stateLines(entry: PlannedEntry): string[] {
  const lines: string[] = [];
  const reason = entry.reason === null ? '' : reasonText(entry);
  if (reason !== '') lines.push(reason);
  if (entry.missing > 0) lines.push(t('statements.entries.missing', { n: formatQuantity(entry.missing) }));
  if (entry.booking !== null) {
    const picked = entry.booking.picked;
    const match = picked === null ? undefined : entry.booking.candidates.find((c) => pickValue(c.pick) === pickValue(picked));
    if (match !== undefined) lines.push(t('statements.entries.booked', { date: formatDate(match.date) }));
    else if (entry.booking.candidates.length > 0) lines.push(t('statements.entries.bookingChoose'));
    else lines.push(t('statements.entries.bookingMissing'));
  }
  return lines;
}

function reasonText(entry: PlannedEntry): string {
  switch (entry.reason) {
    case 'estimated': {
      const replaced = entry.estimate === null ? 0 : entry.estimate.from - entry.estimate.to;
      return replaced > 0 ? t('statements.entries.estimated', { n: formatQuantity(replaced) }) : '';
    }
    case 'manual': return t('statements.entries.manual', { date: formatDate(entry.options[0]?.date ?? entry.date) });
    case 'before_opening': return t('statements.entries.before_opening');
    case 'skipped': return t('statements.entries.skipped');
    case 'stornoed': return t('statements.entries.stornoed');
    case 'cancelled': return t('statements.entries.cancelled');
    case 'no_match': return t('statements.entries.no_match');
    case 'same_depot': return t('statements.entries.same_depot');
    case null: return '';
  }
}

/** Menü der Wahl: Storno mit „Entfernen“ und „Behalten“, sonst neu, überspringen und die Ziele zum Ergänzen. */
function choiceMenu(entry: PlannedEntry): MenuChoice<string>[] {
  const menu: MenuChoice<string>[] = [];
  if (entry.choice === null) menu.push({ value: '', label: t('statements.entries.choose') });
  if (entry.form === 'storno') {
    for (const o of entry.options) {
      menu.push({ value: `remove:${o.tradeId}`, label: t('statements.entries.remove'), icon: 'trash', detail: t('statements.entries.option', { date: formatDate(o.date), n: formatQuantity(o.quantity) }) });
    }
    menu.push({ value: 'keep', label: t('statements.entries.keep'), icon: 'check' });
    return menu;
  }
  menu.push({ value: 'new', label: t('statements.entries.new'), icon: 'plus' }, { value: 'skip', label: t('statements.entries.skip'), icon: 'ban' });
  for (const o of entry.options) {
    menu.push({
      value: `fill:${o.tradeId}`,
      icon: 'merge',
      label: t('statements.entries.option', { date: formatDate(o.date), n: formatQuantity(o.quantity) }),
      group: t('statements.entries.fillGroup'),
    });
  }
  return menu;
}

/** Zieldepot eines Übertrags: vorhandene Depots und „Fremdes Depot“. */
function depotMenu(plan: DocumentPlan, entry: PlannedEntry): MenuChoice<string>[] {
  const menu: MenuChoice<string>[] = [];
  if (entry.otherDepot === null) menu.push({ value: '', label: t(`statements.entries.${depotField(entry)}Choose`) });
  // Das eigene Depot ist kein Gegenüber; es bleibt nur stehen, wenn es schon gewählt ist.
  for (const d of plan.depots) {
    if (d.id === entry.otherDepot || (d.id !== entry.depotId && d.archived !== true)) menu.push({ value: String(d.id), label: d.name, icon: 'depot' });
  }
  menu.push({ value: 'foreign', label: t('statements.entries.foreign'), icon: 'wallet' });
  return menu;
}

/** Beim Eingang ist das andere Depot die Quelle, beim Abgang das Ziel. */
const depotField = (entry: PlannedEntry): 'depot' | 'depotFrom' => (entry.label === 'in' ? 'depotFrom' : 'depot');

function depotName(plan: DocumentPlan, depot: number | 'foreign' | null): string {
  if (depot === 'foreign') return t('statements.entries.foreign');
  return plan.depots.find((d) => d.id === depot)?.name ?? '–';
}

/** Buchung: Treffer, „Nicht verknüpfen“, und ein Platzhalter, solange nichts gewählt ist. */
function bookingMenu(entry: PlannedEntry, decision: EntryDecision | undefined): MenuChoice<string>[] {
  const booking = entry.booking;
  const menu: MenuChoice<string>[] = [];
  if (booking === null) return menu;
  if (bookingValue(entry, decision) === '') menu.push({ value: '', label: t('statements.entries.bookingPlaceholder') });
  for (const c of booking.candidates) menu.push({ value: pickValue(c.pick), label: `${formatDate(c.date)} · ${c.text}`, icon: 'link' });
  menu.push({ value: 'none', label: t('statements.entries.bookingNone'), icon: 'unlink' });
  return menu;
}

function bookingValue(entry: PlannedEntry, decision: EntryDecision | undefined): string {
  if (entry.booking?.picked) return pickValue(entry.booking.picked);
  return decision?.booking === null ? 'none' : '';
}

/** Betrag des Eingangs aus einem fremden Depot. Gespeichert wird beim Verlassen des Feldes. */
function InvestField({ cents, onCommit }: { cents: number | null | undefined; onCommit(cents: number | null): void }) {
  const shown = cents === null || cents === undefined ? '' : formatCents(cents);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  const commit = () => {
    if (text.trim() === '') {
      onCommit(null);
      return;
    }
    try {
      onCommit(parseAmountInput(text).cents);
    } catch {
      // Ungültige Eingabe: der gespeicherte Betrag bleibt stehen.
      setText(shown);
    }
  };

  return (
    <label className="document-invest">
      <span>{t('statements.entries.invest')}</span>
      <span className="document-invest-box">
        <input
          type="text"
          inputMode="decimal"
          placeholder={formatCents(0)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        <span aria-hidden="true">€</span>
      </span>
    </label>
  );
}

// Werte der Auswahlfelder: „new“, „skip“, „keep“, „fill:3“, „remove:3“; leer, solange nichts gewählt ist.
function choiceValue(choice: EntryChoice | null): string {
  if (choice === null) return '';
  if (choice.as === 'fill') return `fill:${choice.tradeId}`;
  if (choice.as === 'remove') return `remove:${choice.tradeId}`;
  return choice.as;
}

function parseChoice(value: string): EntryChoice | null {
  const [as, id] = value.split(':');
  if (as === 'fill') return { as: 'fill', tradeId: Number(id) };
  if (as === 'remove') return { as: 'remove', tradeId: Number(id) };
  if (as === 'new' || as === 'skip' || as === 'keep') return { as };
  return null;
}

// Werte der Buchung: „id:5“ oder „row:Schlüssel“.
function pickValue(pick: BookingPick): string {
  return 'id' in pick ? `id:${pick.id}` : `row:${pick.row}`;
}

function parsePick(value: string): BookingPick {
  return value.startsWith('row:') ? { row: value.slice(4) } : { id: Number(value.slice(3)) };
}
