import type {
  DepotChoices,
  DepotProposal,
  DocumentDecisions,
  DocumentPlan,
  EntryDecision,
  InterestProposal,
  PlannedEntry,
  PlannedSecurity,
} from '@mosaix/core/documents';
import type { StatementPlan } from '@mosaix/core/statements';
import type { UploadedStatement } from '../api/statements';
import { effective, type Decisions } from './rowsModel';
import type { DraftGroup } from './groupsModel';

/** Art einer hochgeladenen Datei: Kontoauszug, Einlagebestätigung oder Broker-Beleg. */
export type FileKind = 'statement' | 'confirmation' | 'document';

/** Art einer Datei nach den Feldern der Antwort; ein Beleg trägt Eckdaten, eine Bestätigung ihren Schlüssel. */
export function kindOf(file: UploadedStatement): FileKind {
  if (file.document) return 'document';
  if (file.confirmation) return 'confirmation';
  return 'statement';
}

/** Position in der Sitzung: zählt nur angenommene Kontoauszüge davor. */
export function sessionIndex(files: readonly UploadedStatement[], index: number): number {
  return files.slice(0, index).filter((f) => f.accepted && kindOf(f) === 'statement').length;
}

/** Vorschläge zu den Broker-Belegen der Sitzung: Depots und Bankkonten der Zinsabrechnungen. */
export interface DocumentProposals {
  depots: DepotProposal[];
  interest: InterestProposal[];
}

/** Wahl je Depot (Schlüssel des Depots) und je Zins-IBAN; das Bankkonto als Id. */
export interface DocumentChoices {
  depots: DepotChoices;
  interestAccounts: Record<string, number>;
}

/** Vorauswahl: Vorschlag je Depot, Bankkonto je Zins-IBAN, soweit der Server eines kennt. */
export function initialDocumentChoices(proposals: DocumentProposals): DocumentChoices {
  const depots: DepotChoices = Object.fromEntries(proposals.depots.map((d) => [d.key, d.suggestion]));
  const interestAccounts: Record<string, number> = {};
  for (const i of proposals.interest) {
    if (i.bankAccountId !== null) interestAccounts[i.iban] = i.bankAccountId;
  }
  return { depots, interestAccounts };
}

/** Offen ist, was die Sitzung noch nicht kennt. Ist alles bekannt, entfällt der Schritt. */
export function documentsOpen(proposals: DocumentProposals): boolean {
  return proposals.depots.some((d) => !d.settled) || proposals.interest.some((i) => !i.settled);
}

/** Fehlt noch eine Wahl für ein offenes Depot oder Zinskonto, oder hat ein neues Depot keinen Namen. */
export function documentChoicesMissing(proposals: DocumentProposals, choices: DocumentChoices): boolean {
  const depotMissing = proposals.depots.some((d) => {
    if (d.settled) return false;
    const choice = choices.depots[d.key] as DepotChoices[string] | undefined;
    if (choice === undefined) return true;
    return 'create' in choice && choice.create.name.trim() === '';
  });
  const interestMissing = proposals.interest.some((i) => !i.settled && choices.interestAccounts[i.iban] === undefined);
  return depotMissing || interestMissing;
}

/** Eine Gruppe der Vorgänge je Wertpapier; open zählt die offenen Vorgänge der Gruppe. */
export interface EntryGroup { security: PlannedSecurity; entries: PlannedEntry[]; open: number }

/** Offen ist ein Vorgang ohne Wahl, mit fehlenden Stücken oder mit einem Übertrag ohne Zieldepot. */
export function isOpenEntry(entry: PlannedEntry): boolean {
  return entry.choice === null || entry.missing > 0 || (entry.form === 'transfer' && entry.otherDepot === null && entry.choice.as !== 'skip');
}

/** Gruppen je Wertpapier: offene zuerst, dann nach Name; je Gruppe die neuesten Vorgänge zuerst. */
export function groupEntries(plan: DocumentPlan): EntryGroup[] {
  const bySecurity = new Map<string, PlannedEntry[]>();
  for (const entry of plan.entries) {
    const list = bySecurity.get(entry.securityKey) ?? [];
    list.push(entry);
    bySecurity.set(entry.securityKey, list);
  }
  const groups: EntryGroup[] = [...bySecurity].map(([key, entries]) => {
    // Ein Wertpapier ohne Eintrag im Plan bekommt einen Platzhalter mit dem Schlüssel als Namen.
    const security = plan.securities.find((s) => s.key === key)
      ?? { key, ref: { name: key, isin: null, symbol: null }, target: { create: { name: key } }, known: false };
    const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
    return { security, entries: sorted, open: sorted.filter(isOpenEntry).length };
  });
  return groups.sort((a, b) => {
    if ((a.open > 0) !== (b.open > 0)) return a.open > 0 ? -1 : 1;
    return a.security.ref.name.localeCompare(b.security.ref.name, 'de');
  });
}

/** Zeilen des Auszugs, die als Einzelbuchung an den Plan gehen: neu gebucht und nicht Teil einer Gruppe. Übersprungene und gruppierte fallen weg. */
export function documentRowKeys(plan: StatementPlan, decisions: Decisions, groups: readonly DraftGroup[]): string[] {
  const grouped = new Set(groups.flatMap((g) => g.keys));
  return plan.statements
    .flatMap((s) => s.rows)
    .filter((row) => !grouped.has(row.key) && effective(row, decisions[row.key]).booking === 'new')
    .map((row) => row.key);
}

/** Neue Entscheidung für einen Vorgang; die übrigen Felder des Vorgangs bleiben erhalten. */
export function withEntry(d: DocumentDecisions, key: string, change: Partial<EntryDecision>): DocumentDecisions {
  return { ...d, entries: { ...d.entries, [key]: { ...d.entries?.[key], ...change } } };
}

/** Schlüssel ohne die Position: Art, Richtung und Referenz eines Übertrags. Alle Positionen eines Belegs teilen ihn. */
function documentPart(key: string): string {
  return key.split('|').slice(0, 3).join('|');
}

/** Zieldepot für einen Übertrag; gilt für alle Positionen desselben Belegs. */
export function withTransferDepot(d: DocumentDecisions, plan: DocumentPlan, key: string, depot: number | 'foreign'): DocumentDecisions {
  const part = documentPart(key);
  const keys = new Set<string>([key]);
  for (const entry of plan.entries) {
    if (entry.form === 'transfer' && documentPart(entry.key) === part) keys.add(entry.key);
  }
  let next = d;
  for (const k of keys) next = withEntry(next, k, { otherDepot: depot });
  return next;
}

/** Alle Kurs-Konflikte aller Auszüge auf eine Wahl. Neue Kurse bleiben, wie sie sind. */
export function allPrices(d: DocumentDecisions, plan: DocumentPlan, choice: 'take' | 'keep'): DocumentDecisions {
  const changes: Record<string, 'take' | 'keep'> = {};
  for (const item of plan.holdings) {
    for (const price of item.prices) if (price.state === 'conflict') changes[price.key] = choice;
  }
  return Object.keys(changes).length === 0 ? d : { ...d, prices: { ...d.prices, ...changes } };
}

/** Alle Stückabweichungen aller Auszüge auf eine Wahl. Eine Zeile mit „Zuordnen“ bleibt stehen. */
export function allQuantities(d: DocumentDecisions, plan: DocumentPlan, choice: 'add' | 'leave'): DocumentDecisions {
  const changes: Record<string, 'add' | 'leave'> = {};
  for (const item of plan.holdings) {
    for (const quantity of item.quantities) {
      if (d.quantities?.[quantity.key] === 'assign' || (choice === 'add' && quantity.noPrice)) continue;
      changes[quantity.key] = choice;
    }
  }
  return Object.keys(changes).length === 0 ? d : { ...d, quantities: { ...d.quantities, ...changes } };
}
