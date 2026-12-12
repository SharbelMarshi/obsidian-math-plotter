/* ── Differential equations ──────────────────────────────────────────────────
   ODE and PDE graphs plot a solution the user supplies. The equation itself is
   parsed so that:
     - the solution can be checked numerically (finite differences at sample
       points: does it actually satisfy the equation?),
     - a first-order ODE written as y' = f(x, y) can draw its direction field.

   Notations understood
     ODE: y', y'', y''', y^{(4)}, \frac{dy}{dx}, \frac{d^2y}{dx^2}, dy/dx,
          \dot{x}, \ddot{x} (time derivatives), y(x) → y
     PDE: u_t, u_{xx}, u_{xt}, \frac{\partial u}{\partial t},
          \frac{\partial^2 u}{\partial x^2}, \frac{\partial^2 u}{\partial x \partial y},
          \partial_t u, \partial_{xx} u, \nabla^2 u, \Delta u, u(x,t) → u
   ───────────────────────────────────────────────────────────────────────── */

import { compileReal, type RealScope } from './compile';
import { toLatex } from './latex';
import { CONSTANT_NAMES, MathParseError, freeSymbols, normalizeEditorLatex, parseMath, substitute, type Node } from './parser';

export type DiffEqKind = 'ode' | 'pde';

/** A derivative placeholder: ∂^n u / ∂x^a ∂t^b …, or the Laplacian. */
export interface DerivativeTerm {
	symbol: string;
	/** Order per independent variable, in application order. */
	wrt: Array<[string, number]>;
	/** ∇²u — expanded over the spatial variables at check time. */
	laplacian?: boolean;
}

export interface DiffEquation {
	ok: true;
	kind: DiffEqKind;
	/** The unknown function (y, u, x …). */
	dependent: string;
	/** Independent variables named in the equation (may be empty for y' notation). */
	independents: string[];
	derivatives: DerivativeTerm[];
	/** lhs − rhs, with derivative placeholders as symbols. */
	residual: Node;
	order: number;
	/** Free parameters (k, c, ω …). */
	params: string[];
	latex: string;
	/** For y' = f(x, y): f, written in the dependent/independent names. */
	slope?: Node;
}

export interface DiffEqError {
	ok: false;
	error: string;
}

export type DiffEqResult = DiffEquation | DiffEqError;

/** Type guard (no strictNullChecks, so `ok` alone does not narrow). */
export function isDiffEqError(result: DiffEqResult): result is DiffEqError {
	return !result.ok;
}

const PLACEHOLDER = 'mgderiv';
const LAPLACIAN = `${PLACEHOLDER}lap`;

function placeholderName(index: number): string {
	// Letters only, so the tokenizer keeps it whole via knownNames.
	return `${PLACEHOLDER}${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}`;
}

/** Parse an ODE or PDE typed as LaTeX or calculator text. */
export function parseDifferentialEquation(input: string, kind: DiffEqKind): DiffEqResult {
	const source = input?.trim() ?? '';
	if (!source) {
		return { ok: false, error: 'Type the differential equation.' };
	}
	try {
		return parseInner(source, kind);
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
}

function parseInner(source: string, kind: DiffEqKind): DiffEquation {
	let text = normalizeEditorLatex(source.replace(/(?<=[A-Za-z}])\s*"/g, "''"))
		.replace(/\\(?:mathrm|text|operatorname|mathit)\s*\{\s*d\s*\}/g, 'd')
		.replace(/\\(?:mathrm|text|operatorname)\s*\{\s*\\partial\s*\}/g, '\\partial')
		.replace(/\\[dt]frac\b/g, '\\frac')
		.replace(/\\left\s*\\\{|\\right\s*\\\}/g, '')
		.replace(/\\,|\\;|\\!|\\quad/g, ' ');

	const terms: DerivativeTerm[] = [];
	const deps = new Map<string, number>();
	const independents: string[] = [];
	const addIndependent = (name: string) => {
		if (!independents.includes(name)) {
			independents.push(name);
		}
	};
	const register = (dep: string, wrt: Array<[string, number]>, laplacian = false): string => {
		deps.set(dep, (deps.get(dep) ?? 0) + 1);
		if (laplacian) {
			terms.push({ symbol: LAPLACIAN, wrt: [], laplacian: true });
			return ` ${LAPLACIAN} `;
		}
		// Merge repeated variables (∂x∂x → x²) and reuse identical terms.
		const merged: Array<[string, number]> = [];
		for (const [v, n] of wrt) {
			const found = merged.find(entry => entry[0] === v);
			if (found) {
				found[1] += n;
			} else {
				merged.push([v, n]);
			}
			if (v) {
				addIndependent(v);
			}
		}
		const key = JSON.stringify(merged);
		const existing = terms.find(term => !term.laplacian && JSON.stringify(term.wrt) === key);
		if (existing) {
			return ` ${existing.symbol} `;
		}
		const symbol = placeholderName(terms.length);
		terms.push({ symbol, wrt: merged });
		return ` ${symbol} `;
	};
	const num = (raw: string | undefined, fallback = 1) => (raw ? Number.parseInt(raw, 10) : fallback);

	// ∂ fractions: \frac{\partial^2 u}{\partial x^2}, \frac{\partial^2 u}{\partial x \partial t}
	text = text.replace(
		/\\frac\s*\{\s*\\partial\s*(?:\^\s*\{?\s*(\d+)\s*\}?)?\s*([A-Za-z])\s*\}\s*\{((?:\s*\\partial\s*[A-Za-z]\s*(?:\^\s*\{?\s*\d+\s*\}?)?)+)\s*\}/g,
		(_m, _order: string | undefined, dep: string, denom: string) => {
			const wrt: Array<[string, number]> = [];
			for (const part of denom.matchAll(/\\partial\s*([A-Za-z])\s*(?:\^\s*\{?\s*(\d+)\s*\}?)?/g)) {
				wrt.push([part[1], num(part[2])]);
			}
			return register(dep, wrt);
		},
	);
	// \partial_{xx} u, \partial_t u, \partial_x^2 u
	text = text.replace(
		/\\partial\s*_\s*(?:\{\s*([A-Za-z]+)\s*\}|([A-Za-z]))\s*(?:\^\s*\{?\s*(\d+)\s*\}?)?\s*([A-Za-z])(?![A-Za-z])/g,
		(_m, braced: string | undefined, single: string | undefined, power: string | undefined, dep: string) => {
			const vars = (braced ?? single ?? '').split('');
			const wrt: Array<[string, number]> = vars.map(v => [v, 1]);
			if (power && wrt.length === 1) {
				wrt[0][1] = num(power);
			}
			return register(dep, wrt);
		},
	);
	// ∇²u, Δu
	text = text.replace(/\\(?:nabla\s*\^\s*\{?\s*2\s*\}?|Delta)\s*([A-Za-z])(?![A-Za-z])/g, (_m, dep: string) => register(dep, [], true));
	// Leibniz ODE notation: \frac{d^2 y}{dx^2}, \frac{dy}{dx}
	text = text.replace(
		/\\frac\s*\{\s*d\s*(?:\^\s*\{?\s*(\d+)\s*\}?)?\s*([A-Za-z])\s*\}\s*\{\s*d\s*([A-Za-z])\s*(?:\^\s*\{?\s*\d+\s*\}?)?\s*\}/g,
		(_m, order: string | undefined, dep: string, v: string) => register(dep, [[v, num(order)]]),
	);
	// dy/dx, d^2y/dx^2
	text = text.replace(
		/(?<![A-Za-z\\])d\s*(?:\^\s*\{?\s*(\d+)\s*\}?)?\s*([A-Za-z])\s*\/\s*d\s*([A-Za-z])(?:\s*\^\s*\{?\s*\d+\s*\}?)?/g,
		(_m, order: string | undefined, dep: string, v: string) => register(dep, [[v, num(order)]]),
	);
	// Newton dots: \dot{x}, \ddot{x}, \dddot{x} — derivatives in time.
	text = text.replace(/\\(d{0,2})dot\s*(?:\{\s*([A-Za-z])\s*\}|([A-Za-z]))/g, (_m, extra: string, braced: string | undefined, single: string | undefined) => (
		register((braced ?? single) as string, [['t', 1 + extra.length]])
	));
	// y^{(4)}
	text = text.replace(/(?<![A-Za-z\\])([A-Za-z])\s*\^\s*\{\s*\(\s*(\d+)\s*\)\s*\}/g, (_m, dep: string, order: string) => register(dep, [['', num(order)]]));
	// Primes: y', y''
	text = text.replace(/(?<![A-Za-z\\])([A-Za-z])\s*('+)/g, (_m, dep: string, primes: string) => register(dep, [['', primes.length]]));
	// Subscript partials: u_t, u_{xx}, u_{xt} (PDE only — in ODEs subscripts are names like v_0).
	if (kind === 'pde') {
		text = text.replace(/(?<![A-Za-z\\])([A-Za-z])\s*_\s*(?:\{\s*([xyzt]{1,4})\s*\}|([xyzt]))(?![A-Za-z0-9])/g, (_m, dep: string, braced: string | undefined, single: string | undefined) => {
			if ('xyzt'.includes(dep)) {
				return _m;
			}
			return register(dep, (braced ?? single ?? '').split('').map(v => [v, 1] as [string, number]));
		});
	}

	if (terms.length === 0) {
		throw new MathParseError(kind === 'ode'
			? 'No derivative found — write it like y\'\', dy/dx or \\frac{d^2y}{dx^2}.'
			: 'No partial derivative found — write it like u_t, u_{xx} or \\frac{\\partial u}{\\partial t}.');
	}
	const dependent = [...deps.entries()].sort((a, b) => b[1] - a[1])[0][0];

	// u(x, t) → u (and the same after a placeholder: y'(x) → y').
	const callable = [dependent, ...terms.map(term => term.symbol)].map(name => name.replace(/[^A-Za-z]/g, ''));
	text = text.replace(new RegExp(`(?<![A-Za-z\\\\])(${callable.join('|')})\\s*\\(\\s*[A-Za-z](?:\\s*,\\s*[A-Za-z])*\\s*\\)`, 'g'), '$1');

	const known = [...terms.map(term => term.symbol), LAPLACIAN];
	const ast = parseMath(text, { knownNames: known });
	let residual: Node;
	let slope: Node | undefined;
	if (ast.k === 'rel') {
		if (ast.ops.length !== 1 || ast.ops[0] !== '=') {
			throw new MathParseError('Write the equation with a single “=”.');
		}
		const [lhs, rhs] = ast.items;
		residual = { k: 'bin', op: '-', a: lhs, b: rhs };
		const firstOrder = terms.length === 1 && !terms[0].laplacian && terms[0].wrt.length === 1 && terms[0].wrt[0][1] === 1;
		if (kind === 'ode' && firstOrder) {
			const symbol = terms[0].symbol;
			const has = (node: Node) => freeSymbols(node).includes(symbol);
			if (lhs.k === 'sym' && lhs.name === symbol && !has(rhs)) {
				slope = rhs;
			} else if (rhs.k === 'sym' && rhs.name === symbol && !has(lhs)) {
				slope = lhs;
			}
		}
	} else if (ast.k === 'list' || ast.k === 'tuple') {
		throw new MathParseError('Type one equation.');
	} else {
		residual = ast;
	}

	const placeholderSet = new Set(known);
	const params = freeSymbols(residual).filter(name => !placeholderSet.has(name)
		&& name !== dependent
		&& !independents.includes(name)
		&& !CONSTANT_NAMES.has(name));
	// Lone x / t in the equation are independent variables, not sliders.
	for (const candidate of ['x', 'y', 'z', 't']) {
		const at = params.indexOf(candidate);
		if (at >= 0 && candidate !== dependent) {
			params.splice(at, 1);
			addIndependent(candidate);
		}
	}
	const order = Math.max(...terms.map(term => (term.laplacian ? 2 : term.wrt.reduce((sum, [, n]) => sum + n, 0))));

	return {
		ok: true,
		kind,
		dependent,
		independents: independents.filter(Boolean),
		derivatives: terms,
		residual,
		order,
		params,
		latex: safeLatex(source),
		slope,
	};
}

function safeLatex(source: string): string {
	return normalizeEditorLatex(source);
}

/* ── Checking a solution ───────────────────────────────────────────────── */

export interface SolutionCheck {
	status: 'ok' | 'fail' | 'unknown';
	message: string;
}

export interface SolutionInput {
	/** Body of the solution, e.g. e^{-t} sin(x). */
	body: Node;
	/** Variables the solution was analysed with (x; x, t …). */
	vars: string[];
	/** Free symbols of the body. */
	symbols: string[];
}

/**
 * Evaluate the equation's residual on the solution at scattered points.
 * `rangeOf` gives a sampling interval for each independent variable.
 */
export function checkSolution(
	eq: DiffEquation,
	solution: SolutionInput,
	scope: RealScope,
	rangeOf: (name: string) => [number, number],
): SolutionCheck {
	// Independent variables: from the equation, plus whatever the solution varies in.
	const vars: string[] = [];
	const add = (name: string) => {
		if (name && name !== eq.dependent && !vars.includes(name)) {
			vars.push(name);
		}
	};
	eq.independents.forEach(add);
	solution.vars.forEach(add);
	for (const name of ['x', 'y', 'z', 't']) {
		if (solution.symbols.includes(name)) {
			add(name);
		}
	}
	if (vars.length === 0) {
		add('x');
	}
	// In y' notation the derivative variable is the solution's variable.
	const ode1 = eq.kind === 'ode' ? (eq.independents[0] ?? solution.vars[0] ?? vars[0]) : '';
	if (eq.kind === 'ode' && eq.independents[0] && solution.vars[0] && !solution.symbols.includes(eq.independents[0])) {
		// The equation says t but the solution uses x (or vice versa): treat them as the same variable.
		const renamed = substitute(solution.body, { [solution.vars[0]]: { k: 'sym', name: eq.independents[0] } });
		solution = { ...solution, body: renamed, vars: [eq.independents[0]] };
	}
	const spatial = vars.filter(v => v !== 't');

	let U: (point: RealScope) => number;
	let R: (point: RealScope) => number;
	try {
		const uFn = compileReal(solution.body);
		const rFn = compileReal(eq.residual);
		U = point => uFn({ ...scope, ...point });
		R = point => rFn(point);
	} catch (err) {
		return { status: 'unknown', message: err instanceof Error ? err.message : 'Could not evaluate the solution.' };
	}

	const derivative = (point: RealScope, wrt: Array<[string, number]>): number => {
		const total = wrt.reduce((sum, [, n]) => sum + n, 0);
		const stencil = (p: RealScope, rest: Array<[string, number]>): number => {
			if (rest.length === 0) {
				return U(p);
			}
			const [[name, n], ...tail] = rest;
			const v = name || ode1 || vars[0];
			const span = rangeOf(v);
			const h = (total <= 2 ? 1e-3 : total === 3 ? 6e-3 : 2e-2) * Math.max(1, (span[1] - span[0]) / 8);
			let sum = 0;
			for (let k = 0; k <= n; k++) {
				const coef = binomial(n, k) * (k % 2 === 0 ? 1 : -1);
				sum += coef * stencil({ ...p, [v]: p[v] + (n / 2 - k) * h }, tail);
			}
			return sum / Math.pow(h, n);
		};
		return stencil(point, wrt);
	};

	const SAMPLES = 28;
	let checked = 0;
	let worst = 0;
	let worstPoint: RealScope | null = null;
	let worstResidual = 0;
	for (let s = 0; s < SAMPLES; s++) {
		const point: RealScope = {};
		vars.forEach((name, axis) => {
			const [lo, hi] = rangeOf(name);
			// Low-discrepancy points, kept off the window edges.
			const u = fract(0.5 + (s + 1) * [0.6180339887, 0.7548776662, 0.5698402910, 0.4142135624][axis % 4]);
			point[name] = lo + (hi - lo) * (0.08 + 0.84 * u);
		});
		const value = U(point);
		if (!Number.isFinite(value)) {
			continue;
		}
		const env: RealScope = { ...scope, ...point, [eq.dependent]: value };
		let magnitude = Math.abs(value);
		let finite = true;
		for (const term of eq.derivatives) {
			let d: number;
			if (term.laplacian) {
				d = (spatial.length ? spatial : [vars[0]]).reduce((sum, v) => sum + derivative(point, [[v, 2]]), 0);
			} else {
				d = derivative(point, term.wrt);
			}
			if (!Number.isFinite(d)) {
				finite = false;
				break;
			}
			env[term.symbol] = d;
			magnitude = Math.max(magnitude, Math.abs(d));
		}
		if (!finite) {
			continue;
		}
		const r = R(env);
		if (!Number.isFinite(r)) {
			continue;
		}
		checked++;
		const relative = Math.abs(r) / Math.max(1, magnitude);
		if (relative > worst) {
			worst = relative;
			worstPoint = point;
			worstResidual = r;
		}
	}

	if (checked < 5) {
		return { status: 'unknown', message: 'Could not evaluate the solution at enough points to check it.' };
	}
	const tolerance = eq.order >= 3 ? 5e-3 : 2e-3;
	if (worst <= tolerance) {
		return { status: 'ok', message: `The solution satisfies the equation (checked at ${checked} points).` };
	}
	const where = worstPoint
		? Object.entries(worstPoint).map(([name, value]) => `${name} = ${Number.parseFloat(value.toPrecision(3))}`).join(', ')
		: '';
	return {
		status: 'fail',
		message: `This doesn't satisfy the equation: at ${where} the two sides differ by ${Number.parseFloat(Math.abs(worstResidual).toPrecision(3))}.`,
	};
}

function fract(v: number): number {
	return v - Math.floor(v);
}

function binomial(n: number, k: number): number {
	let out = 1;
	for (let i = 1; i <= k; i++) {
		out = (out * (n - k + i)) / i;
	}
	return out;
}

/** LaTeX of the parsed residual (debugging / tests). */
export function residualLatex(eq: DiffEquation): string {
	return toLatex(eq.residual);
}
