/* ── AST → evaluator closures ────────────────────────────────────────────────
   Two backends over the same AST:
   - real:    fast number closures; anything undefined (√−1, log 0) is NaN
   - complex: Complex closures for domain colouring and complex-valued curves
   Scopes are plain objects keyed by symbol name.
   ───────────────────────────────────────────────────────────────────────── */

import {
	C_I,
	C_NAN,
	cAbs,
	cAcos,
	cAcosh,
	cAdd,
	cArg,
	cAsin,
	cAsinh,
	cAtan,
	cAtanh,
	cConj,
	cCos,
	cCosh,
	cDiv,
	cExp,
	cLog,
	cMul,
	cNeg,
	cPow,
	cSin,
	cSinh,
	cSqrt,
	cSub,
	cTan,
	cTanh,
	cx,
	gammaReal,
	type Complex,
} from './complex';
import { MathParseError, type Node } from './parser';

export type RealScope = Record<string, number>;
export type ComplexScope = Record<string, Complex>;
export type RealFn = (scope: RealScope) => number;
export type ComplexFn = (scope: ComplexScope) => Complex;

const MAX_LOOP_TERMS = 10000;

const FN_ARITY: Record<string, [number, number]> = {
	atan2: [2, 2], mod: [2, 2], pow: [2, 2], root: [2, 2], logb: [2, 2],
	min: [1, 64], max: [1, 64], log: [1, 2],
};

function checkArity(fn: string, count: number): void {
	const [min, max] = FN_ARITY[fn] ?? [1, 1];
	if (count < min || count > max) {
		const expected = min === max ? `${min}` : `${min}–${max}`;
		throw new MathParseError(`${fn}() takes ${expected} argument${max === 1 ? '' : 's'}, got ${count}.`);
	}
}

function realFactorial(n: number): number {
	return gammaReal(n + 1);
}

function realCall(fn: string, a: number[]): number {
	const x = a[0];
	switch (fn) {
		case 'sin': return Math.sin(x);
		case 'cos': return Math.cos(x);
		case 'tan': return Math.tan(x);
		case 'sec': return 1 / Math.cos(x);
		case 'csc': return 1 / Math.sin(x);
		case 'cot': return 1 / Math.tan(x);
		case 'asin': return Math.asin(x);
		case 'acos': return Math.acos(x);
		case 'atan': return a.length === 2 ? Math.atan2(a[0], a[1]) : Math.atan(x);
		case 'asec': return Math.acos(1 / x);
		case 'acsc': return Math.asin(1 / x);
		case 'acot': return Math.atan(1 / x);
		case 'atan2': return Math.atan2(a[0], a[1]);
		case 'sinh': return Math.sinh(x);
		case 'cosh': return Math.cosh(x);
		case 'tanh': return Math.tanh(x);
		case 'sech': return 1 / Math.cosh(x);
		case 'csch': return 1 / Math.sinh(x);
		case 'coth': return 1 / Math.tanh(x);
		case 'asinh': return Math.asinh(x);
		case 'acosh': return Math.acosh(x);
		case 'atanh': return Math.atanh(x);
		case 'sqrt': return Math.sqrt(x);
		case 'cbrt': return Math.cbrt(x);
		case 'root': {
			const n = a[1];
			if (x < 0 && Number.isInteger(n) && Math.abs(n) % 2 === 1) {
				return -Math.pow(-x, 1 / n);
			}
			return Math.pow(x, 1 / n);
		}
		case 'abs': return Math.abs(x);
		case 'ln': return Math.log(x);
		case 'log': return a.length === 2 ? Math.log(a[0]) / Math.log(a[1]) : Math.log(x);
		case 'logb': return Math.log(a[0]) / Math.log(a[1]);
		case 'log10': return Math.log10(x);
		case 'log2': return Math.log2(x);
		case 'exp': return Math.exp(x);
		case 'floor': return Math.floor(x);
		case 'ceil': return Math.ceil(x);
		case 'round': return Math.round(x);
		case 'sign': return Math.sign(x);
		case 'mod': return a[0] - a[1] * Math.floor(a[0] / a[1]);
		case 'min': return Math.min(...a);
		case 'max': return Math.max(...a);
		case 'pow': return realPow(a[0], a[1]);
		case 'gamma': return gammaReal(x);
		case 'factorial': return realFactorial(x);
		case 're': return x;
		case 'im': return 0;
		case 'arg': return x < 0 ? Math.PI : 0;
		case 'conj': return x;
		default: return Number.NaN;
	}
}

/** Real power that keeps odd roots of negatives real: (−8)^(1/3) = −2. */
function realPow(base: number, exponent: number): number {
	if (base < 0 && !Number.isInteger(exponent)) {
		const inv = 1 / exponent;
		const rounded = Math.round(inv);
		if (Math.abs(inv - rounded) < 1e-9 && Math.abs(rounded) % 2 === 1) {
			return -Math.pow(-base, exponent);
		}
	}
	return Math.pow(base, exponent);
}

const REAL_CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, inf: Infinity };

export function compileReal(node: Node): RealFn {
	switch (node.k) {
		case 'num': {
			const v = node.v;
			return () => v;
		}
		case 'sym': {
			const name = node.name;
			if (name in REAL_CONSTANTS) {
				const v = REAL_CONSTANTS[name];
				return scope => (name in scope ? scope[name] : v);
			}
			if (name === 'i') {
				return scope => ('i' in scope ? scope.i : Number.NaN);
			}
			return scope => {
				const v = scope[name];
				return v === undefined ? Number.NaN : v;
			};
		}
		case 'neg': {
			const a = compileReal(node.a);
			return s => -a(s);
		}
		case 'fact': {
			const a = compileReal(node.a);
			return s => realFactorial(a(s));
		}
		case 'bin': {
			const a = compileReal(node.a);
			const b = compileReal(node.b);
			switch (node.op) {
				case '+': return s => a(s) + b(s);
				case '-': return s => a(s) - b(s);
				case '*': return s => a(s) * b(s);
				case '/': return s => a(s) / b(s);
				case '^': {
					// e^x is common enough to deserve the direct path.
					if (node.a.k === 'sym' && node.a.name === 'e') {
						return s => Math.exp(b(s));
					}
					return s => realPow(a(s), b(s));
				}
			}
			break;
		}
		case 'call': {
			checkArity(node.fn, node.args.length);
			const fn = node.fn;
			const args = node.args.map(compileReal);
			if (args.length === 1) {
				const a0 = args[0];
				return s => realCall(fn, [a0(s)]);
			}
			return s => realCall(fn, args.map(arg => arg(s)));
		}
		case 'sum':
		case 'prod': {
			const from = compileReal(node.from);
			const to = compileReal(node.to);
			const body = compileReal(node.body);
			const v = node.v;
			const isSum = node.k === 'sum';
			return s => {
				const lo = Math.ceil(from(s));
				const hi = Math.floor(to(s));
				if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo > MAX_LOOP_TERMS) {
					return Number.NaN;
				}
				const inner: RealScope = Object.create(s) as RealScope;
				let acc = isSum ? 0 : 1;
				for (let n = lo; n <= hi; n++) {
					inner[v] = n;
					acc = isSum ? acc + body(inner) : acc * body(inner);
				}
				return acc;
			};
		}
		case 'tuple':
		case 'list':
			throw new MathParseError('A list or point cannot be used as a number here.');
		case 'rel':
			throw new MathParseError('Relations (=, <) can only appear at the top level.');
		case 'piece': {
			const cases = node.cases.map(c => ({ value: compileReal(c.value), cond: c.cond ? compileCondition(c.cond) : null }));
			return s => {
				for (const c of cases) {
					if (!c.cond || c.cond(s)) {
						return c.value(s);
					}
				}
				return Number.NaN;
			};
		}
	}
	throw new MathParseError('Unsupported expression.');
}

const CONDITION_EPS = 1e-9;

/** Compile a relation chain (0 < x ≤ 2, x = 1) into a predicate. */
export function compileCondition(node: Node): (scope: RealScope) => boolean {
	if (node.k !== 'rel') {
		throw new MathParseError('A condition must be a comparison such as x < 2.');
	}
	const items = node.items.map(compileReal);
	const ops = node.ops;
	return s => {
		let left = items[0](s);
		for (let i = 0; i < ops.length; i++) {
			const right = items[i + 1](s);
			if (Number.isNaN(left) || Number.isNaN(right)) {
				return false;
			}
			const tol = CONDITION_EPS * Math.max(1, Math.abs(left), Math.abs(right));
			const holds = ops[i] === '<' ? left < right
				: ops[i] === '>' ? left > right
					: ops[i] === '<=' ? left <= right + tol
						: ops[i] === '>=' ? left >= right - tol
							: Math.abs(left - right) <= tol;
			if (!holds) {
				return false;
			}
			left = right;
		}
		return true;
	};
}

/* ── Complex backend ───────────────────────────────────────────────────── */

function complexCall(fn: string, a: Complex[]): Complex {
	const z = a[0];
	switch (fn) {
		case 'sin': return cSin(z);
		case 'cos': return cCos(z);
		case 'tan': return cTan(z);
		case 'sec': return cDiv(cx(1), cCos(z));
		case 'csc': return cDiv(cx(1), cSin(z));
		case 'cot': return cDiv(cCos(z), cSin(z));
		case 'asin': return cAsin(z);
		case 'acos': return cAcos(z);
		case 'atan': return cAtan(z);
		case 'asec': return cAcos(cDiv(cx(1), z));
		case 'acsc': return cAsin(cDiv(cx(1), z));
		case 'acot': return cAtan(cDiv(cx(1), z));
		case 'atan2': return cx(Math.atan2(a[0].re, a[1].re));
		case 'sinh': return cSinh(z);
		case 'cosh': return cCosh(z);
		case 'tanh': return cTanh(z);
		case 'sech': return cDiv(cx(1), cCosh(z));
		case 'csch': return cDiv(cx(1), cSinh(z));
		case 'coth': return cDiv(cCosh(z), cSinh(z));
		case 'asinh': return cAsinh(z);
		case 'acosh': return cAcosh(z);
		case 'atanh': return cAtanh(z);
		case 'sqrt': return cSqrt(z);
		case 'cbrt': return cPow(z, cx(1 / 3));
		case 'root': return cPow(z, cDiv(cx(1), a[1]));
		case 'abs': return cx(cAbs(z));
		case 'ln': return cLog(z);
		case 'log': return a.length === 2 ? cDiv(cLog(a[0]), cLog(a[1])) : cLog(z);
		case 'logb': return cDiv(cLog(a[0]), cLog(a[1]));
		case 'log10': return cDiv(cLog(z), cx(Math.LN10));
		case 'log2': return cDiv(cLog(z), cx(Math.LN2));
		case 'exp': return cExp(z);
		case 'floor': return cx(Math.floor(z.re), Math.floor(z.im));
		case 'ceil': return cx(Math.ceil(z.re), Math.ceil(z.im));
		case 'round': return cx(Math.round(z.re), Math.round(z.im));
		case 'sign': {
			const m = cAbs(z);
			return m === 0 ? cx(0) : cx(z.re / m, z.im / m);
		}
		case 'mod': return cx(realCall('mod', [a[0].re, a[1].re]));
		case 'min': return cx(Math.min(...a.map(v => v.re)));
		case 'max': return cx(Math.max(...a.map(v => v.re)));
		case 'pow': return cPow(a[0], a[1]);
		case 'gamma': return z.im === 0 ? cx(gammaReal(z.re)) : C_NAN;
		case 'factorial': return z.im === 0 ? cx(realFactorial(z.re)) : C_NAN;
		case 're': return cx(z.re);
		case 'im': return cx(z.im);
		case 'arg': return cx(cArg(z));
		case 'conj': return cConj(z);
		default: return C_NAN;
	}
}

const COMPLEX_CONSTANTS: Record<string, Complex> = {
	pi: cx(Math.PI), e: cx(Math.E), inf: cx(Infinity), i: C_I,
};

export function compileComplex(node: Node): ComplexFn {
	switch (node.k) {
		case 'num': {
			const v = cx(node.v);
			return () => v;
		}
		case 'sym': {
			const name = node.name;
			const constant = COMPLEX_CONSTANTS[name];
			if (constant) {
				return scope => scope[name] ?? constant;
			}
			return scope => scope[name] ?? C_NAN;
		}
		case 'neg': {
			const a = compileComplex(node.a);
			return s => cNeg(a(s));
		}
		case 'fact': {
			const a = compileComplex(node.a);
			return s => complexCall('factorial', [a(s)]);
		}
		case 'bin': {
			const a = compileComplex(node.a);
			const b = compileComplex(node.b);
			switch (node.op) {
				case '+': return s => cAdd(a(s), b(s));
				case '-': return s => cSub(a(s), b(s));
				case '*': return s => cMul(a(s), b(s));
				case '/': return s => cDiv(a(s), b(s));
				case '^': {
					if (node.a.k === 'sym' && node.a.name === 'e') {
						return s => cExp(b(s));
					}
					return s => cPow(a(s), b(s));
				}
			}
			break;
		}
		case 'call': {
			checkArity(node.fn, node.args.length);
			const fn = node.fn;
			const args = node.args.map(compileComplex);
			return s => complexCall(fn, args.map(arg => arg(s)));
		}
		case 'sum':
		case 'prod': {
			const from = compileComplex(node.from);
			const to = compileComplex(node.to);
			const body = compileComplex(node.body);
			const v = node.v;
			const isSum = node.k === 'sum';
			return s => {
				const lo = Math.ceil(from(s).re);
				const hi = Math.floor(to(s).re);
				if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo > MAX_LOOP_TERMS) {
					return C_NAN;
				}
				const inner: ComplexScope = Object.create(s) as ComplexScope;
				let acc = cx(isSum ? 0 : 1);
				for (let n = lo; n <= hi; n++) {
					inner[v] = cx(n);
					acc = isSum ? cAdd(acc, body(inner)) : cMul(acc, body(inner));
				}
				return acc;
			};
		}
		case 'piece': {
			// Conditions compare real numbers; evaluate them on the real parts of the scope.
			const cases = node.cases.map(c => ({ value: compileComplex(c.value), cond: c.cond ? compileCondition(c.cond) : null }));
			return scope => {
				const real: RealScope = {};
				for (const key of Object.keys(scope)) {
					real[key] = scope[key].im === 0 ? scope[key].re : Number.NaN;
				}
				for (const c of cases) {
					if (!c.cond || c.cond(real)) {
						return c.value(scope);
					}
				}
				return C_NAN;
			};
		}
		default:
			throw new MathParseError('Unsupported expression in complex mode.');
	}
	throw new MathParseError('Unsupported expression.');
}

/** True when the expression needs complex arithmetic (uses i or complex-only functions). */
export function usesComplexArithmetic(node: Node, bound: Set<string> = new Set()): boolean {
	switch (node.k) {
		case 'sym':
			return node.name === 'i' && !bound.has('i');
		case 'num':
			return false;
		case 'neg':
		case 'fact':
			return usesComplexArithmetic(node.a, bound);
		case 'bin':
			return usesComplexArithmetic(node.a, bound) || usesComplexArithmetic(node.b, bound);
		case 'call':
			return node.args.some(arg => usesComplexArithmetic(arg, bound));
		case 'tuple':
		case 'list':
		case 'rel':
			return node.items.some(item => usesComplexArithmetic(item, bound));
		case 'piece':
			return node.cases.some(c => usesComplexArithmetic(c.value, bound) || (c.cond ? usesComplexArithmetic(c.cond, bound) : false));
		case 'sum':
		case 'prod': {
			const inner = new Set(bound);
			inner.add(node.v);
			return usesComplexArithmetic(node.from, bound)
				|| usesComplexArithmetic(node.to, bound)
				|| usesComplexArithmetic(node.body, inner);
		}
	}
}

/**
 * Evaluate a constant expression such as `2pi`, `-π/2`, `\sqrt{2}` or `1e-3`.
 * Returns null for anything that is not a finite real constant.
 */
export function evaluateConstant(node: Node, params: RealScope = {}): number | null {
	try {
		const value = compileReal(node)(params);
		return Number.isFinite(value) ? value : null;
	} catch {
		return null;
	}
}
