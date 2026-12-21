import { comdirect } from './comdirect.ts';
import { scalable } from './scalable.ts';
import { tradeRepublic } from './trade-republic.ts';
import type { StatementParser } from '../types.ts';

export const PARSERS: readonly StatementParser[] = [comdirect, tradeRepublic, scalable];
