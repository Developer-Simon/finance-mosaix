import { Fraction } from './fraction';

export const MAX_ABS_CENTS = 100_000_000_000; // 1 Mrd. €

export type AmountParseErrorReason = 'empty' | 'syntax' | 'division_by_zero' | 'too_large';

export class AmountParseError extends Error {
  constructor(readonly reason: AmountParseErrorReason, message: string) {
    super(message);
    this.name = 'AmountParseError';
  }
}

export interface ParsedAmount {
  cents: number;
  expression: string | null;
}

const MESSAGES: Record<AmountParseErrorReason, string> = {
  empty: 'Bitte einen Betrag eingeben.',
  syntax: 'Ungültige Eingabe.',
  division_by_zero: 'Division durch null.',
  too_large: 'Betrag ist zu groß.',
};

function fail(reason: AmountParseErrorReason): never {
  throw new AmountParseError(reason, MESSAGES[reason]);
}

/** Rekursiver Abstieg über einen Ausdruck ohne führendes `=`. */
function evaluateExpression(src: string): Fraction {
  let pos = 0;

  const peek = (): string | undefined => src[pos];

  function expr(): Fraction {
    let value = term();
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++];
      const right = term();
      value = op === '+' ? value.add(right) : value.sub(right);
    }
    return value;
  }

  function term(): Fraction {
    let value = factor();
    while (peek() === '*' || peek() === '/') {
      const op = src[pos++];
      const right = factor();
      if (op === '*') {
        value = value.mul(right);
      } else {
        if (right.num === 0n) fail('division_by_zero');
        value = value.div(right);
      }
    }
    return value;
  }

  function factor(): Fraction {
    const c = peek();
    if (c === '+' || c === '-') {
      pos++;
      const inner = factor();
      return c === '-' ? inner.neg() : inner;
    }
    if (c === '(') {
      pos++;
      const inner = expr();
      if (peek() !== ')') fail('syntax');
      pos++;
      return inner;
    }
    const match = /^\d+(?:[.,]\d+)?/.exec(src.slice(pos));
    if (!match) fail('syntax');
    pos += match[0].length;
    return Fraction.parse(match[0]);
  }

  const result = expr();
  if (pos !== src.length) fail('syntax');
  return result;
}

/** Kaufmännisch auf `digits` Nachkommastellen gerundet, als Ganzzahl. Hälfte weg von null. */
function roundScaled(value: Fraction, digits: number): bigint {
  const scaled = value.num * 10n ** BigInt(digits);
  const abs = scaled < 0n ? -scaled : scaled;
  let q = abs / value.den;
  if (2n * (abs % value.den) >= value.den) q += 1n;
  return scaled < 0n ? -q : q;
}

/**
 * Liest eine Eingabe ohne Rundung. Ohne `=` eine einzelne Zahl, mit `=` ein
 * Rechenausdruck, der exakt gerechnet wird.
 */
const MAX_INPUT_LENGTH = 200;

function readInput(input: string): { value: Fraction; expression: string | null } {
  const cleaned = input.replace(/[\s€]/g, '');
  if (cleaned === '') fail('empty');
  if (cleaned.length > MAX_INPUT_LENGTH) fail('syntax');

  if (cleaned.startsWith('=')) {
    const body = cleaned.slice(1);
    const expression = '=' + body.replace(/\./g, ',');
    return { value: evaluateExpression(body), expression };
  }

  const signMatch = /^([+-]?)(.*)$/.exec(cleaned);
  const sign = signMatch?.[1] ?? '';
  const body = signMatch?.[2] ?? '';
  const hasDot = body.includes('.');
  const hasComma = body.includes(',');

  let decimal: string;
  if (hasDot && hasComma) {
    if (!/^\d{1,3}(\.\d{3})*,\d+$/.test(body)) fail('syntax');
    decimal = body.replace(/\./g, '').replace(',', '.');
  } else if (hasComma) {
    if (!/^\d+,\d+$/.test(body)) fail('syntax');
    decimal = body.replace(',', '.');
  } else if (hasDot) {
    if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(body)) {
      decimal = body.replace(/\./g, '');
    } else if (/^\d+\.\d+$/.test(body)) {
      decimal = body;
    } else {
      fail('syntax');
    }
  } else {
    if (!/^\d+$/.test(body)) fail('syntax');
    decimal = body;
  }

  const value = Fraction.parse(decimal);
  return { value: sign === '-' ? value.neg() : value, expression: null };
}

/**
 * Parst eine Betragseingabe und rundet auf Cent. Mit `=` wird erst am Ende gerundet.
 */
export function parseAmountInput(input: string): ParsedAmount {
  const { value, expression } = readInput(input);
  const cents = value.toCentsRounded();
  const abs = cents < 0n ? -cents : cents;
  if (abs > BigInt(MAX_ABS_CENTS)) fail('too_large');
  return { cents: Number(cents), expression };
}

export interface ParsedDecimal {
  value: number;
  expression: string | null;
}

/**
 * Wie parseAmountInput, aber auf `digits` Nachkommastellen gerundet. `value` ist die Ganzzahl in dieser Einheit.
 */
export function parseDecimalInput(input: string, digits: number): ParsedDecimal {
  const { value, expression } = readInput(input);
  const scaled = roundScaled(value, digits);
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER) || scaled < -BigInt(Number.MAX_SAFE_INTEGER)) fail('too_large');
  return { value: Number(scaled), expression };
}

/** -123456 → "-1.234,56" */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped},${fraction}`;
}
