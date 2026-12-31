import type { DocumentParser } from '../types.ts';
import { baader } from './baader.ts';
import { scalable } from './scalable.ts';
import { tradeRepublic } from './tradeRepublic.ts';
import { tradeRepublicLists } from './tradeRepublicLists.ts';

// Broker-Belege; weitere Broker und Formen werden hier eingetragen.
export const DOCUMENT_PARSERS: readonly DocumentParser[] = [tradeRepublic, tradeRepublicLists, scalable, baader];
