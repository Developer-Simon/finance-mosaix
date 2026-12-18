function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x;
}

/** Exakte Bruchzahl. Der Nenner ist immer positiv und der Bruch gekürzt. */
export class Fraction {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint, den: bigint) {
    if (den === 0n) throw new RangeError('Division durch null');
    const sign = den < 0n ? -1n : 1n;
    const g = gcd(num, den);
    this.num = (sign * num) / g;
    this.den = (sign * den) / g;
  }

  /** Parst eine Dezimalzahl ohne Vorzeichen, Dezimaltrennzeichen `.` oder `,`. */
  static parse(decimal: string): Fraction {
    const match = /^(\d+)(?:[.,](\d+))?$/.exec(decimal);
    if (!match) throw new SyntaxError(`Ungültige Dezimalzahl: ${decimal}`);
    const [, intPart, fracPart = ''] = match;
    return new Fraction(BigInt(intPart + fracPart), 10n ** BigInt(fracPart.length));
  }

  add(other: Fraction): Fraction {
    return new Fraction(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  sub(other: Fraction): Fraction {
    return new Fraction(this.num * other.den - other.num * this.den, this.den * other.den);
  }

  mul(other: Fraction): Fraction {
    return new Fraction(this.num * other.num, this.den * other.den);
  }

  div(other: Fraction): Fraction {
    if (other.num === 0n) throw new RangeError('Division durch null');
    return new Fraction(this.num * other.den, this.den * other.num);
  }

  neg(): Fraction {
    return new Fraction(-this.num, this.den);
  }

  /** Auf ganze Cent runden, Hälfte weg von null (kaufmännisch). */
  toCentsRounded(): bigint {
    const scaled = this.num * 100n;
    const abs = scaled < 0n ? -scaled : scaled;
    let q = abs / this.den;
    const r = abs % this.den;
    if (2n * r >= this.den) q += 1n;
    return scaled < 0n ? -q : q;
  }
}
