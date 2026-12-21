import { describe, expect, test } from 'vitest';
import { autoBookingAccount } from '../../src/renderer/src/import/BankTargets';

const options = (...labels: string[]) => [{ value: '', label: 'Ohne Zuordnung' }, ...labels.map((label, i) => ({ value: `id:${i + 1}`, label }))];

describe('autoBookingAccount', () => {
  test.each([
    ['Trade Republic', 'TradeRepublic'],
    ['TradeRepublic', 'Trade Republic'],
    ['Trade-Republic Cash', 'TradeRepublic'],
    ['TR', 'Trade Republic'],
    ['TR Cash', 'TradeRepublic'],
    ['Scalable Capital', 'ScalableCapital'],
    ['SC', 'Scalable'],
    ['Scalable', 'SC'],
  ])('%s finds %s', (bank, account) => {
    expect(autoBookingAccount(bank, options('Giro', account))).toBe('id:2');
  });

  test('a short code only counts as a whole word', () => {
    expect(autoBookingAccount('Tresor', options('Trade Republic'))).toBeNull();
    expect(autoBookingAccount('Scanner', options('SC'))).toBeNull();
  });

  test('an exact name still beats a code', () => {
    expect(autoBookingAccount('TR', options('Trade Republic Depot', 'TR'))).toBe('id:2');
  });
});
