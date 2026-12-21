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
import type { BookingRef, LedgerOp, SourceRef, StateOp, StatementInput, StatementLineInput } from '../ledger/types';
import { dropIgnored, proposeStatementAccounts, type AccountChoices, type ResolvedChoices, type LedgerTarget, type StatementFile } from './accounts.ts';
import { monthStands, planStatements, type BookingChoice, type StatementRow } from './plan.ts';

export interface RowDecision { booking?: BookingChoice; partner?: string | null; text?: string; categoryId?: number | null }
export interface StatementCommitRequest { files: StatementFile[]; accounts: AccountChoices; decisions: Record<string, RowDecision> }
export interface StatementCommitResult {
  created: number; linked: number; skipped: number; pairs: number; balances: number; conflicts: number;
  needsSplit: boolean; month: string | null;          // letzter Monat mit Umsatz oder Stand
  backupFile: string; canUndo: boolean; canRedo: boolean;
}

// Schlüssel einer gespeicherten Auszugszeile im Plan: `source:<id>`.
const SOURCE_PREFIX = 'source:';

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
  const paired = (key: string): boolean => partnerOf.has(key);

  // Übertragskategorie nur, wenn eine neue Buchung oder eine gespeicherte Paarhälfte sie braucht.
  const needsTransfer = pairKeys.length > 0 || rows.some(({ row }) => choiceOf.get(row.key) === 'new'
    && decisionOf(row.key).categoryId === undefined && (row.ownTransfer || paired(row.key)));

  // Konten ohne erkennbare Art bleiben offen: nichts wird angelegt.
  if (proposeStatementAccounts(db, req.files).some((p) => !p.settled && p.kind === null)) {
    throw new UnresolvedConflictsError('Für ein Konto fehlt die Art. Bitte die Kontozuordnung prüfen.');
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
      if (proposal.kind === null) throw new UnresolvedConflictsError('Für ein Konto fehlt die Art.');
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
        const created = createBankAccount(db, {
          name: choice.bank.create.name,
          iban: proposal.iban,
          institution: proposal.institution,
          kind: proposal.kind,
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

    const transferId = needsTransfer ? rememberedCategory(db, TRANSFER_CATEGORY.key, TRANSFER_CATEGORY.name) : null;
    return { ledgerIds, bankIds, fileIds, transferId };
  })();
  const ledgerIdOf = (target: LedgerTarget): number => (typeof target === 'number' ? target : ids.ledgerIds.get(target)!);

  // 4. Operationen: Buchungen, Verknüpfungen, Auszüge, Stände und Übertragskategorien als ein Undo-Schritt.
  const ops: LedgerOp[] = [];
  const stateOps: StateOp[] = [];
  const statementInputs: StatementInput[] = [];
  const rebook: { sourceId: number; booking: BookingRef; skipped: boolean }[] = [];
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
      if (choice === 'new') {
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
      if (row.previous !== null) {
        // Gelöschte oder übersprungene Zeile: nur eine neue Buchung wird nachgetragen.
        if (booking !== null) rebook.push({ sourceId: row.sourceId!, booking, skipped: false });
        continue;
      }
      if (choice === 'skip') skipped++;
      if (typeof choice === 'object') linked++;
      const [, fingerprint, occurrence] = row.key.split('|');
      lines.push({
        bookingDate: row.bookingDate, valueDate: row.valueDate, cents: row.cents, counterparty: row.counterparty,
        counterpartyIban: row.counterpartyIban, operation: row.operation, purpose: row.purpose, rawText: row.rawText,
        fingerprint: fingerprint!, occurrence: Number(occurrence), skipped: choice === 'skip', booking,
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

  const result = history.apply([...ops, ...stateOps]);
  return {
    created: result.created.length,
    linked,
    skipped,
    pairs: pairKeys.length,
    balances,
    conflicts,
    needsSplit: month !== null && balanceReport(db, month).needsSplit,
    month,
    backupFile,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  };
}
