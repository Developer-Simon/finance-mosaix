export interface SheetColumn { col: number; letter: string; main: string; sub: string; label: string }
// label = normalizeLabel(main) + '/' + normalizeLabel(sub); main '' → '' (Anzeige „Ohne Gruppe“)
export type CellKind = 'value' | 'expression' | 'link' | 'flattened';
export interface ParsedCell {
  col: number; cents: number; kind: CellKind;
  expression: string | null;        // nur bei 'expression', deutsch ('=-145-500')
  linkTo: { sheetRow: number; col: number } | null;   // nur bei 'link'
  warning: ImportWarningCode | null;
}
export interface ParsedRow {
  sheetRow: number; excelNr: number;   // negativ = ohne/doppelte Nr. (−sheetRow)
  text: string; account: string | null;
  totalCents: number | null;           // gesetzt = Aufteilung
  remainderCol: number | null;         // Spalte der Restzeile bei Aufteilung
  cells: ParsedCell[];                 // Spaltenreihenfolge
}
export type ImportWarningCode =
  | 'text_number' | 'formula_flattened' | 'formula_cached' | 'link_chain'
  | 'missing_nr' | 'duplicate_nr' | 'no_end_marker' | 'split_ambiguous' | 'balance_duplicate'
  | 'position_duplicate' | 'portfolio_header';
export type ImportErrorCode = 'formula_no_value' | 'not_a_number';
export interface SheetIssue { code: ImportWarningCode | ImportErrorCode; sheetRow: number | null; col: number | null; detail?: string }
// Kontostand aus dem Block „Kontostandkontrolle:“; expression wie ParsedCell.expression (deutsch), sonst null.
export interface ParsedBalance { name: string; sheetRow: number; cents: number; expression: string | null }
// Position aus dem Depot-Block. quantity in Hundertmillionsteln, Kurse in Millionstel Euro, null = kein Kurs.
export interface ParsedPosition {
  name: string; code: string | null; sheetRow: number; quantity: number;
  previousMicro: number | null; micro: number | null; sold: boolean;
}
export interface ParsedSheet {
  name: string; month: string | null; hidden: boolean;
  columns: SheetColumn[]; rows: ParsedRow[];
  opening: { account: string | null; cents: number; derived?: boolean } | null;  // derived: Formel auf die Monatsübersicht der App
  issues: SheetIssue[];
  balances: ParsedBalance[] | null;                      // null = kein Block
  deposits: ParsedBalance[] | null;                      // null = kein Block „Festgeld:“
  portfolio: ParsedPosition[] | null;                    // null = kein lesbarer Depot-Block
}
export interface SkippedSheet { name: string; reason: 'no_ledger' | 'empty' }
export interface ParsedWorkbook { sheets: ParsedSheet[]; skipped: SkippedSheet[]; sha256: string }
