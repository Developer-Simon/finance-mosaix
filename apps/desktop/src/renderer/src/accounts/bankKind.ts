import type { BankAccountKind } from '@mosaix/core';
import { t } from '../i18n';
import type { IconName } from '../shell/icons';
import type { MenuChoice } from '../ui/SelectMenu';

/** Symbol je Art eines Bankkontos. */
export const KIND_ICON: Record<BankAccountKind, IconName> = { giro: 'card', savings: 'coins', broker_cash: 'chart' };

/** Auswahl der Art; als Funktion, damit die Beschriftung der aktiven Sprache folgt. */
export function kindChoices(): MenuChoice<BankAccountKind>[] {
  return [
    { value: 'giro', label: t('balances.kind.giro'), icon: KIND_ICON.giro },
    { value: 'savings', label: t('balances.kind.savings'), icon: KIND_ICON.savings },
    { value: 'broker_cash', label: t('balances.kind.broker_cash'), icon: KIND_ICON.broker_cash },
  ];
}
