import type { ExportLanguage, ExportOptions } from './types';

export interface ExportLabels {
  title: string; nr: string; text: string; cash: string; opening: string; end: string;
  uncategorized: string; overview: string; month: string; start: string; change: string;
  endValue: string; perExcel: string; total: string; overall: string; balance: string; months: readonly string[];
  balanceCheck: string; sum: string; diff: string; fixedDeposit: string;
}

export const LABELS: Record<ExportLanguage, ExportLabels> = {
  de: {
    title: 'Kostenüberschlag', nr: 'Nr.', text: 'Bezeichnung', cash: 'Cash', opening: 'Anfangskapital',
    end: 'Bilanz:', uncategorized: 'Ohne Kategorie', overview: 'Monatsübersicht', month: 'Monat',
    start: 'Start', change: 'Änderung', endValue: 'Ende', perExcel: 'Laut Excel', total: 'Summe', overall: 'Gesamt', balance: 'Stand',
    balanceCheck: 'Kontostandkontrolle:', sum: 'Summe:', diff: 'Diff', fixedDeposit: 'Festgeld:',
    months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  },
  en: {
    title: 'Cost estimate', nr: 'No.', text: 'Description', cash: 'Cash', opening: 'Opening balance',
    end: 'Balance:', uncategorized: 'Uncategorized', overview: 'Monthly overview', month: 'Month',
    start: 'Start', change: 'Change', endValue: 'End', perExcel: 'Per Excel', total: 'Total', overall: 'Overall', balance: 'Balance',
    balanceCheck: 'Account Balance Check:', sum: 'Total:', diff: 'Diff', fixedDeposit: 'Fixed Deposit:',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  },
};

/** '2026-06' -> 'Juni 2026' (de) bzw. 'June 2026' (en). */
export function monthSheetName(month: string, language: ExportLanguage): string {
  const [year, mm] = month.split('-');
  const name = LABELS[language].months[Number(mm) - 1];
  if (!year || !name) throw new Error(`Invalid month: ${month}`);
  return `${name} ${year}`;
}

export function exportFileName(opts: ExportOptions): string {
  const base = opts.language === 'de' ? 'Haushaltsbuch' : 'Household ledger';
  const suffix = opts.withBookings ? '' : opts.language === 'de' ? ' (Vorlage)' : ' (template)';
  return `${base} ${opts.year}${suffix}.xlsx`;
}
