# pdf-anonymize

Macht Kontoauszüge (PDF) so anonym, dass sie als Testfixtures ins Repo dürfen. Namen, IBANs, Referenznummern und Beträge werden ersetzt; die Struktur des Auszugs bleibt erhalten.

## Installation

```bash
cd scripts/pdf-anonymize && npm install
```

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
- **`.docs/pdf-samples/private/`**: enthält `secrets.json` (Schlüssel für die Ersetzungen), die Berichte `<name>.report.txt` mit den Originalwerten. **Dieser Ordner bleibt lokal.**

## Ablauf

1. Auszüge einer Bank in einem Lauf anonymisieren.
2. `out/*.layout.txt` und die PDFs prüfen.
3. Den Bericht in `private/` nutzen, um fehlende Beschriftungen in eine `--allow`-Datei aufzunehmen, die z. B. unter `.docs/pdf-samples/allow.txt` liegt.
4. Neu laufen lassen.
5. Freigegebene Dateien (PDF, `items.json`, `layout.txt`) nach `packages/core/test/fixtures/statements/<bank>/` kopieren.

**Niemals Dateien aus `private/` weitergeben oder committen.** Auch Berichte und `secrets.json` gehören nicht ins Repo.
