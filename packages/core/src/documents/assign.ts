import { normalizeIban } from '../balances/bankAccounts.ts';
import type { Db } from '../db/database.ts';
import { findSecurity } from '../portfolio/store.ts';
import type { Broker } from '../portfolio/types.ts';
import type { DocumentDecisions, PlannedSecurity } from './planTypes.ts';
import type { BrokerDocument, DepotRef, DocumentFile, SecurityRef } from './types.ts';

export function depotKey(ref: DepotRef): string {
  return `${ref.broker}|${ref.number ?? ''}`;
}

export interface DepotProposal {
  key: string; broker: Broker; number: string; depotId: number | null;
  suggestion: { id: number } | { create: { name: string } }; bankAccountId: number | null; settled: boolean;
}
export interface InterestProposal { iban: string; bankAccountId: number | null; settled: boolean }

const BROKER_NAME: Record<Broker, string> = { trade_republic: 'Trade Republic', scalable: 'Scalable' };

/** Depotangaben eines Dokuments mit der IBAN, die das Dokument nennt. Zinsabrechnungen haben kein Depot. */
function documentDepots(document: BrokerDocument): { ref: DepotRef; iban: string | null }[] {
  switch (document.form) {
    case 'trade': return [{ ref: document.depot, iban: document.iban }];
    case 'storno': return [{ ref: document.trade.depot, iban: document.trade.iban }];
    case 'transfer': case 'exchange': case 'holdings': return [{ ref: document.depot, iban: null }];
    case 'interest': return [];
  }
}

const bankIdByIban = (db: Db, iban: string): number | null =>
  (db.prepare('SELECT id FROM bank_accounts WHERE iban = ?').get(iban) as { id: number } | undefined)?.id ?? null;

/** Schlägt für eine unbekannte Nummer das Depot vor, dessen Bankkonto die IBAN des Dokuments hat, sonst ein neues Depot. */
function proposeDepot(db: Db, ref: DepotRef & { number: string }, iban: string | null): DepotProposal {
  const key = depotKey(ref);
  const known = db.prepare('SELECT depot_id AS depotId FROM depot_numbers WHERE broker = ? AND number = ?')
    .get(ref.broker, ref.number) as { depotId: number } | undefined;
  if (known) {
    const { bankAccountId } = db.prepare('SELECT bank_account_id AS bankAccountId FROM depots WHERE id = ?')
      .get(known.depotId) as { bankAccountId: number | null };
    return { key, broker: ref.broker, number: ref.number, depotId: known.depotId, suggestion: { id: known.depotId }, bankAccountId, settled: true };
  }
  const bankAccountId = iban ? bankIdByIban(db, iban) : null;
  const byBank = bankAccountId === null ? undefined
    : db.prepare('SELECT id FROM depots WHERE bank_account_id = ? AND archived = 0 ORDER BY id LIMIT 1').get(bankAccountId) as { id: number } | undefined;
  if (byBank) return { key, broker: ref.broker, number: ref.number, depotId: null, suggestion: { id: byBank.id }, bankAccountId, settled: false };
  // Der Name ist frei oder belegt; bei belegtem Namen stehen die letzten vier Ziffern dahinter.
  const base = BROKER_NAME[ref.broker];
  const taken = db.prepare('SELECT 1 FROM depots WHERE name = ?').get(base) !== undefined;
  const name = taken ? `${base} ${ref.number.slice(-4)}` : base;
  return { key, broker: ref.broker, number: ref.number, depotId: null, suggestion: { create: { name } }, bankAccountId, settled: false };
}

export function proposeDepots(
  db: Db, files: readonly DocumentFile[], statementIbans: readonly string[],
): { depots: DepotProposal[]; interest: InterestProposal[] } {
  const depots: DepotProposal[] = [];
  const seen = new Set<string>();
  for (const { document } of files) {
    for (const { ref, iban } of documentDepots(document)) {
      // Ohne gedruckte Depotnummer gibt es keinen Eintrag, etwa bei einer Dividende.
      if (ref.number === null) continue;
      const key = depotKey(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      depots.push(proposeDepot(db, { ...ref, number: ref.number }, normalizeIban(iban)));
    }
  }

  const statementSet = new Set(statementIbans.map((iban) => normalizeIban(iban)));
  const interest: InterestProposal[] = [];
  const seenIban = new Set<string>();
  for (const { document } of files) {
    if (document.form !== 'interest') continue;
    const iban = normalizeIban(document.iban) ?? document.iban;
    if (seenIban.has(iban)) continue;
    seenIban.add(iban);
    const bankAccountId = bankIdByIban(db, iban);
    interest.push({ iban, bankAccountId, settled: bankAccountId !== null || statementSet.has(iban) });
  }
  return { depots, interest };
}

export function securityKey(ref: SecurityRef): string {
  const isin = ref.isin?.trim();
  if (isin) return `isin:${isin.toLowerCase()}`;
  const symbol = ref.symbol?.trim();
  if (symbol) return `symbol:${symbol.toLowerCase()}`;
  return `name:${ref.name.trim().toLowerCase()}`;
}

/**
 * Ordnet jedes Wertpapier des Dokuments zu: Entscheidung nach Schlüssel, sonst Treffer (ISIN, Symbol, Alias, Name), sonst neu.
 * Gleiche Schlüssel ergeben einen Eintrag.
 */
export function assignSecurities(
  db: Db, refs: readonly SecurityRef[], choices: DocumentDecisions['securities'] = {},
): PlannedSecurity[] {
  const planned: PlannedSecurity[] = [];
  const keys = new Set<string>();
  const createdNames = new Set<string>();
  for (const ref of refs) {
    const key = securityKey(ref);
    if (keys.has(key)) continue;
    keys.add(key);
    const chosen = choices?.[key];
    const hit = chosen ? null : findSecurity(db, { name: ref.name, isin: ref.isin, symbol: ref.symbol });
    const target = chosen ?? (hit ? { id: hit.id } : { create: { name: newSecurityName(db, ref, createdNames) } });
    if ('create' in target) createdNames.add(target.create.name.toLowerCase());
    planned.push({ key, ref, target, known: 'id' in target });
  }
  return planned;
}

/** Name für ein neues Wertpapier. Ist er belegt, steht die ISIN (sonst das Kürzel) dahinter. */
function newSecurityName(db: Db, ref: SecurityRef, createdNames: Set<string>): string {
  const name = ref.name.trim();
  const taken = (candidate: string): boolean =>
    db.prepare('SELECT 1 FROM securities WHERE name = ?').get(candidate) !== undefined || createdNames.has(candidate.toLowerCase());
  if (!taken(name)) return name;
  const suffix = ref.isin?.trim() || ref.symbol?.trim() || null;
  return suffix ? `${name} (${suffix})` : name;
}
