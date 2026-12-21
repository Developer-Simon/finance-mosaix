import { comdirect } from './comdirect.ts';
import { tradeRepublic } from './trade-republic.ts';
import type { StatementParser } from '../types.ts';

export const PARSERS: readonly StatementParser[] = [comdirect, tradeRepublic];
