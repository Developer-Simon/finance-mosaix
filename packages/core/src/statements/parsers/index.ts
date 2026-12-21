import { comdirect } from './comdirect.ts';
import type { StatementParser } from '../types.ts';

export const PARSERS: readonly StatementParser[] = [comdirect];
