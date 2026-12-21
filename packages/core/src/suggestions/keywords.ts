import { normalizeParty } from './normalize';

export interface KeywordEntry {
  words: readonly string[];
  categories: readonly string[];
  direction: 'in' | 'out';
}

// Schlüsselwörter in Vergleichsform; Kategorienamen in der Reihenfolge der Suche.
export const KEYWORDS: readonly KeywordEntry[] = [
  { words: ['REWE', 'EDEKA', 'ALDI', 'LIDL', 'PENNY', 'NETTO', 'KAUFLAND', 'NORMA', 'DENNS', 'ALNATURA', 'SUPERMARKT', 'BAECKEREI', 'METZGEREI'],
    categories: ['Lebensmittel', 'Groceries', 'Food'], direction: 'out' },
  { words: ['DM', 'ROSSMANN', 'MUELLER DROGERIE', 'DROGERIE'],
    categories: ['Drogerie', 'Drugstore', 'Lebensmittel', 'Groceries'], direction: 'out' },
  { words: ['ARAL', 'SHELL', 'ESSO', 'JET', 'TOTALENERGIES', 'TANKSTELLE', 'TUEV', 'WERKSTATT'],
    categories: ['KFZ Betrieb', 'Tanken', 'KFZ', 'Auto', 'Car', 'Fuel'], direction: 'out' },
  { words: ['ENBW MOBILITY', 'IONITY', 'LADESAEULE', 'EWE GO'],
    categories: ['KFZ Laden', 'KFZ', 'Auto', 'Car'], direction: 'out' },
  { words: ['DEUTSCHE BAHN', 'DB VERTRIEB', 'BVG', 'MVG', 'HVV', 'TAXI', 'FLIXBUS', 'UBER'],
    categories: ['ÖPNV/Taxi', 'ÖPNV', 'Public Transport', 'Transport'], direction: 'out' },
  { words: ['VERSICHERUNG', 'KFZ VERSICHERUNG', 'HAFTPFLICHT', 'ALLIANZ', 'HUK COBURG', 'AXA', 'INSURANCE'],
    categories: ['Versicherung', 'Versicherungen', 'Insurance'], direction: 'out' },
  { words: ['APOTHEKE', 'ARZTPRAXIS', 'ZAHNARZT', 'OPTIKER', 'FIELMANN', 'PHARMACY'],
    categories: ['Gesundheit', 'Health'], direction: 'out' },
  { words: ['NETFLIX', 'SPOTIFY', 'DISNEY PLUS', 'DAZN', 'AUDIBLE', 'STREAMING', 'FITNESSSTUDIO'],
    categories: ['Abos', 'Abonnements', 'Subscriptions'], direction: 'out' },
  { words: ['MIETE', 'STADTWERKE', 'STROM', 'GAS', 'HAUSVERWALTUNG', 'TELEKOM', 'VODAFONE', 'TELEFONICA', 'RENT'],
    categories: ['Kosten', 'Wohnen', 'Miete', 'Housing', 'Rent'], direction: 'out' },
  { words: ['RUNDFUNK', 'RUNDFUNKBEITRAG', 'FINANZAMT', 'STADTKASSE', 'BUNDESKASSE'],
    categories: ['Behörden', 'Steuern', 'Taxes'], direction: 'out' },
  { words: ['IKEA', 'OBI', 'BAUHAUS', 'HORNBACH', 'HAGEBAU', 'MOEBEL'],
    categories: ['Einrichtung', 'Haushalt', 'Furniture'], direction: 'out' },
  { words: ['RESTAURANT', 'PIZZERIA', 'CAFE', 'LIEFERANDO', 'MCDONALDS', 'KINO', 'EVENTIM'],
    categories: ['Gastro/Event', 'Gastronomie', 'Restaurant', 'Dining'], direction: 'out' },
  { words: ['GEHALT', 'LOHN', 'BEZUEGE', 'SALARY', 'PAYROLL'],
    categories: ['Gehalt', 'Lohn', 'Salary'], direction: 'in' },
];

// Allgemeine Wörter: ein Schlüssel aus nur diesen Wörtern nennt keine Gegenpartei.
const GENERIC = new Set([
  'EINKAUF', 'RECHNUNG', 'UEBERWEISUNG', 'LASTSCHRIFT', 'SEPA', 'KARTENZAHLUNG', 'KARTENTRANSAKTION', 'GUTSCHRIFT',
  'BELASTUNG', 'UEBERTRAG', 'UMBUCHUNG', 'DAUERAUFTRAG', 'ZAHLUNG', 'ABSCHLAG', 'BEITRAG', 'BARGELD', 'AUSZAHLUNG',
  'EINZAHLUNG', 'BESTELLUNG', 'KARTE', 'KREDITKARTE', 'BANK', 'DIVERSES', 'VERSCHIEDENES', 'SONSTIGES', 'PAYMENT',
  'PURCHASE', 'INVOICE', 'TRANSFER', 'SHOPPING',
]);

/** Leer oder nur allgemeine Wörter. */
export function isGeneric(key: string): boolean {
  return key === '' || key.split(' ').every((word) => GENERIC.has(word));
}

/** Schlüssel aus Gegenpartei, sonst aus dem Vorgang. Leer, wenn allgemein. */
export function partyKey(input: { counterparty: string | null; operation: string }): string {
  const key = normalizeParty(input.counterparty ?? '') || normalizeParty(input.operation);
  return isGeneric(key) ? '' : key;
}
