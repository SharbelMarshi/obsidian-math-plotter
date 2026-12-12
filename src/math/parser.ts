/* ── Expression parser ───────────────────────────────────────────────────────
   Turns what people actually type — calculator syntax, Desmos-style shorthand
   or LaTeX pasted from a note — into a small AST:

     sin^2(x) + 2x·cos x      \frac{x^2}{2} - \sqrt[3]{y}      |x| < 2
     y' = x - y               r = 1 + \cos\theta               (cos t, sin t)

   Highlights
   - implicit multiplication (2x, x(x+1), 2πr, sin x cos x)
   - `-x^2` is −(x²), exponents are right-associative, `e^-x` works
   - LaTeX: \frac \sqrt[n] \left( \cdot \operatorname \lfloor \sum_{n=1}^{10} …
   - letter runs are split against known names (sinx → sin·x, xy → x·y)
   - relations (=, <, ≤, chains like 0 < y < x), tuples, and point lists
   ───────────────────────────────────────────────────────────────────────── */

export type RelOp = '=' | '<' | '>' | '<=' | '>=';

export type Node =
	| { k: 'num'; v: number }
	| { k: 'sym'; name: string }
	| { k: 'neg'; a: Node }
	| { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
	| { k: 'call'; fn: string; args: Node[] }
	| { k: 'fact'; a: Node }
	| { k: 'tuple'; items: Node[] }
	| { k: 'sum' | 'prod'; v: string; from: Node; to: Node; body: Node }
	| { k: 'rel'; ops: RelOp[]; items: Node[] }
	| { k: 'list'; items: Node[] }
	/** Piecewise value: the first case whose condition holds; `cond: null` = otherwise. No match → undefined. */
	| { k: 'piece'; cases: PieceCase[] };

export interface PieceCase {
	value: Node;
	cond: Node | null;
}

export class MathParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'MathParseError';
	}
}

/* ── Vocabulary ────────────────────────────────────────────────────────── */

/** Canonical function names understood by the compiler. */
export const FUNCTION_NAMES = new Set([
	'sin', 'cos', 'tan', 'sec', 'csc', 'cot',
	'asin', 'acos', 'atan', 'asec', 'acsc', 'acot', 'atan2',
	'sinh', 'cosh', 'tanh', 'sech', 'csch', 'coth', 'asinh', 'acosh', 'atanh',
	'sqrt', 'cbrt', 'root', 'abs', 'ln', 'log', 'log10', 'log2', 'logb', 'exp',
	'floor', 'ceil', 'round', 'sign', 'mod', 'min', 'max', 'pow', 'gamma', 'factorial',
	're', 'im', 'arg', 'conj',
]);

const FUNCTION_ALIASES: Record<string, string> = {
	arcsin: 'asin', arccos: 'acos', arctan: 'atan', arcsec: 'asec', arccsc: 'acsc', arccot: 'acot',
	arsinh: 'asinh', arcosh: 'acosh', artanh: 'atanh', arcsinh: 'asinh', arccosh: 'acosh', arctanh: 'atanh',
	cosec: 'csc', sgn: 'sign', signum: 'sign', Gamma: 'gamma', real: 're', imag: 'im', Re: 're', Im: 'im',
	nthroot: 'root', fact: 'factorial',
};

export const GREEK_NAMES = [
	'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta',
	'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi',
	'varphi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma',
	'Phi', 'Psi', 'Omega',
];
const GREEK_SET = new Set(GREEK_NAMES);

/** Built-in constants (a free symbol with one of these names is never a parameter). */
export const CONSTANT_NAMES = new Set(['pi', 'e', 'i', 'inf']);

const UNICODE_GREEK: Record<string, string> = {
	α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta',
	θ: 'theta', ϑ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi',
	ρ: 'rho', σ: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
	Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Φ: 'Phi',
	Ψ: 'Psi', Ω: 'Omega',
};

const SUPERSCRIPTS: Record<string, string> = {
	'⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-',
};

export function canonicalFunctionName(name: string): string | null {
	if (FUNCTION_NAMES.has(name)) {
		return name;
	}
	const alias = FUNCTION_ALIASES[name];
	if (alias) {
		return alias;
	}
	const lower = name.toLowerCase();
	if (FUNCTION_NAMES.has(lower) && name.length > 1 && name !== 'Gamma') {
		return lower;
	}
	return null;
}

/* ── Tokenizer ─────────────────────────────────────────────────────────── */

type TokType = 'num' | 'id' | 'op' | 'eof';

interface Tok {
	t: TokType;
	v: string;
	/** Identifier carries a subscript that was written explicitly (a_1, v_{max}). */
	pos: number;
}

const LATEX_SKIP = new Set([',', ';', '!', ':', ' ', 'quad', 'qquad', 'displaystyle', 'textstyle', 'limits', 'boxed', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr']);

const LATEX_OPERATORS: Record<string, string> = {
	cdot: '*', times: '*', ast: '*', div: '/', le: '<=', leq: '<=', leqslant: '<=', ge: '>=', geq: '>=',
	geqslant: '>=', lt: '<', gt: '>', mid: '|', vert: '|', lvert: '|', rvert: '|', '{': '{', '}': '}',
	lbrace: '{', rbrace: '}', lbrack: '(', rbrack: ')', langle: '(', rangle: ')',
};

const LATEX_WORDS: Record<string, string> = {
	infty: 'inf', infin: 'inf', Re: 're', Im: 'im', overline: 'conj', bar: 'conj', dfrac: 'frac',
	tfrac: 'frac', cfrac: 'frac', lfloor: 'floor', lceil: 'ceil', varepsilon: 'epsilon', vartheta: 'theta',
	varphi: 'phi', sum: 'sum', prod: 'prod', frac: 'frac', sqrt: 'sqrt',
};

/**
 * Normalise LaTeX produced by a WYSIWYG math editor (MathLive): primes written
 * as superscripts, `\left(` fences, semantic macros and empty slots.
 */
export function normalizeEditorLatex(input: string): string {
	if (/\\placeholder\b/.test(input)) {
		throw new MathParseError('Fill in the empty box.');
	}
	return normalizePrimes(input)
		.replace(/\\exponentialE\b/g, 'e')
		.replace(/\\imaginaryI\b/g, 'i')
		.replace(/\\differentialD\b/g, 'd')
		.replace(/\\m(left|right)\b/g, '\\$1')
		.replace(/\\left\s*[([]/g, '(')
		.replace(/\\right\s*[)\]]/g, ')')
		.replace(/\\(?:mathrm|operatorname|mathit)\s*\{\s*([ei])\s*\}/g, '$1');
}

const PRIME_MACROS: Record<string, string> = { prime: "'", doubleprime: "''", tripleprime: "'''", qprime: "''''" };
const PRIME_TOKEN = String.raw`(?:\\(?:prime|doubleprime|tripleprime|qprime)(?![A-Za-z])|['′″‴’])`;

/**
 * Every way a derivative prime is written, as plain apostrophes: y', y'', \prime,
 * \doubleprime (MathLive turns '' into it), \tripleprime, ′ ″ ‴ ’, and the same as a
 * superscript, y^{\prime\prime} or y^{''}.
 */
export function normalizePrimes(input: string): string {
	const toQuotes = (run: string) => run
		.replace(/\\(prime|doubleprime|tripleprime|qprime)(?![A-Za-z])/g, (_m, name: string) => PRIME_MACROS[name])
		.replace(/[′’]/g, "'")
		.replace(/″/g, "''")
		.replace(/‴/g, "'''")
		.replace(/\s+/g, '');
	return input
		.replace(new RegExp(String.raw`\^\s*\{\s*((?:${PRIME_TOKEN}\s*)+)\}`, 'g'), (_m, run: string) => toQuotes(run))
		.replace(new RegExp(String.raw`\^\s*(${PRIME_TOKEN})`, 'g'), (_m, run: string) => toQuotes(run))
		.replace(new RegExp(String.raw`(?:${PRIME_TOKEN}\s*)+`, 'g'), run => toQuotes(run) + (/\s$/.test(run) ? ' ' : ''));
}

function preprocess(input: string): string {
	let text = normalizeEditorLatex(input).replace(/\$+/g, ' ');
	text = text.replace(/[−–]/g, '-')
		.replace(/[·×∙⋅]/g, '*')
		.replace(/÷/g, '/')
		.replace(/≤|⩽/g, '<=')
		.replace(/≥|⩾/g, '>=')
		.replace(/[′’]/g, "'")
		.replace(/∞/g, ' inf ')
		.replace(/√/g, ' sqrt ')
		.replace(/∛/g, ' cbrt ')
		.replace(/\*\*/g, '^');
	text = text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, run => `^(${[...run].map(ch => SUPERSCRIPTS[ch]).join('')})`);
	text = text.replace(/[α-ωΑ-Ωϵϑϕ]/g, ch => (UNICODE_GREEK[ch] ? ` ${UNICODE_GREEK[ch]} ` : ch));
	return text;
}

class Tokenizer {
	private i = 0;
	readonly tokens: Tok[] = [];

	constructor(private readonly src: string, private readonly known: Set<string>) {}

	run(): Tok[] {
		const s = this.src;
		while (this.i < s.length) {
			const ch = s[this.i];
			if (/\s/.test(ch)) {
				this.i++;
				continue;
			}
			if (/[0-9.]/.test(ch)) {
				this.readNumber();
				continue;
			}
			if (/[A-Za-z]/.test(ch)) {
				this.readWord();
				continue;
			}
			if (ch === '\\') {
				this.readCommand();
				continue;
			}
			const two = s.slice(this.i, this.i + 2);
			if (two === '<=' || two === '>=') {
				this.push('op', two);
				this.i += 2;
				continue;
			}
			if ('+-*/^!\',(){}[]|=<>_&'.includes(ch)) {
				this.push('op', ch);
				this.i++;
				continue;
			}
			throw new MathParseError(`Unexpected character “${ch}”.`);
		}
		this.tokens.push({ t: 'eof', v: '', pos: this.i });
		return this.tokens;
	}

	private push(t: TokType, v: string): void {
		this.tokens.push({ t, v, pos: this.i });
	}

	private readNumber(): void {
		const s = this.src;
		const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+(?![A-Za-z]))?/.exec(s.slice(this.i));
		if (!m) {
			throw new MathParseError(`Invalid number near “${s.slice(this.i, this.i + 6)}”.`);
		}
		// `2e` or `3e^x` must not swallow the e — the regex only takes e when digits follow.
		this.push('num', m[0]);
		this.i += m[0].length;
	}

	private readSubscript(): string | null {
		const s = this.src;
		if (s[this.i] !== '_') {
			return null;
		}
		let j = this.i + 1;
		while (s[j] === ' ') {
			j++;
		}
		if (s[j] === '{') {
			const end = s.indexOf('}', j);
			if (end < 0) {
				throw new MathParseError('Missing “}” in subscript.');
			}
			const content = s.slice(j + 1, end).replace(/\s+/g, '');
			if (!/^[A-Za-z0-9]+$/.test(content)) {
				return null;
			}
			this.i = end + 1;
			return content;
		}
		if (/[A-Za-z0-9]/.test(s[j] ?? '')) {
			this.i = j + 1;
			return s[j];
		}
		return null;
	}

	private emitIdentifier(name: string): void {
		const fn = canonicalFunctionName(name);
		if (fn || name === 'sum' || name === 'prod' || name === 'frac' || name === 'sqrt') {
			this.push('id', fn ?? name);
			return;
		}
		// Variable-like identifiers may take a subscript: a_1, v_{max}; digits glued to a
		// single letter read as a subscript too (a1 → a_1), like Desmos does.
		const sub = this.readSubscript();
		if (sub) {
			this.push('id', `${name}_${sub}`);
			return;
		}
		if (name.length === 1 && /\d/.test(this.src[this.i] ?? '') && !this.known.has(name + this.src[this.i])) {
			const m = /^\d+/.exec(this.src.slice(this.i));
			if (m && this.src[this.i + m[0].length] !== '.') {
				this.push('id', `${name}_${m[0]}`);
				this.i += m[0].length;
				return;
			}
		}
		this.push('id', name);
	}

	private readWord(): void {
		const s = this.src;
		let j = this.i;
		while (j < s.length && /[A-Za-z]/.test(s[j])) {
			j++;
		}
		// Names the user already defined (parameters like k1, omega) stay whole.
		let run = s.slice(this.i, j);
		const digitTail = /^\d+/.exec(s.slice(j));
		if (digitTail && this.known.has(run + digitTail[0])) {
			run += digitTail[0];
			j += digitTail[0].length;
		}
		this.i = j;
		const parts = splitWord(run, this.known);
		for (let p = 0; p < parts.length; p++) {
			if (p < parts.length - 1) {
				this.pushPlainIdentifier(parts[p]);
			} else {
				this.emitIdentifier(parts[p]);
			}
		}
	}

	private pushPlainIdentifier(name: string): void {
		const fn = canonicalFunctionName(name);
		this.push('id', fn ?? name);
	}

	private readCommand(): void {
		const s = this.src;
		this.i++;
		const m = /^[A-Za-z]+/.exec(s.slice(this.i));
		if (!m) {
			const sym = s[this.i] ?? '';
			this.i++;
			if (sym === '\\') {
				// Row break in cases; skip an optional spacing argument like \\[5pt].
				const spacing = /^\s*\[[^\]]*\]/.exec(s.slice(this.i));
				if (spacing) {
					this.i += spacing[0].length;
				}
				this.push('op', 'row');
				return;
			}
			if (LATEX_SKIP.has(sym)) {
				return;
			}
			if (LATEX_OPERATORS[sym]) {
				this.push('op', LATEX_OPERATORS[sym]);
				return;
			}
			if (sym === '|') {
				this.push('op', '|');
				return;
			}
			throw new MathParseError(`Unknown LaTeX command “\\${sym}”.`);
		}
		const name = m[0];
		this.i += name.length;
		if (LATEX_SKIP.has(name)) {
			return;
		}
		if (name === 'left' || name === 'right') {
			while (s[this.i] === ' ') {
				this.i++;
			}
			const next = s[this.i];
			if (next === '.') {
				this.i++;
				return;
			}
			if (next === '\\') {
				return; // \left\{ or \left\lfloor — handled as its own command
			}
			if (next) {
				this.i++;
				const mapped = next === '[' ? '(' : next === ']' ? ')' : next;
				this.push('op', mapped);
			}
			return;
		}
		if (name === 'begin' || name === 'end') {
			const env = /^\s*\{\s*([A-Za-z*]+)\s*\}/.exec(s.slice(this.i));
			if (!env) {
				throw new MathParseError(`\\${name} needs an environment name.`);
			}
			this.i += env[0].length;
			if (!/^[dr]?cases\*?$/.test(env[1])) {
				throw new MathParseError(`Only the cases environment is supported (found “${env[1]}”).`);
			}
			this.push('op', name === 'begin' ? 'cases' : 'endcases');
			return;
		}
		if (name === 'rfloor' || name === 'rceil') {
			this.push('op', ')');
			return;
		}
		if (name === 'operatorname' || name === 'mathrm' || name === 'text' || name === 'mathit' || name === 'textrm') {
			const open = s.indexOf('{', this.i);
			const close = s.indexOf('}', open);
			if (open < 0 || close < 0) {
				throw new MathParseError(`\\${name} needs {…}.`);
			}
			const word = s.slice(open + 1, close).trim();
			this.i = close + 1;
			const lower = word.replace(/[,.:;]/g, '').trim().toLowerCase();
			if (lower === 'otherwise' || lower === 'else') {
				this.push('op', 'otherwise');
				return;
			}
			if (lower === '' || lower === 'if' || lower === 'for' || lower === 'when' || lower === 'where') {
				return;
			}
			this.emitIdentifier(word);
			return;
		}
		if (LATEX_OPERATORS[name]) {
			this.push('op', LATEX_OPERATORS[name]);
			return;
		}
		const word = LATEX_WORDS[name] ?? name;
		if (word === 'floor' || word === 'ceil') {
			this.push('id', word);
			this.push('op', '(');
			return;
		}
		if (word === 'conj' || word === 'frac' || word === 'sqrt' || word === 'sum' || word === 'prod') {
			this.push('id', word);
			return;
		}
		if (canonicalFunctionName(word) || GREEK_SET.has(word) || CONSTANT_NAMES.has(word) || word === 'exp') {
			this.emitIdentifier(word);
			return;
		}
		throw new MathParseError(`Unknown LaTeX command “\\${name}”.`);
	}
}

/** Split a run of letters into known names and single letters (sinx → sin, x). */
function splitWord(run: string, known: Set<string>): string[] {
	if (known.has(run) || canonicalFunctionName(run) || GREEK_SET.has(run) || CONSTANT_NAMES.has(run)) {
		return [run];
	}
	const out: string[] = [];
	let p = 0;
	while (p < run.length) {
		let best = '';
		for (let len = run.length - p; len >= 2; len--) {
			const piece = run.slice(p, p + len);
			if (known.has(piece) || canonicalFunctionName(piece) || GREEK_SET.has(piece) || piece === 'pi' || piece === 'inf') {
				best = piece;
				break;
			}
		}
		if (best) {
			out.push(best);
			p += best.length;
		} else {
			out.push(run[p]);
			p++;
		}
	}
	return out;
}

/* ── Parser ────────────────────────────────────────────────────────────── */

const RELOPS = new Set(['=', '<', '>', '<=', '>=']);

class Parser {
	private p = 0;
	private absDepth = 0;

	constructor(private readonly toks: Tok[]) {}

	parseTop(): Node {
		const first = this.parseRelation();
		if (!this.isOp(',')) {
			this.expectEof();
			return first;
		}
		const items = [first];
		while (this.eatOp(',')) {
			items.push(this.parseRelation());
		}
		this.expectEof();
		return { k: 'list', items };
	}

	private expectEof(): void {
		const tok = this.peek();
		if (tok.t !== 'eof') {
			if (tok.v === ')' || tok.v === '}') {
				throw new MathParseError(`Unmatched “${tok.v}”.`);
			}
			throw new MathParseError(`Unexpected “${tok.v}”.`);
		}
	}

	private peek(offset = 0): Tok {
		return this.toks[Math.min(this.p + offset, this.toks.length - 1)];
	}

	private isOp(v: string): boolean {
		const tok = this.peek();
		return tok.t === 'op' && tok.v === v;
	}

	private eatOp(v: string): boolean {
		if (this.isOp(v)) {
			this.p++;
			return true;
		}
		return false;
	}

	private expectOp(v: string, message?: string): void {
		if (!this.eatOp(v)) {
			const tok = this.peek();
			throw new MathParseError(message ?? (tok.t === 'eof'
				? `Missing “${v}”.`
				: `Expected “${v}” but found “${tok.v}”.`));
		}
	}

	private parseRelation(): Node {
		const first = this.parseSum();
		const tok = this.peek();
		if (tok.t !== 'op' || !RELOPS.has(tok.v)) {
			return first;
		}
		const items = [first];
		const ops: RelOp[] = [];
		while (this.peek().t === 'op' && RELOPS.has(this.peek().v)) {
			ops.push(this.peek().v as RelOp);
			this.p++;
			if (this.peek().t === 'eof') {
				throw new MathParseError('Nothing after the relation sign.');
			}
			items.push(this.parseSum());
		}
		return { k: 'rel', ops, items };
	}

	private parseSum(): Node {
		let left = this.parseProduct(false);
		for (;;) {
			const op = this.eatOp('+') ? '+' : this.eatOp('-') ? '-' : null;
			if (!op) {
				return left;
			}
			const right = this.parseProduct(false);
			// `0.5x + 2 \{0 ≤ x ≤ 6\}`: the restriction applies to the whole sum, not just to 2.
			if (right.k === 'piece' && right.cases.length === 1 && right.cases[0].cond) {
				const only = right.cases[0];
				left = { k: 'piece', cases: [{ value: { k: 'bin', op, a: left, b: only.value }, cond: only.cond }] };
			} else {
				left = { k: 'bin', op, a: left, b: right };
			}
		}
	}

	/** True when the next token can begin an operand of an implicit product. */
	private startsOperand(stopAtFunction: boolean): boolean {
		const tok = this.peek();
		if (tok.t === 'num') {
			return true;
		}
		if (tok.t === 'id') {
			return !(stopAtFunction && isFunctionToken(tok.v));
		}
		if (tok.t === 'op') {
			if (tok.v === '(' || tok.v === '{') {
				return true;
			}
			if (tok.v === '|') {
				return this.absDepth === 0;
			}
		}
		return false;
	}

	/**
	 * Products: explicit * and /, plus juxtaposition. `implicitOnly` is used for
	 * function arguments written without parentheses (sin 2x cos x).
	 */
	private parseProduct(implicitOnly: boolean): Node {
		let left = this.parseUnary();
		for (;;) {
			if (!implicitOnly && this.eatOp('*')) {
				left = { k: 'bin', op: '*', a: left, b: this.parseUnary() };
			} else if (!implicitOnly && this.eatOp('/')) {
				left = { k: 'bin', op: '/', a: left, b: this.parseUnary() };
			} else if (this.startsOperand(implicitOnly)) {
				const right = this.parsePower();
				// `f(x) \{0 < x < 2\}` — a braced condition restricts the expression before it.
				left = right.k === 'rel'
					? { k: 'piece', cases: [{ value: left, cond: right }] }
					: { k: 'bin', op: '*', a: left, b: right };
			} else {
				return left;
			}
		}
	}

	private parseUnary(): Node {
		if (this.eatOp('-')) {
			const inner = this.parseUnary();
			return inner.k === 'num' ? { k: 'num', v: -inner.v } : { k: 'neg', a: inner };
		}
		if (this.eatOp('+')) {
			return this.parseUnary();
		}
		return this.parsePower();
	}

	private parseExponent(): Node {
		if (this.isOp('{')) {
			return this.parseGroup();
		}
		if (this.eatOp('-')) {
			return { k: 'neg', a: this.parseExponent() };
		}
		return this.parsePower();
	}

	private parsePower(): Node {
		const base = this.parsePostfix();
		if (this.eatOp('^')) {
			return { k: 'bin', op: '^', a: base, b: this.parseExponent() };
		}
		return base;
	}

	private parsePostfix(): Node {
		let node = this.parsePrimary();
		for (;;) {
			if (this.eatOp('!')) {
				node = { k: 'fact', a: node };
			} else if (this.isOp("'") && node.k === 'sym') {
				this.p++;
				node = { k: 'sym', name: `${node.name}'` };
			} else {
				return node;
			}
		}
	}

	private parseGroup(): Node {
		if (this.eatOp('{')) {
			const inner = this.parseSum();
			this.expectOp('}');
			return inner;
		}
		if (this.eatOp('(')) {
			const inner = this.parseSum();
			this.expectOp(')');
			return inner;
		}
		return this.parsePostfix();
	}

	private parsePrimary(): Node {
		const tok = this.peek();
		if (tok.t === 'num') {
			this.p++;
			return { k: 'num', v: Number.parseFloat(tok.v) };
		}
		if (tok.t === 'id') {
			this.p++;
			return this.parseIdentifier(tok.v);
		}
		if (tok.t === 'op') {
			if (tok.v === '(') {
				this.p++;
				const saved = this.absDepth;
				this.absDepth = 0;
				const items = [this.parseSum()];
				while (this.eatOp(',')) {
					items.push(this.parseSum());
				}
				this.absDepth = saved;
				this.expectOp(')', 'Missing closing parenthesis “)”.');
				return items.length === 1 ? items[0] : { k: 'tuple', items };
			}
			if (tok.v === '{') {
				this.p++;
				const saved = this.absDepth;
				this.absDepth = 0;
				// A brace group may hold a relation: \{0<x<2\} restriction, or \boxed{y = …}.
				const inner = this.parseRelation();
				this.absDepth = saved;
				this.expectOp('}', 'Missing closing brace “}”.');
				return inner;
			}
			if (tok.v === 'cases') {
				this.p++;
				return this.parseCases();
			}
			if (tok.v === '|') {
				this.p++;
				this.absDepth++;
				const inner = this.parseSum();
				this.expectOp('|', 'Missing closing “|”.');
				this.absDepth--;
				return { k: 'call', fn: 'abs', args: [inner] };
			}
			if (tok.v === '[') {
				throw new MathParseError('Square brackets are not supported — use ( ).');
			}
		}
		if (tok.t === 'eof') {
			throw new MathParseError('Expression ends too early.');
		}
		throw new MathParseError(`Unexpected “${tok.v}”.`);
	}

	/** \begin{cases} value & condition \\ … \end{cases} */
	private parseCases(): Node {
		const saved = this.absDepth;
		this.absDepth = 0;
		const cases: PieceCase[] = [];
		while (!this.isOp('endcases')) {
			if (this.peek().t === 'eof') {
				throw new MathParseError('Missing \\end{cases}.');
			}
			const value = this.parseSum();
			this.eatOp(',');
			let cond: Node | null = null;
			if (this.eatOp('&')) {
				if (!this.eatOp('otherwise')) {
					cond = this.parseRelation();
					if (cond.k !== 'rel') {
						throw new MathParseError('Each case needs a condition such as x < 2 (or “otherwise”).');
					}
				}
			} else if (this.eatOp('otherwise')) {
				cond = null;
			}
			this.eatOp(',');
			cases.push({ value, cond });
			if (!this.eatOp('row')) {
				break;
			}
		}
		this.expectOp('endcases', 'Missing \\end{cases}.');
		this.absDepth = saved;
		if (cases.length === 0) {
			throw new MathParseError('The cases block is empty.');
		}
		return { k: 'piece', cases };
	}

	private parseIdentifier(name: string): Node {
		if (name === 'frac') {
			const num = this.parseGroup();
			const den = this.parseGroup();
			return { k: 'bin', op: '/', a: num, b: den };
		}
		if (name === 'sqrt') {
			let index: Node | null = null;
			if (this.eatOp('[')) {
				index = this.parseSum();
				this.expectOp(']');
			}
			const arg = this.parseFunctionArgument();
			return index ? { k: 'call', fn: 'root', args: [arg, index] } : { k: 'call', fn: 'sqrt', args: [arg] };
		}
		if (name === 'conj') {
			return { k: 'call', fn: 'conj', args: [this.parseFunctionArgument()] };
		}
		if (name === 'sum' || name === 'prod') {
			return this.parseBigOperator(name);
		}
		if (name === 'gamma' && !this.isOp('(')) {
			return { k: 'sym', name: 'gamma' };
		}
		if (isFunctionToken(name)) {
			return this.parseFunctionCall(name);
		}
		return { k: 'sym', name };
	}

	private parseFunctionArgument(): Node {
		if (this.isOp('{')) {
			return this.parseGroup();
		}
		if (this.isOp('(')) {
			this.p++;
			const inner = this.parseSum();
			this.expectOp(')', 'Missing closing parenthesis “)”.');
			return inner;
		}
		if (this.peek().t === 'eof') {
			throw new MathParseError('Function is missing its argument.');
		}
		return this.parseProduct(true);
	}

	private parseFunctionCall(fn: string): Node {
		let power: Node | null = null;
		let base: Node | null = null;
		// log_2(x), \log_{10} x
		if (this.isOp('_') && (fn === 'log' || fn === 'ln')) {
			this.p++;
			base = this.isOp('{') || this.isOp('(') ? this.parseGroup() : this.parsePrimary();
		}
		// sin^2(x) → (sin x)^2, sin^{-1}(x) → asin(x)
		if (this.eatOp('^')) {
			power = this.parseExponent();
		}
		let args: Node[];
		if (this.isOp('(')) {
			this.p++;
			const saved = this.absDepth;
			this.absDepth = 0;
			args = [this.parseSum()];
			while (this.eatOp(',')) {
				args.push(this.parseSum());
			}
			this.absDepth = saved;
			this.expectOp(')', 'Missing closing parenthesis “)”.');
		} else {
			args = [this.parseFunctionArgument()];
		}

		let fnName = fn;
		let call: Node;
		if (base) {
			call = { k: 'call', fn: 'logb', args: [args[0], base] };
		} else {
			if (power && isMinusOne(power) && INVERSE_OF[fn]) {
				fnName = INVERSE_OF[fn];
				power = null;
			}
			call = { k: 'call', fn: fnName, args };
		}
		return power ? { k: 'bin', op: '^', a: call, b: power } : call;
	}

	private parseBigOperator(kind: 'sum' | 'prod'): Node {
		this.expectOp('_', `\\${kind} needs a lower bound like _{n=1}.`);
		const hasBrace = this.eatOp('{');
		const varTok = this.peek();
		if (varTok.t !== 'id') {
			throw new MathParseError(`\\${kind} needs an index variable, e.g. _{n=1}.`);
		}
		this.p++;
		this.expectOp('=', `\\${kind} lower bound must look like n=1.`);
		const from = this.parseSum();
		if (hasBrace) {
			this.expectOp('}');
		}
		this.expectOp('^', `\\${kind} needs an upper bound like ^{10}.`);
		const to = this.isOp('{') ? this.parseGroup() : this.parsePrimary();
		const body = this.parseProduct(false);
		return { k: kind, v: varTok.v, from, to, body };
	}
}

const INVERSE_OF: Record<string, string> = {
	sin: 'asin', cos: 'acos', tan: 'atan', sec: 'asec', csc: 'acsc', cot: 'acot',
	sinh: 'asinh', cosh: 'acosh', tanh: 'atanh',
};

function isMinusOne(node: Node): boolean {
	return (node.k === 'num' && node.v === -1) || (node.k === 'neg' && node.a.k === 'num' && node.a.v === 1);
}

function isFunctionToken(v: string): boolean {
	return FUNCTION_NAMES.has(v) || v === 'frac' || v === 'sqrt' || v === 'sum' || v === 'prod' || v === 'conj';
}

export interface ParseOptions {
	/** Extra multi-letter names (e.g. existing parameter names) that must not be split. */
	knownNames?: Iterable<string>;
}

export function parseMath(input: string, options: ParseOptions = {}): Node {
	const text = preprocess(input).trim();
	if (!text) {
		throw new MathParseError('Expression is empty.');
	}
	const known = new Set<string>();
	for (const name of options.knownNames ?? []) {
		if (name && /^[A-Za-z]+\d*$/.test(name) && name.length > 1) {
			known.add(name);
		}
	}
	const tokens = new Tokenizer(text, known).run();
	return new Parser(tokens).parseTop();
}

/* ── AST utilities ─────────────────────────────────────────────────────── */

/** Free symbols (bound \sum indices excluded), in first-appearance order. */
export function freeSymbols(node: Node, bound: Set<string> = new Set(), out: string[] = []): string[] {
	switch (node.k) {
		case 'num':
			break;
		case 'sym':
			if (!bound.has(node.name) && !out.includes(node.name)) {
				out.push(node.name);
			}
			break;
		case 'neg':
		case 'fact':
			freeSymbols(node.a, bound, out);
			break;
		case 'bin':
			freeSymbols(node.a, bound, out);
			freeSymbols(node.b, bound, out);
			break;
		case 'call':
			node.args.forEach(arg => freeSymbols(arg, bound, out));
			break;
		case 'tuple':
		case 'list':
		case 'rel':
			node.items.forEach(item => freeSymbols(item, bound, out));
			break;
		case 'piece':
			for (const c of node.cases) {
				freeSymbols(c.value, bound, out);
				if (c.cond) {
					freeSymbols(c.cond, bound, out);
				}
			}
			break;
		case 'sum':
		case 'prod': {
			freeSymbols(node.from, bound, out);
			freeSymbols(node.to, bound, out);
			const inner = new Set(bound);
			inner.add(node.v);
			freeSymbols(node.body, inner, out);
			break;
		}
	}
	return out;
}

/** Substitute symbols by AST nodes (used to bind y = f(x) into x² + y² …). */
export function substitute(node: Node, map: Record<string, Node>): Node {
	switch (node.k) {
		case 'num':
			return node;
		case 'sym':
			return map[node.name] ?? node;
		case 'neg':
			return { k: 'neg', a: substitute(node.a, map) };
		case 'fact':
			return { k: 'fact', a: substitute(node.a, map) };
		case 'bin':
			return { k: 'bin', op: node.op, a: substitute(node.a, map), b: substitute(node.b, map) };
		case 'call':
			return { k: 'call', fn: node.fn, args: node.args.map(arg => substitute(arg, map)) };
		case 'tuple':
		case 'list':
			return { k: node.k, items: node.items.map(item => substitute(item, map)) };
		case 'rel':
			return { k: 'rel', ops: node.ops, items: node.items.map(item => substitute(item, map)) };
		case 'piece':
			return {
				k: 'piece',
				cases: node.cases.map(c => ({ value: substitute(c.value, map), cond: c.cond ? substitute(c.cond, map) : null })),
			};
		case 'sum':
		case 'prod': {
			const inner = { ...map };
			delete inner[node.v];
			return {
				k: node.k,
				v: node.v,
				from: substitute(node.from, map),
				to: substitute(node.to, map),
				body: substitute(node.body, inner),
			};
		}
	}
}

export function containsSymbol(node: Node, name: string): boolean {
	return freeSymbols(node).includes(name);
}
