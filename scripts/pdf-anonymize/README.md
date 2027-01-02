# pdf-anonymize

Macht Kontoauszüge (PDF) so anonym, dass sie als Testfixtures ins Repo dürfen. Namen, IBANs, Referenznummern und Beträge werden ersetzt; die Struktur des Auszugs bleibt erhalten.

## Installation

Vom Repo-Root aus `npm install`. Die Abhängigkeiten liegen im Workspace `packages/anonymize` (`@mosaix/anonymize`); dort steckt die Anonymisierung, die CLI ist nur ein dünner Wrapper darum. Die App nutzt dieselbe Funktion (`anonymizeStatement`).

## Aufruf

Vom Repo-Root aus:

```bash
node scripts/pdf-anonymize/cli.ts <pdf|ordner>... [--name "<Vorname Nachname>"]... [--allow <datei>] [--out <ordner>] [--private <ordner>]
```

- `<pdf|ordner>`: einzelne PDFs oder Ordner. Ordner werden rekursiv nach `*.pdf` durchsucht.
- `--name`: zusätzlicher Name, der nicht im Text vorkommen darf (kann mehrfach angegeben werden).
- `--allow`: Datei mit Wörtern, die stehen bleiben dürfen, eines pro Zeile, `#` leitet Kommentare ein (kann mehrfach angegeben werden).
- `--out`: Ausgabeordner, Standard `.docs/pdf-samples/out`.
- `--private`: Privatordner, Standard `.docs/pdf-samples/private`.

Beide Standardordner müssen git-ignoriert sein, sonst bricht der Lauf ab.

Exit-Codes: `0` alles ohne Leck, `1` Fehler (z. B. defektes PDF oder defekte `secrets.json`), `2` ein Leck wurde gefunden. Bei `2` wird nichts nach `out/` geschrieben, der Bericht liegt in `private/`.

Synthetische Beispiele erzeugt `node scripts/pdf-anonymize/make-sample.ts` unter `.docs/pdf-samples/synthetic/`.

## Die Ordner

- **`.docs/pdf-samples/out/`**: Ergebnis nach erfolgreichem Lauf. Pro Eingabe `<name>.pdf`, `<name>.items.json` und `<name>.layout.txt`. Nach Prüfung dürfen diese Dateien weitergegeben werden.
- **`.docs/pdf-samples/private/`**: enthält `secrets.json` (Schlüssel für die Ersetzungen), `balances.json` (Saldenkette, siehe unten) und die Berichte `<name>.report.txt` mit den Originalwerten und dem Originaldateinamen. **Dieser Ordner bleibt lokal.**

## Bankprofile und Beträge

- **Mit Profil** (derzeit `comdirect`): Jeder Betrag bekommt einen eigenen Zufallswert (0,5- bis 2-fach, nur vom Betrag abhängig, deshalb gleich in allen Dokumenten). Endsalden, Kontoübersicht und Gesamtsaldo werden daraus neu gerechnet, die Rechnung geht also weiter auf. Geht die Saldenkette des Originals nicht centgenau auf, scheitert die Datei mit einer Meldung.
- **Ohne Profil**: Beträge werden nur mit einem Faktor multipliziert. Das ist zurückrechenbar, die Konsole warnt: `kein Bankprofil, Beträge nur mit Faktor verschleiert`.
- **Neutrale Namen**: Die Ausgabe heißt `<profil-id oder auszug>-<8 Hex-Zeichen>` ohne Datum. Der Name bleibt bei jedem Lauf gleich, ein neuer Lauf überschreibt also. Die Zuordnung zum Original steht nur im Bericht in `private/`.
- **`balances.json`**: verbindet die Auszüge eines Kontos. Der Alte Saldo des Folgemonats ist der neue Endsaldo des Vormonats, auch über getrennte Läufe. Auszüge eines Kontos am besten in zeitlicher Reihenfolge verarbeiten, gern alle in einem Lauf (Profil-Dokumente werden nach Datum sortiert).
- **Alte Ausgaben** aus der ersten Version in `out/` löschen und neu erzeugen. `secrets.json` bleibt.

## Ablauf

1. Auszüge einer Bank in einem Lauf anonymisieren.
2. `out/*.layout.txt` und die PDFs prüfen.
3. Den Bericht in `private/` nutzen, um fehlende Beschriftungen in eine `--allow`-Datei aufzunehmen, die z. B. unter `.docs/pdf-samples/allow.txt` liegt.
4. Neu laufen lassen.
5. Freigegebene Dateien (PDF, `items.json`, `layout.txt`) nach `packages/core/test/fixtures/statements/<bank>/` kopieren.

**Niemals Dateien aus `private/` weitergeben oder committen.** Auch Berichte und `secrets.json` gehören nicht ins Repo.

## Synthetische Fixtures

Die committeten Testfixtures unter `packages/core/test/fixtures/statements/` (`comdirect/`, `trade-republic/`, `scalable/`, `raisin/`) stammen **nicht** aus echten Auszügen. Sie werden vollständig aus erfundenen Daten erzeugt (`synthetic/*.ts`), mit Platzhaltern wie „Beispiel GmbH“, „Erika Mustermann“ und Testreferenzen `TEST…`.

Neu erzeugen, vom Repo-Root aus:

```bash
node scripts/pdf-anonymize/synthetic/make-fixtures.ts [--out <ordner>] [--name "<Name>"]...
```

- `--out`: Ausgabeordner, Standard `packages/core/test/fixtures/statements`. Der Ordner muss nicht git-ignoriert sein, die Fixtures werden committet.
- `--name`: prüft die erzeugten Seiten mit dem Leak-Check auf diesen Namen (kann mehrfach angegeben werden). Bei einem Fund Exit-Code `2` und es wird nichts geschrieben.
- Pro Fixture entstehen `<pfad>.pdf`, `<pfad>.items.json` und `<pfad>.layout.txt`. Der Lauf ist deterministisch: zweimal ausgeführt ändert sich kein Byte.
- Insgesamt 41 Fixtures: comdirect März (`ok`, `truncated`, `balance-error`), comdirect April und Mai (`ok`), Trade Republic und Scalable je drei Varianten pro Dokumenttyp, Raisin Einlagebestätigungen (`einlage-60-ok`, `einlage-60-truncated`, `einlage-60-term-mismatch`, `einlage-12-ok`), dazu 23 Broker-Belege: Trade Republic (Abrechnungen, altes Layout, Depotauszug, Vermögensübersicht, Zinsabrechnung), Scalable und Baader (Abrechnungen, Dividende, Eingang, Storno, Fusion, Ausgang, Depotauszug).

Varianten:

- `ok`: vollständiger Auszug, Saldenkette geht auf.
- `truncated`: nur Seite 1, die Zusammenfassung auf Seite 2 fehlt. Negativfall.
- `balance-error`: ein Umsatz weicht um 0,01 € vom Sollwert ab, die Saldenkette geht nicht auf. Negativfall.

Die Negativfälle sind für Parser-Tests gedacht: Sie zeigen, wie ein Parser mit abgeschnittenen Auszügen und Saldenfehlern umgeht.

Die Drift-Prüfung `scripts/pdf-anonymize/test/fixtures-drift.test.ts` schlägt fehl, wenn die committeten Dateien nicht mehr zu den Generatoren passen. Nach einer Änderung an den Generatoren also `make-fixtures.ts` erneut laufen lassen und die Dateien mit committen.

Eigene Namen lokal prüfen, bevor etwas committet wird:

```bash
node scripts/pdf-anonymize/synthetic/make-fixtures.ts --name "Max Zufall"; echo "exit=$?"
```

Ein Lauf mit `exit=0` heißt, dass dieser Name in keiner Fixture vorkommt.
