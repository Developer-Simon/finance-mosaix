import type { ExportLanguage, ExportOptions } from './types';

export interface ExportLabels {
  title: string; nr: string; text: string; cash: string; opening: string; end: string;
  uncategorized: string; overview: string; month: string; start: string; change: string;
  endValue: string; perExcel: string; total: string; overall: string; balance: string; months: readonly string[];
  balanceCheck: string; sum: string; diff: string; fixedDeposit: string;
  depositName: string; depositRate: string; depositDue: string; depositStart: string; depositMoves: string; depositInterest: string;
  portfolio: string; assets: string; positionCode: string; positionQuantity: string; positionPrevious: string; positionPrice: string;
  positionTotal: string; portfolioValue: string; purchaseValue: string; resultPercent: string; resultEuro: string; valueEuro: string; deltaValue: string;
}

export const LABELS: Record<ExportLanguage, ExportLabels> = {
  de: {
    title: 'Kostenüberschlag', nr: 'Nr.', text: 'Bezeichnung', cash: 'Cash', opening: 'Anfangskapital',
    end: 'Bilanz:', uncategorized: 'Ohne Kategorie', overview: 'Monatsübersicht', month: 'Monat',
    start: 'Start', change: 'Änderung', endValue: 'Ende', perExcel: 'Laut Excel', total: 'Summe', overall: 'Gesamt', balance: 'Stand',
    balanceCheck: 'Kontostandkontrolle:', sum: 'Summe:', diff: 'Diff', fixedDeposit: 'Festgeld:',
    depositName: 'Name', depositRate: 'Zins', depositDue: 'fällig', depositStart: 'Anfang', depositMoves: 'Zu/Ab', depositInterest: 'Zinsen',
    portfolio: 'Depot / Wallet', assets: 'Sachwerte / Abschreibung', positionCode: 'WKN/SYMB', positionQuantity: 'Stück',
    positionPrevious: 'Kurs alt', positionPrice: 'Kurs', positionTotal: 'Gesamtwert', portfolioValue: 'Depotwert',
    purchaseValue: 'Kaufwert', resultPercent: 'Bilanz [%]:', resultEuro: 'Bilanz [€]:', valueEuro: 'Wert [€]:', deltaValue: 'Δ-Wert [€]:',
    months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  },
  en: {
    title: 'Cost estimate', nr: 'No.', text: 'Description', cash: 'Cash', opening: 'Opening balance',
    end: 'Balance:', uncategorized: 'Uncategorized', overview: 'Monthly overview', month: 'Month',
    start: 'Start', change: 'Change', endValue: 'End', perExcel: 'Per Excel', total: 'Total', overall: 'Overall', balance: 'Balance',
    balanceCheck: 'Account Balance Check:', sum: 'Total:', diff: 'Diff', fixedDeposit: 'Fixed Deposit:',
    depositName: 'Name', depositRate: 'Rate', depositDue: 'Due', depositStart: 'Start', depositMoves: 'In/Out', depositInterest: 'Interest',
    portfolio: 'Portfolio / Wallet', assets: 'Goods / Depreciation', positionCode: 'WKN/SYMB', positionQuantity: 'Quantity',
    positionPrevious: 'Previous Price', positionPrice: 'Price', positionTotal: 'Total Value', portfolioValue: 'Portfolio Value',
    purchaseValue: 'Purchase Value', resultPercent: 'Balance [%]:', resultEuro: 'Balance [€]:', valueEuro: 'Value [€]:', deltaValue: 'Δ-Wert [€]:',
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
