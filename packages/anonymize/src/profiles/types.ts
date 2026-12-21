import type { BalancePlan } from '../amounts.ts';
import type { Line } from '../types.ts';

export type Profile = {
  id: string;
  detect(lines: Line[]): boolean;
  plan(lines: Line[]): BalancePlan;
  sortKey(lines: Line[]): string;
};
