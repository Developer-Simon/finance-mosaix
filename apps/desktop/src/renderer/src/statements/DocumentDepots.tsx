import type { BankAccount, Depot } from '@mosaix/core';
import type { DepotChoices, DepotProposal } from '@mosaix/core/documents';
import { t } from '../i18n';
import { SelectMenu, type MenuChoice } from '../ui/SelectMenu';
import type { DocumentChoices, DocumentProposals } from './documentModel';

/** Anzeigenamen der Broker; Markennamen sind nicht übersetzt. */
export const BROKER_NAME: Record<DepotProposal['broker'], string> = { trade_republic: 'Trade Republic', scalable: 'Scalable' };

/** Depots und Zinskonten der Broker-Belege, unter den IBANs im Schritt „Konten“. Nur offene Zeilen. */
export function DocumentDepots({ proposals, depots, bankAccounts, choices, onChange }: {
  proposals: DocumentProposals;
  /** Vorhandene Depots zur Auswahl. */
  depots: Depot[];
  /** Vorhandene Bankkonten zur Auswahl für Zinsabrechnungen. */
  bankAccounts: BankAccount[];
  choices: DocumentChoices;
  onChange(next: DocumentChoices): void;
}) {
  const openDepots = proposals.depots.filter((d) => !d.settled);
  const openInterest = proposals.interest.filter((i) => !i.settled);
  if (openDepots.length === 0 && openInterest.length === 0) return null;

  const depotMenu: MenuChoice<string>[] = [
    { value: 'new', label: t('statements.documents.create'), icon: 'plus' },
    ...depots.filter((d) => !d.archived).map((d): MenuChoice<string> => ({ value: `id:${d.id}`, label: d.name, icon: 'depot' })),
  ];
  const bankMenu: MenuChoice<string>[] = [
    { value: '', label: t('statements.accounts.choose') },
    ...bankAccounts.map((b): MenuChoice<string> => ({ value: String(b.id), label: b.name, icon: 'bank' })),
  ];

  function setDepot(key: string, choice: DepotChoices[string]) {
    onChange({ ...choices, depots: { ...choices.depots, [key]: choice } });
  }

  function setInterest(iban: string, value: string) {
    const next = { ...choices.interestAccounts };
    if (value === '') delete next[iban];
    else next[iban] = Number(value);
    onChange({ ...choices, interestAccounts: next });
  }

  return (
    <section className="document-depots">
      <h4>{t('statements.documents.title')}</h4>
      <table className="account-table">
        <thead>
          <tr>
            <th>{t('statements.documents.colDocument')}</th>
            <th>{t('statements.accounts.colAccount')}</th>
          </tr>
        </thead>
        <tbody>
          {openDepots.map((d) => {
            const choice: DepotChoices[string] | undefined = choices.depots[d.key];
            // „Neu anlegen“ zeigt das Feld für den Namen; sonst steht die Id des vorhandenen Depots.
            const create = choice !== undefined && 'create' in choice ? choice.create : null;
            const value = choice !== undefined && 'id' in choice ? `id:${choice.id}` : 'new';
            const defaultName = 'create' in d.suggestion ? d.suggestion.create.name : BROKER_NAME[d.broker];
            return (
              <tr key={d.key}>
                <td>
                  <strong>{BROKER_NAME[d.broker]}</strong>
                  <span className="statement-period"> {t('statements.documents.depotNumber', { number: d.number })}</span>
                </td>
                <td>
                  <div className="import-target">
                    <SelectMenu
                      label={t('statements.documents.depot')}
                      hideLabel
                      value={value}
                      choices={depotMenu}
                      onChange={(next) => setDepot(d.key, next === 'new'
                        ? { create: { name: defaultName } }
                        : { id: Number(next.slice(3)) })}
                    />
                    {create !== null && (
                      <input
                        type="text"
                        className="cat-input"
                        aria-label={t('statements.accounts.name')}
                        value={create.name}
                        onChange={(event) => setDepot(d.key, { create: { name: event.target.value } })}
                      />
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
          {openInterest.map((i) => {
            const selected = choices.interestAccounts[i.iban];
            return (
              <tr key={i.iban}>
                <td>
                  <strong>{t('statements.document.interest')}</strong>
                  <span className="statement-period"> {i.iban}</span>
                </td>
                <td>
                  <div className="import-target">
                    <SelectMenu
                      label={t('statements.documents.bank')}
                      hideLabel
                      value={selected === undefined ? '' : String(selected)}
                      choices={bankMenu}
                      onChange={(value) => setInterest(i.iban, value)}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
