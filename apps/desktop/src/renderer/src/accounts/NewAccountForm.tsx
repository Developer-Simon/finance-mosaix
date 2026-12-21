import { type FormEvent, useId, useState } from 'react';
import type { BankAccountKind, NewAccountInput } from '@mosaix/core';
import { t } from '../i18n';
import { Icon } from '../shell/icons';
import { SelectMenu } from '../ui/SelectMenu';
import { kindChoices } from './bankKind';

/** Formular „Neues Konto“: Name, optional mit Bankkonto (IBAN, Institut, Art). */
export function NewAccountForm({ onCreate }: { onCreate(input: NewAccountInput): Promise<boolean> }) {
  const id = useId();
  const [name, setName] = useState('');
  const [withBank, setWithBank] = useState(true);
  const [iban, setIban] = useState('');
  const [institution, setInstitution] = useState('');
  const [kind, setKind] = useState<BankAccountKind>('giro');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean === '') return;
    const input: NewAccountInput = withBank
      ? { name: clean, bank: { iban: iban.trim() || null, institution: institution.trim() || null, kind } }
      : { name: clean };
    // Bei Fehler bleiben die Eingaben stehen, damit sie korrigiert werden können.
    if (await onCreate(input)) {
      setName('');
      setIban('');
      setInstitution('');
    }
  };

  return (
    <form className="balances-new" aria-label={t('accounts.addTitle')} onSubmit={(e) => void submit(e)}>
      <h3><Icon name="plus" />{t('accounts.addTitle')}</h3>
      <div className="balances-account-fields">
        <div className="field wide">
          <label htmlFor={`${id}-name`}>{t('accounts.name')}</label>
          <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <label className="acct-switch wide">
          <input type="checkbox" role="switch" checked={withBank} onChange={(e) => setWithBank(e.target.checked)} />
          {t('accounts.dlg.withBank')}
        </label>
        {withBank && (
          <>
            <div className="field">
              <label htmlFor={`${id}-iban`}>{t('balances.accounts.iban')}</label>
              <input id={`${id}-iban`} value={iban} onChange={(e) => setIban(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-institution`}>{t('balances.accounts.institution')}</label>
              <input id={`${id}-institution`} value={institution} onChange={(e) => setInstitution(e.target.value)} />
            </div>
            <div className="field wide">
              <SelectMenu label={t('balances.accounts.kind')} className="stacked fill" value={kind} choices={kindChoices()} onChange={(value) => setKind(value)} />
            </div>
          </>
        )}
      </div>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={name.trim() === ''}>{t('accounts.create')}</button>
      </div>
    </form>
  );
}
