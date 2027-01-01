import type { Db } from '../db/database';
import { createBankAccount, listBankAccounts, updateBankAccount } from '../balances/bankAccounts';
import { statementBalanceOp } from '../balances/actions';
import { balanceReport } from '../balances/report';
import { inputFromTransaction } from '../import/commit';
import { NotFoundError, UnresolvedConflictsError } from '../errors';
import { createAccount } from '../ledger/accounts';
import type { LedgerHistory } from '../ledger/history';
import { rememberedCategory, TRANSFER_CATEGORY } from '../ledger/metaCategory';
import { getTransaction } from '../ledger/transactions';
import { combineParts, joinNotes, mainPart } from '../ledger/combine';
import type { BookingRef, LedgerOp, SourceRef, StateOp, StatementInput, StatementLineInput } from '../ledger/types';
import { dropIgnored, proposeStatementAccounts, type AccountChoices, type ResolvedChoices, type LedgerTarget, type StatementFile } from './accounts.ts';
import { groupCheck, rowPart, type StatementGroup } from './groups.ts';
import { monthStands, planStatements, type BookingChoice, type RowDecision, type StatementRow } from './plan.ts';
import { confirmationOps, type ConfirmationDecisions, type ConfirmationFile } from './confirmations.ts';
import { assertDocuments, documentOps, type DocumentEvaluation } from '../documents/commit.ts';
import type { DocumentInput, ImportRow } from '../documents/planTypes.ts';

export type { RowDecision };
export interface StatementCommitRequest {
  files: StatementFile[]; accounts: AccountChoices; decisions: Record<string, RowDecision>; groups?: StatementGroup[];
  confirmations?: { files: ConfirmationFile[]; decisions: ConfirmationDecisions };
  // Broker-Dokumente desselben Imports. rows: Schlüssel der Auszugszeilen, die einzeln neu gebucht werden.
  documents?: Omit<DocumentInput, 'rows' | 'statementIbans'> & { rows: string[] };
}
export interface StatementCommitResult {
  created: number; linked: number; skipped: number; pairs: number; balances: number; conflicts: number;
  deposits: number;                                   // übernommene Bestätigungen (Festgelder neu, ergänzt oder aufgeteilt)
  trades: number; prices: number; rates: number;      // übernommene Vorgänge, Kurse und Zinssätze der Dokumente
  needsSplit: boolean; month: string | null;          // letzter Monat mit Umsatz oder Stand
  backupFile: string; canUndo: boolean; canRedo: boolean;
}

// Schlüssel einer gespeicherten Auszugszeile im Plan: `source:<id>`.
const SOURCE_PREFIX = 'source:';

const normIban = (iban: string): string => iban.replace(/\s+/g, '').toUpperCase();

/**
 * Übernimmt die Auszüge samt Entscheidungen als ein Undo-Schritt. Alle Entscheidungen werden vor der Sicherung
 * geprüft; jede Ablehnung wirft UnresolvedConflictsError, bevor etwas geschrieben wird.
 */
export function commitStatements(db: Db, history: LedgerHistory, backup: () => string, request: StatementCommitRequest): StatementCommitResult {
  // Ignorierte Konten gehören nicht zum Import: weder Plan noch Konten noch Dateien sehen sie.
  const dropped = dropIgnored(request.files, request.accounts);
  const req: { files: StatementFile[]; accounts: ResolvedChoices; decisions: Record<string, RowDecision> } =
    { files: dropped.files, accounts: dropped.choices, decisions: request.decisions };
  // 1. Plan neu berechnen und Entscheidungen prüfen.
  const plan = planStatements(db, req.files, req.accounts);
  const rows = plan.statements.flatMap((st) => st.rows.map((row) => ({ st, row })));
  const rowByKey = new Map(rows.map(({ row }) => [row.key, row]));
  for (const key of Object.keys(req.decisions)) {
    if (!rowByKey.has(key)) throw new UnresolvedConflictsError('Eine Entscheidung passt zu keiner Zeile.');
  }
  const decisionOf = (key: string): RowDecision => req.decisions[key] ?? {};

  // Gewählte Buchung je Zeile. Ohne Entscheidung gilt die Vorgabe der Vorschau.
  const choiceOf = new Map<string, BookingChoice>();
  const linkedIds = new Set<number>();
  for (const { row } of rows) {
    const decision = decisionOf(row.key);
    if (row.open.includes('booking') && decision.booking === undefined) {
      throw new UnresolvedConflictsError('Für diese Zeile fehlt eine Entscheidung.');
    }
    if (row.open.includes('partner') && decision.partner === undefined) {
      throw new UnresolvedConflictsError('Für diese Zeile fehlt eine Entscheidung.');
    }
    const choice = decision.booking ?? row.booking;
    if (choice === null) throw new UnresolvedConflictsError('Für diese Zeile fehlt eine Entscheidung.');
    if (typeof choice === 'object') {
      const id = choice.link;
      if (row.previous !== null || !row.candidates.some((c) => c.transactionId === id)) {
        throw new UnresolvedConflictsError('Die verknüpfte Buchung passt nicht zur Zeile. Bitte die Vorschau neu laden.');
      }
      if (linkedIds.has(id)) throw new UnresolvedConflictsError('Dieselbe Buchung ist zweimal verknüpft.');
      linkedIds.add(id);
    }
    choiceOf.set(row.key, choice);
  }

  // Gruppen: Alle Prüfungen vor der Sicherung. Eine Zeile gehört höchstens zu einer Gruppe.
  const conflict = (message: string) => new UnresolvedConflictsError(message);
  const groupByKey = new Map<string, StatementGroup>();
  for (const group of request.groups ?? []) {
    if ([...group.text].length > 200) throw conflict('Der Text der Gruppe ist zu lang.');
    for (const key of group.keys) {
      if (!rowByKey.has(key)) throw conflict('Eine Gruppe passt zu keiner Zeile.');
      if (groupByKey.has(key)) throw conflict('Eine Zeile steht in zwei Gruppen.');
      if (choiceOf.get(key) !== 'new') throw conflict('Eine Zeile der Gruppe wird nicht neu gebucht.');
      groupByKey.set(key, group);
    }
    const { block, candidates } = groupCheck(db, plan, group.keys, req.decisions);
    if (block !== null) throw conflict('Die Zeilen lassen sich nicht zusammenrechnen.');
    if (group.booking !== 'new') {
      const id = group.booking.link;
      if (!candidates.some((c) => c.transactionId === id)) throw conflict('Die verknüpfte Buchung passt nicht zur Gruppe.');
      if (linkedIds.has(id)) throw conflict('Dieselbe Buchung ist zweimal verknüpft.');
      linkedIds.add(id);
    }
  }
  const isSkip = (key: string): boolean => choiceOf.get(key) === 'skip';

  // Paare: Eine Seite nennt die andere, und diese sagt nicht ausdrücklich etwas anderes. Übersprungene Seiten bilden kein Paar.
  const partnerEff = (row: StatementRow): string | null => {
    const partner = decisionOf(row.key).partner;
    return partner === undefined ? row.partner : partner;
  };
  const contradiction = (): UnresolvedConflictsError => new UnresolvedConflictsError('Die Partner der Zeilen widersprechen sich.');
  const partnerOf = new Map<string, string>();
  const pairKeys: [string, string][] = [];
  for (const { row } of rows) {
    if (row.previous !== null || isSkip(row.key)) continue;
    const partner = partnerEff(row);
    if (partner === null) continue;
    if (!row.partners.some((c) => c.key === partner)) throw new UnresolvedConflictsError('Der Partner ist kein Kandidat.');
    const other = rowByKey.get(partner);
    if (other === undefined) {
      const sourceId = Number(partner.slice(SOURCE_PREFIX.length));
      const stored = db.prepare('SELECT transaction_id, transfer_source_id FROM statement_sources WHERE id = ?')
        .get(sourceId) as { transaction_id: number | null; transfer_source_id: number | null } | undefined;
      if (!stored || stored.transaction_id === null || stored.transfer_source_id !== null) {
        throw new UnresolvedConflictsError('Die Gegenbuchung hat schon ein Paar.');
      }
    } else {
      if (isSkip(partner)) continue;
      const back = partnerEff(other);
      if (back !== row.key && (back !== null || decisionOf(other.key).partner === null)) throw contradiction();
    }
    if (partnerOf.get(row.key) === partner) continue;
    if (partnerOf.has(row.key) || partnerOf.has(partner)) throw contradiction();
    partnerOf.set(row.key, partner);
    partnerOf.set(partner, row.key);
    pairKeys.push([row.key, partner]);
  }
  if (pairKeys.some(([a, b]) => groupByKey.has(a) || groupByKey.has(b))) throw conflict('Eine Zeile der Gruppe gehört zu einem Übertrag.');
  const paired = (key: string): boolean => partnerOf.has(key);

  // Übertragskategorie nur, wenn eine neue Buchung oder eine gespeicherte Paarhälfte sie braucht. Gruppenzeilen zählen nicht mit.
  const needsTransfer = pairKeys.length > 0 || rows.some(({ row }) => choiceOf.get(row.key) === 'new'
    && !groupByKey.has(row.key) && decisionOf(row.key).categoryId === undefined && (row.ownTransfer || paired(row.key)));

  // Bestätigungen werden vor der Sicherung geprüft und in Operationen übersetzt; sie werfen bei Problemen, bevor etwas geschrieben wird.
  const confirmed = request.confirmations
    ? confirmationOps(db, request.confirmations.files, request.confirmations.decisions)
    : { ops: [], count: 0 };

  // Dokumente: Zeilen für den Abgleich bilden, dann alles prüfen, bevor etwas geschrieben wird.
  const docRequest = request.documents;
  const stOf = new Map(rows.map(({ st, row }) => [row.key, st] as const));
  let docInput: DocumentInput | null = null;
  let evaluated: DocumentEvaluation | null = null;
  if (docRequest) {
    const importRows: ImportRow[] = docRequest.rows.map((key) => {
      const row = rowByKey.get(key);
      const st = stOf.get(key);
      if (!row || !st) throw conflict('Eine Zeile passt zu keinem Auszug.');
      if (choiceOf.get(key) !== 'new' || groupByKey.has(key)) throw conflict('Diese Zeile lässt sich nicht mit einem Dokument verknüpfen.');
      return {
        key, iban: st.iban, accountId: typeof st.account === 'number' ? st.account : null,
        date: row.bookingDate, cents: row.cents, text: decisionOf(key).text ?? row.text,
      };
    });
    docInput = { ...docRequest, rows: importRows, statementIbans: [...new Set(plan.statements.map((st) => st.iban))] };
    evaluated = assertDocuments(db, docInput);
  }

  // 2. Sicherung vor jedem Schreiben.
  const backupFile = backup();

  // 3. Konten, Bankkonten, Dateien und Übertragskategorie in einer Transaktion.
  const ids = db.transaction(() => {
    const ledgerIds = new Map<string, number>();
    const ledgerOf = (target: LedgerTarget): number => {
      if (typeof target === 'number') return target;
      const known = ledgerIds.get(target);
      if (known !== undefined) return known;
      const id = createAccount(db, target.slice('new:'.length)).id;
      ledgerIds.set(target, id);
      return id;
    };
    for (const st of plan.statements) ledgerOf(st.account);

    const bankIds = new Map<string, number>();
    for (const proposal of proposeStatementAccounts(db, req.files)) {
      if (proposal.settled) {
        bankIds.set(proposal.iban, proposal.bankAccountId!);
        continue;
      }
      const choice = req.accounts[proposal.iban]!;
      if ('bankAccountId' in choice.bank) {
        const id = choice.bank.bankAccountId;
        const bank = listBankAccounts(db).find((b) => b.id === id);
        if (!bank) throw new NotFoundError('Das Bankkonto wurde nicht gefunden.');
        if (bank.iban === null) {
          updateBankAccount(db, id, {
            iban: proposal.iban,
            institution: bank.institution ?? proposal.institution,
            accountId: bank.accountId ?? ledgerOf(choice.account),
          });
        }
        bankIds.set(proposal.iban, id);
      } else {
        // Angelegt wird mit der gewählten Art; ohne Art wurde schon in planStatements abgelehnt.
        const kind = choice.bank.create.kind ?? null;
        if (kind === null) throw new UnresolvedConflictsError('Für das neue Bankkonto fehlt die Art.');
        const created = createBankAccount(db, {
          name: choice.bank.create.name,
          iban: proposal.iban,
          institution: proposal.institution,
          kind,
          accountId: ledgerOf(choice.account),
        });
        bankIds.set(proposal.iban, created.id);
      }
    }

    // Gleicher Dateiinhalt wird nur einmal gespeichert.
    const fileIds = new Map<string, number>();
    for (const file of req.files) {
      if (fileIds.has(file.sha256)) continue;
      const existing = db.prepare('SELECT id FROM import_files WHERE sha256 = ?').get(file.sha256) as { id: number } | undefined;
      if (existing) {
        fileIds.set(file.sha256, existing.id);
        continue;
      }
      const info = db.prepare('INSERT INTO import_files (file_name, sha256, imported_at, content) VALUES (?, ?, ?, ?)')
        .run(file.fileName, file.sha256, new Date().toISOString(), Buffer.from(file.data));
      fileIds.set(file.sha256, Number(info.lastInsertRowid));
    }

    // Bankkonten der Zinsabrechnungen ohne IBAN bekommen sie wie bei Auszügen.
    for (const [iban, bankAccountId] of Object.entries(docRequest?.interestAccounts ?? {})) {
      const bank = listBankAccounts(db).find((b) => b.id === bankAccountId);
      if (!bank) throw new NotFoundError('Das Bankkonto wurde nicht gefunden.');
      if (bank.iban === null) {
        updateBankAccount(db, bankAccountId, { iban: normIban(iban), institution: bank.institution, accountId: bank.accountId });
      }
    }

    const transferId = needsTransfer ? rememberedCategory(db, TRANSFER_CATEGORY.key, TRANSFER_CATEGORY.name) : null;
    return { ledgerIds, bankIds, fileIds, transferId };
  })();
  const ledgerIdOf = (target: LedgerTarget): number => (typeof target === 'number' ? target : ids.ledgerIds.get(target)!);
  // Buchung je Zeile dieses Batches, für die Verknüpfung der Dokumente.
  const bookingByRow = new Map<string, BookingRef>();
  const interestIds = new Map(Object.entries(docRequest?.interestAccounts ?? {}).map(([iban, id]) => [normIban(iban), id] as const));
  const bankIdOf = (iban: string): number | null => {
    const key = normIban(iban);
    const known = ids.bankIds.get(key) ?? interestIds.get(key) ?? null;
    if (known !== null) return known;
    const row = db.prepare('SELECT id FROM bank_accounts WHERE iban = ?').get(key) as { id: number } | undefined;
    return row?.id ?? null;
  };

  // 4. Operationen: Buchungen, Verknüpfungen, Auszüge, Stände und Übertragskategorien als ein Undo-Schritt.
  const ops: LedgerOp[] = [];
  const stateOps: StateOp[] = [];
  const statementInputs: StatementInput[] = [];
  const rebook: { sourceId: number; booking: BookingRef; skipped: boolean; line?: number | null }[] = [];
  const refOf = new Map<string, SourceRef>();
  let createdCount = 0;
  let linked = 0;
  let skipped = 0;
  let balances = 0;
  let conflicts = 0;

  const newBooking = (row: StatementRow, accountId: number, categoryId: number | null, text: string): BookingRef => {
    ops.push({
      type: 'create',
      input: {
        date: row.bookingDate, dateIsEstimated: false, accountId, text, note: row.rawText,
        lines: [{ categoryId, amountCents: row.cents }],
      },
    });
    return { create: createdCount++ };
  };

  // Gruppe: Bei ihrer ersten Zeile gebucht, danach aus dem Speicher gelesen.
  const booked = new Map<StatementGroup, { booking: BookingRef; lineOf: Map<string, number | null> }>();
  const bookGroup = (group: StatementGroup, accountId: number) => {
    const known = booked.get(group);
    if (known) return known;
    const members = group.keys.map((key) => rowByKey.get(key)!);
    const parts = members.map((row) => rowPart(row, accountId, group.text, decisionOf(row.key)));
    const lineOf = new Map<string, number | null>();
    let booking: BookingRef;
    if (group.booking === 'new') {
      const combined = combineParts(parts);
      ops.push({ type: 'create', input: combined.input });
      booking = { create: createdCount++ };
      members.forEach((row, i) => lineOf.set(row.key, combined.lineOf[i]![0]!));
    } else {
      const tx = getTransaction(db, group.booking.link);
      ops.push({
        type: 'update',
        id: tx.id,
        input: {
          ...inputFromTransaction(tx),
          date: members[mainPart(parts)]!.bookingDate,
          dateIsEstimated: false,
          note: joinNotes([tx.note, ...members.map((row) => row.rawText)]),
        },
      });
      booking = { id: tx.id };
      linked++;
      for (const row of members) {
        const same = tx.lines.flatMap((l, i) => (l.amountCents === row.cents ? [i] : []));
        lineOf.set(row.key, tx.lines.length === 1 ? 0 : same.length === 1 ? same[0]! : null);
      }
    }
    const entry = { booking, lineOf };
    booked.set(group, entry);
    return entry;
  };

  for (const st of plan.statements) {
    const file = req.files.find((f) => f.fileName === st.fileName)!;
    const account = file.statement.accounts.find((a) => a.iban === st.iban && a.from === st.from && a.to === st.to)!;
    const bankAccountId = ids.bankIds.get(st.iban)!;
    const accountId = ledgerIdOf(st.account);
    const lines: StatementLineInput[] = [];
    for (const row of st.rows) {
      const choice = choiceOf.get(row.key)!;
      const decision = decisionOf(row.key);
      const isTransfer = row.ownTransfer || paired(row.key);
      const categoryId = decision.categoryId !== undefined ? decision.categoryId : (isTransfer ? ids.transferId : null);
      const text = decision.text ?? row.text;
      let booking: BookingRef = null;
      let line: number | null = null;
      const group = groupByKey.get(row.key);
      if (group) {
        const entry = bookGroup(group, accountId);
        booking = entry.booking;
        line = entry.lineOf.get(row.key) ?? null;
      } else if (choice === 'new') {
        booking = newBooking(row, accountId, categoryId, text);
      } else if (typeof choice === 'object') {
        // Verknüpfen: Datum und Notiz kommen aus dem Auszug, Text, Kategorie und Teilzeilen bleiben.
        const tx = getTransaction(db, choice.link);
        const input = inputFromTransaction(tx);
        ops.push({
          type: 'update',
          id: tx.id,
          input: {
            ...input,
            date: row.bookingDate,
            dateIsEstimated: false,
            note: tx.note === '' ? row.rawText : `${tx.note}\n${row.rawText}`,
          },
        });
        booking = { id: tx.id };
      }
      bookingByRow.set(row.key, booking);
      if (row.previous !== null) {
        // Gelöschte oder übersprungene Zeile: nur eine neue Buchung wird nachgetragen.
        if (booking !== null) rebook.push({ sourceId: row.sourceId!, booking, skipped: false, line });
        continue;
      }
      if (choice === 'skip') skipped++;
      if (typeof choice === 'object') linked++;
      const [, fingerprint, occurrence] = row.key.split('|');
      lines.push({
        bookingDate: row.bookingDate, valueDate: row.valueDate, cents: row.cents, counterparty: row.counterparty,
        counterpartyIban: row.counterpartyIban, operation: row.operation, purpose: row.purpose, rawText: row.rawText,
        fingerprint: fingerprint!, occurrence: Number(occurrence), skipped: choice === 'skip', booking, line,
      });
      refOf.set(row.key, { statement: statementInputs.length, line: lines.length - 1 });
    }

    const periodExists = db.prepare('SELECT 1 FROM statements WHERE bank_account_id = ? AND period_from = ? AND period_to = ?')
      .get(bankAccountId, st.from, st.to) !== undefined;
    if (lines.length > 0 || !periodExists) {
      statementInputs.push({
        bankAccountId, from: st.from, to: st.to, openingCents: account.openingCents, closingCents: account.closingCents,
        fileId: ids.fileIds.get(file.sha256)!, lines,
      });
    }

    // Monatsstände: ein Stand, der schon mit diesem Betrag gespeichert ist, wird nicht erneut geschrieben.
    for (const stand of monthStands(account)) {
      const stored = db.prepare('SELECT statement_cents FROM balance_checks WHERE bank_account_id = ? AND month = ?')
        .get(bankAccountId, stand.month) as { statement_cents: number | null } | undefined;
      const { op, conflict } = statementBalanceOp(db, bankAccountId, stand.month, stand.cents);
      if (conflict) conflicts++;
      if (op !== null && stored?.statement_cents !== stand.cents) {
        stateOps.push(op);
        balances++;
      }
    }
  }

  // Paare nach den Auszugszeilen; gespeicherte Paarhälften bekommen die Übertragskategorie nur, wenn sie noch keine haben.
  const sideRef = (key: string): SourceRef => (key.startsWith(SOURCE_PREFIX)
    ? { sourceId: Number(key.slice(SOURCE_PREFIX.length)) }
    : refOf.get(key)!);
  const pairRefs: [SourceRef, SourceRef][] = pairKeys.map(([a, b]) => [sideRef(a), sideRef(b)]);
  for (const [, b] of pairKeys) {
    if (!b.startsWith(SOURCE_PREFIX)) continue;
    const txId = (db.prepare('SELECT transaction_id FROM statement_sources WHERE id = ?')
      .get(Number(b.slice(SOURCE_PREFIX.length))) as { transaction_id: number }).transaction_id;
    const tx = getTransaction(db, txId);
    const hasExcel = db.prepare('SELECT 1 FROM import_sources WHERE transaction_id = ?').get(txId) !== undefined;
    if (tx.lines.length !== 1 || tx.lines[0]!.categoryId !== null || hasExcel) continue;
    const input = inputFromTransaction(tx);
    input.lines[0] = { ...input.lines[0]!, categoryId: ids.transferId };
    ops.push({ type: 'update', id: txId, input });
  }
  if (statementInputs.length > 0 || rebook.length > 0 || pairRefs.length > 0) {
    ops.push({ type: 'importStatements', statements: statementInputs, rebook, pairs: pairRefs });
  }

  const months = [
    ...rows.map(({ row }) => row.bookingDate.slice(0, 7)),
    ...plan.statements.flatMap((st) => st.stands.map((s) => s.month)),
  ].sort();
  const month = months.length > 0 ? months[months.length - 1]! : null;

  // Dokumente nach den Buchungen: ihre Verknüpfungen zeigen auf Buchungen des Batches.
  const documents = docInput && evaluated
    ? documentOps(db, docInput, {
      bookingOf: (key) => {
        if (!bookingByRow.has(key)) throw conflict('Diese Zeile wird nicht neu gebucht.');
        return bookingByRow.get(key)!;
      },
      bankIdOf,
    }, evaluated)
    : { ops: [], trades: 0, prices: 0, rates: 0 };

  // Auszüge, Bestätigungen und Dokumente zusammen in einem Batch: ein Undo-Schritt.
  const result = history.apply([...ops, ...stateOps, ...confirmed.ops, ...documents.ops]);
  return {
    trades: documents.trades,
    prices: documents.prices,
    rates: documents.rates,
    created: result.created.length,
    linked,
    skipped,
    pairs: pairKeys.length,
    balances,
    conflicts,
    deposits: confirmed.count,
    needsSplit: month !== null && balanceReport(db, month).needsSplit,
    month,
    backupFile,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  };
}
