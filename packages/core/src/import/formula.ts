import { Fraction } from '../money/fraction';

export interface CellAddr {
  row: number;
  col: number;
} // 1-basiert, col 1 = A

export class FormulaError extends Error {
  constructor(
    readonly reason: 'syntax' | 'unsupported' | 'cycle' | 'no_value',
    message: string,
  ) {
    super(message);
  }
}

export type FormulaAst =
  | { t: 'num'; value: Fraction }
  | { t: 'ref'; addr: CellAddr }
  | { t: 'neg'; arg: FormulaAst }
  | { t: 'bin'; op: '+' | '-' | '*' | '/'; left: FormulaAst; right: FormulaAst }
  | { t: 'sum'; args: ({ t: 'range'; from: CellAddr; to: CellAddr } | FormulaAst)[] };

type Token =
  | { k: 'num'; text: string }
  | { k: 'ref'; text: string }
  | { k: 'ident'; text: string }
  | { k: 'op'; text: string };

const UNSUPPORTED_CHARS = new Set(['^', '&', '%', '<', '>', '=', '!', "'", '"']);

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text.charAt(i);
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    let m = /^\$?[A-Z]{1,3}\$?\d+/.exec(rest);
    if (m) {
      tokens.push({ k: 'ref', text: m[0] ?? "" });
      i += (m[0] ?? "").length;
      continue;
    }
    m = /^\d+(\.\d+)?/.exec(rest);
    if (m) {
      tokens.push({ k: 'num', text: m[0] ?? "" });
      i += (m[0] ?? "").length;
      continue;
    }
    m = /^[A-Za-z_]+/.exec(rest);
    if (m) {
      tokens.push({ k: 'ident', text: m[0] ?? "" });
      i += (m[0] ?? "").length;
      continue;
    }
    if ('+-*/(),;:'.includes(ch)) {
      tokens.push({ k: 'op', text: ch });
      i++;
      continue;
    }
    if (UNSUPPORTED_CHARS.has(ch)) {
      throw new FormulaError('unsupported', `Nicht unterstützt: ${ch}`);
    }
    throw new FormulaError('syntax', `Unerwartetes Zeichen: ${ch}`);
  }
  return tokens;
}

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaAst {
    const ast = this.expr();
    if (this.pos < this.tokens.length) throw new FormulaError('syntax', 'Unerwartetes Ende');
    return ast;
  }

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  private isOp(text: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t !== undefined && t.k === 'op' && t.text === text;
  }

  private expectOp(text: string): void {
    if (!this.isOp(text)) throw new FormulaError('syntax', `Erwartet: ${text}`);
    this.pos++;
  }

  private expr(): FormulaAst {
    let left = this.term();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.peek() as { text: string }).text as '+' | '-';
      this.pos++;
      left = { t: 'bin', op, left, right: this.term() };
    }
    return left;
  }

  private term(): FormulaAst {
    let left = this.unary();
    while (this.isOp('*') || this.isOp('/')) {
      const op = (this.peek() as { text: string }).text as '*' | '/';
      this.pos++;
      left = { t: 'bin', op, left, right: this.unary() };
    }
    return left;
  }

  private unary(): FormulaAst {
    if (this.isOp('+')) {
      this.pos++;
      return this.unary();
    }
    if (this.isOp('-')) {
      this.pos++;
      return { t: 'neg', arg: this.unary() };
    }
    return this.primary();
  }

  private primary(): FormulaAst {
    const t = this.peek();
    if (!t) throw new FormulaError('syntax', 'Unerwartetes Ende');
    if (t.k === 'num') {
      this.pos++;
      return { t: 'num', value: Fraction.parse(t.text) };
    }
    if (t.k === 'ref') {
      this.pos++;
      return { t: 'ref', addr: parseAddr(t.text) };
    }
    if (t.k === 'ident') {
      if (!this.isOp('(', 1)) throw new FormulaError('syntax', `Unerwartet: ${t.text}`);
      if (t.text !== 'SUM' && t.text !== 'SUMME') {
        throw new FormulaError('unsupported', `Funktion nicht unterstützt: ${t.text}`);
      }
      this.pos += 2;
      return this.sumArgs();
    }
    if (this.isOp('(')) {
      this.pos++;
      const inner = this.expr();
      this.expectOp(')');
      return inner;
    }
    throw new FormulaError('syntax', `Unerwartet: ${t.text}`);
  }

  private sumArgs(): FormulaAst {
    const args: ({ t: 'range'; from: CellAddr; to: CellAddr } | FormulaAst)[] = [];
    for (;;) {
      const a = this.peek();
      const b = this.peek(1);
      const c = this.peek(2);
      if (a?.k === 'ref' && b && b.k === 'op' && b.text === ':' && c?.k === 'ref') {
        args.push({ t: 'range', from: parseAddr(a.text), to: parseAddr(c.text) });
        this.pos += 3;
      } else {
        args.push(this.expr());
      }
      if (this.isOp(',') || this.isOp(';')) {
        this.pos++;
        continue;
      }
      this.expectOp(')');
      return { t: 'sum', args };
    }
  }
}

/** Parst eine Formel ohne führendes '='. */
export function parseFormula(text: string): FormulaAst {
  return new Parser(tokenize(text)).parse();
}

function expandRange(from: CellAddr, to: CellAddr): CellAddr[] {
  const cells: CellAddr[] = [];
  const r1 = Math.min(from.row, to.row);
  const r2 = Math.max(from.row, to.row);
  const c1 = Math.min(from.col, to.col);
  const c2 = Math.max(from.col, to.col);
  for (let row = r1; row <= r2; row++) {
    for (let col = c1; col <= c2; col++) cells.push({ row, col });
  }
  return cells;
}

/** Alle referenzierten Zellen; Bereiche werden zu Einzelzellen expandiert. */
export function formulaRefs(ast: FormulaAst): CellAddr[] {
  switch (ast.t) {
    case 'num':
      return [];
    case 'ref':
      return [ast.addr];
    case 'neg':
      return formulaRefs(ast.arg);
    case 'bin':
      return [...formulaRefs(ast.left), ...formulaRefs(ast.right)];
    case 'sum':
      return ast.args.flatMap((a) =>
        a.t === 'range' ? expandRange(a.from, a.to) : formulaRefs(a),
      );
  }
}

export function evaluateFormula(ast: FormulaAst, resolve: (addr: CellAddr) => Fraction): Fraction {
  switch (ast.t) {
    case 'num':
      return ast.value;
    case 'ref':
      return resolve(ast.addr);
    case 'neg':
      return evaluateFormula(ast.arg, resolve).neg();
    case 'bin': {
      const left = evaluateFormula(ast.left, resolve);
      const right = evaluateFormula(ast.right, resolve);
      switch (ast.op) {
        case '+':
          return left.add(right);
        case '-':
          return left.sub(right);
        case '*':
          return left.mul(right);
        case '/':
          if (right.num === 0n) throw new FormulaError('syntax', 'Division durch 0');
          return left.div(right);
      }
      break;
    }
    case 'sum': {
      let total = new Fraction(0n, 1n);
      for (const a of ast.args) {
        if (a.t === 'range') {
          for (const cell of expandRange(a.from, a.to)) total = total.add(resolve(cell));
        } else {
          total = total.add(evaluateFormula(a, resolve));
        }
      }
      return total;
    }
  }
  throw new FormulaError('syntax', 'Unbekannter Ausdruck');
}

/** Genau '-REF' → REF, sonst null. */
export function negatedRef(ast: FormulaAst): CellAddr | null {
  if (ast.t === 'neg' && ast.arg.t === 'ref') return ast.arg.addr;
  return null;
}

/** Nur für Formeln ohne Verweise: '-145-500' → '=-145-500', '-36.37' → '=-36,37'. */
export function toGermanExpression(text: string): string {
  return '=' + text.replace(/\s+/g, '').replace(/\./g, ',');
}

/** 1 → 'A', 27 → 'AA'. */
export function colToLetter(col: number): string {
  let n = col;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** 'X31', '$Z$4' → { row, col }. */
export function parseAddr(text: string): CellAddr {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(text);
  if (!m) throw new FormulaError('syntax', `Ungültige Zelladresse: ${text}`);
  let col = 0;
  for (const ch of m[1] ?? "") col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]), col };
}
