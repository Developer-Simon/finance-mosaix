// Wörter, die beim Anonymisieren stehen bleiben (Beschriftungen, Banknamen, Kurzwörter).
const BASE_TEXT = `
alter neuer saldo salden kontostand kontoauszug auszug finanzreport kontoübersicht übersicht
girokonto tagesgeld konto depot verrechnungskonto zinskonto gesamtsaldo dispositionskredit
buchungstag valuta wertstellung vorgang buchungstext verwendungszweck referenz auftraggeber empfänger
ausgang eingang betrag datum zeitraum seite kundennummer iban bic swift mandatsref mandatsreferenz
gläubiger end ref lastschrift überweisung gutschrift belastung kartenzahlung
dauerauftrag zinsen abschluss entgelt gebühr storno bargeld auszahlung einzahlung
ihre aktuellen per eur von bis und der die das mit für zum zur über übertrag
comdirect commerzbank trade republic scalable capital baader bank
account statement balance opening closing date description amount transaction transactions
incoming outgoing card payment transfer interest page booking value from total
buchung beschreibung zusammenfassung typ erstellt am wertpapiere umsatzübersicht zahlungseingang zahlungsausgang
januar februar märz april mai juni juli august september oktober november dezember
jan feb mär apr jun jul aug sep sept okt nov dez
raisin weltsparen einlagebestätigung einlagenbestätigung einlage anlage anlagebetrag anlagebeginn anlageende
einlagebetrag anlagekonto festgeld festgeldanlage festgeldkonto termingeld partnerbank anlagebank
laufzeit monat monate monaten jahr jahre jahren zinssatz zinsbetrag zinsertrag zinszahlung zinsgutschrift
nominalzins effektivzins jährlich fällig fälligkeit fälligkeitsdatum rückzahlung rückzahlungsbetrag
beginn start term maturity deposit confirmation principal rate month months year years day days tag tage tagen
startdatum enddatum verlängerung währung kontonummer kontoinhaber geburtsdatum vertragsnummer
`;

export const BASE_ALLOW: readonly string[] = BASE_TEXT.split(/\s+/).filter((w) => w.length > 0);

// Vereinigt BASE_ALLOW mit eigenen Wörtern; Leerzeilen und #-Kommentarzeilen werden übersprungen.
export function loadAllow(extra: string[]): Set<string> {
  const words = new Set<string>(BASE_ALLOW);
  for (const entry of extra) {
    for (const line of entry.split(/\r?\n/)) {
      const word = line.trim().toLowerCase();
      if (word === '' || word.startsWith('#')) continue;
      words.add(word);
    }
  }
  return words;
}
