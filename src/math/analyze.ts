/* ── Expression analysis ─────────────────────────────────────────────────────
   One input field, no hard-coded variables: the analyser reads what was typed
   and decides what kind of graph it is, which symbols are the independent
   variables, and which are free parameters (turned into sliders).

     sin(x)              → explicit curve y = f(x)
     x^2 + y^2 = 9       → implicit curve
     y < x^2, |x|+|y|≤2  → shaded inequality region
     r = 1 + cos θ       → polar curve
     (cos t, sin 2t)     → parametric curve (3 components → 3D)
     z = sin(x)cos(y)    → surface;   x^2 - y^2 → surface
     z^2 + 1, f(z)=…     → complex function (domain colouring)
     e^{ix}              → complex-valued curve (Re and Im)
     y' = x - y          → slope field (+ solutions through points)
     (1,2), (3,4)        → points
   ───────────────────────────────────────────────────────────────────────── */

import { usesComplexArithmetic } from './compile';
import { toLatex } from './latex';
import {
	CONSTANT_NAMES,
	MathParseError,
	freeSymbols,
	normalizeEditorLatex,
	parseMath,
	type Node,
	type RelOp,
} from './parser';

export type ExprKind =
	| 'explicit'
	| 'explicitX'
	| 'implicit'
	| 'inequality'
	| 'polar'
	| 'parametric2d'
	| 'parametric3d'
	| 'points'
	| 'surface'
	| 'complexDomain'
	| 'complexCurve'
	| 'slopefield'
	| 'implicit3d'
	| 'complexSurface'
	| 'field3d';

export interface InequalityCondition {
	/** Condition holds when `op` relates lhs and rhs, i.e. F = lhs − rhs satisfies F op 0. */
	lhs: Node;
	rhs: Node;
	op: Exclude<RelOp, '='>;
}

export interface ExprAnalysis {
	ok: true;
	input: string;
	kind: ExprKind;
	dim: 2 | 3;
	/** Independent variables, in the order the renderer feeds them. */
	vars: string[];
	/** Free symbols that are neither variables nor constants — become sliders. */
	params: string[];
	/** Whole input as LaTeX, for display. */
	latex: string;
	/** Optional definition name when typed as f(x) = … */
	fnName?: string;
	/** Name of the output for `V_out = g(V_in)`-style definitions (y-axis label). */
	dependent?: string;
	complex: boolean;
	ast: Node;
	/** explicit/explicitX/polar/surface/complex*: the body; slopefield: dy/dx. */
	body?: Node;
	/** Parametric components. */
	components?: Node[];
	/** implicit: F(x, y) = 0; implicit3d: F(x, y, z) = 0. */
	implicitF?: Node;
	conditions?: InequalityCondition[];
	pointList?: Node[][];
}

export interface ExprError {
	ok: false;
	input: string;
	error: string;
}

export type ExprResult = ExprAnalysis | ExprError;

/** Type guard (the project builds without strictNullChecks, so `ok` alone does not narrow). */
export function isExprError(result: ExprResult): result is ExprError {
	return !result.ok;
}

export const KIND_LABELS: Record<ExprKind, string> = {
	explicit: 'Function',
	explicitX: 'Function of y',
	implicit: 'Implicit curve',
	inequality: 'Inequality region',
	polar: 'Polar curve',
	parametric2d: 'Parametric curve',
	parametric3d: 'Parametric 3D curve',
	points: 'Points',
	surface: '3D surface',
	complexDomain: 'Complex function',
	complexCurve: 'Complex-valued curve',
	slopefield: 'Differential equation',
	implicit3d: 'Implicit 3D surface',
	complexSurface: 'Complex surface',
	field3d: 'Colour cube f(x, y, z)',
};

const ANGLE_VARS = ['theta', 'phi', 't'];
const PARAMETRIC_VARS = ['t', 's', 'u', 'theta', 'phi'];

function sym(name: string): Node {
	return { k: 'sym', name };
}

function isSym(node: Node, name: string): boolean {
	return node.k === 'sym' && node.name === name;
}

function symbols(node: Node): string[] {
	return freeSymbols(node).filter(name => !CONSTANT_NAMES.has(name));
}

function without(list: string[], ...remove: string[]): string[] {
	return list.filter(item => !remove.includes(item));
}

/** `f(x) = …`, `g(x, y) = …`, `f(z) = …` definitions. */
const DEFINITION = /^\s*([A-Za-z])\s*\(\s*([A-Za-z]+(?:\s*,\s*[A-Za-z]+)*)\s*\)\s*=(?!=)/;
/** dy/dx = …, \frac{dy}{dx} = …, y' = … */
const DERIVATIVE = /^\s*(?:d\s*y\s*\/\s*d\s*x|\\frac\s*\{\s*d\s*y\s*\}\s*\{\s*d\s*x\s*\}|y\s*['′])\s*=(?!=)/;

export interface AnalyzeOptions {
	/** Existing parameter names — kept whole when splitting letter runs. */
	knownNames?: Iterable<string>;
	/** Interpret a bare two-variable expression as an implicit level set instead of a surface. */
	preferImplicit?: boolean;
}

export function analyzeExpression(input: string, options: AnalyzeOptions = {}): ExprResult {
	if (!input.trim()) {
		return { ok: false, input, error: 'Type an expression.' };
	}
	try {
		return analyzeInner(normalizeEditorLatex(input.trim()), options);
	} catch (err) {
		const message = err instanceof MathParseError || err instanceof Error ? err.message : String(err);
		return { ok: false, input, error: message };
	}
}

function result(
	input: string,
	ast: Node,
	kind: ExprKind,
	vars: string[],
	params: string[],
	extra: Partial<ExprAnalysis> = {},
): ExprAnalysis {
	const dim = kind === 'surface' || kind === 'parametric3d' || kind === 'implicit3d' || kind === 'complexSurface' || kind === 'field3d' ? 3 : 2;
	return {
		ok: true,
		input,
		kind,
		dim,
		vars,
		params,
		latex: toLatex(ast),
		complex: usesComplexArithmetic(ast),
		ast,
		...extra,
	};
}

function analyzeInner(text: string, options: AnalyzeOptions): ExprAnalysis {
	const parseOpts = { knownNames: options.knownNames };

	// y' = f(x, y): slope field
	if (DERIVATIVE.test(text)) {
		const rhsText = text.replace(DERIVATIVE, '');
		const body = parseMath(rhsText, parseOpts);
		const ast: Node = { k: 'rel', ops: ['='], items: [{ k: 'sym', name: "y'" }, body] };
		return result(text, ast, 'slopefield', ['x', 'y'], without(symbols(body), 'x', 'y'), { body });
	}

	// f(x) = …  /  f(x, y) = …  /  f(z) = …
	const def = DEFINITION.exec(text);
	if (def) {
		const fnName = def[1];
		const args = def[2].split(',').map(arg => arg.trim());
		const body = parseMath(text.slice(def[0].length), parseOpts);
		const ast: Node = {
			k: 'rel',
			ops: ['='],
			items: [{ k: 'call', fn: fnName, args: args.map(sym) }, body],
		};
		const free = symbols(body);
		if (args.length === 1) {
			const v = args[0];
			const params = without(free, v);
			if (v === 'z') {
				return result(text, ast, 'complexDomain', ['z'], params, { body, fnName });
			}
			if (usesComplexArithmetic(body)) {
				return result(text, ast, 'complexCurve', [v], params, { body, fnName });
			}
			return result(text, ast, 'explicit', [v], params, { body, fnName });
		}
		if (args.length === 2) {
			return result(text, ast, 'surface', args, without(free, ...args), { body, fnName });
		}
		if (args.length === 3) {
			// E(x, y, z) = …: a scalar field, drawn as a colour cube.
			return result(text, ast, 'field3d', args, without(free, ...args), { body, fnName });
		}
		throw new MathParseError('Definitions with more than three variables are not supported.');
	}

	const ast = parseMath(text, parseOpts);

	if (ast.k === 'list') {
		return analyzeList(text, ast);
	}
	if (ast.k === 'tuple') {
		return analyzeTuple(text, ast);
	}
	if (ast.k === 'rel') {
		return analyzeRelation(text, ast, options);
	}
	return analyzePlain(text, ast, options);
}

function analyzeList(text: string, ast: Extract<Node, { k: 'list' }>): ExprAnalysis {
	const rows: Node[][] = [];
	for (const item of ast.items) {
		if (item.k !== 'tuple' || item.items.length < 2 || item.items.length > 3) {
			throw new MathParseError('Separate several points like (1, 2), (3, 4).');
		}
		rows.push(item.items);
	}
	const params = symbols(ast);
	return result(text, ast, 'points', [], params, { pointList: rows });
}

function analyzeTuple(text: string, ast: Extract<Node, { k: 'tuple' }>): ExprAnalysis {
	if (ast.items.length < 2 || ast.items.length > 3) {
		throw new MathParseError('A point or parametric curve needs 2 or 3 components.');
	}
	const free = symbols(ast);
	const param = PARAMETRIC_VARS.find(name => free.includes(name))
		?? free.find(name => !['x', 'y', 'z'].includes(name));
	if (!param) {
		return result(text, ast, 'points', [], free, { pointList: [ast.items] });
	}
	const kind = ast.items.length === 3 ? 'parametric3d' : 'parametric2d';
	return result(text, ast, kind, [param], without(free, param), { components: ast.items });
}

/** Symbols that already have a fixed meaning and can't name a custom output. */
const RESERVED_OUTPUTS = new Set(['x', 'y', 'z', 'r', 'w', 't', 'theta', 'e', 'i', 'pi']);

/**
 * `V_out = (V_in + 9)/3`, `P = P_0 e^{kt}`: a lone symbol on one side that does
 * not appear on the other is the output; the other side is a function of the
 * remaining free symbol(s). Returns null when that reading doesn't apply.
 */
function namedExplicit(
	text: string,
	ast: Node,
	side: Node,
	other: Node,
	otherFree: string[],
	known: Set<string>,
): ExprAnalysis | null {
	if (side.k !== 'sym' || RESERVED_OUTPUTS.has(side.name) || otherFree.includes(side.name)) {
		return null;
	}
	if (otherFree.includes('x') && otherFree.includes('y')) {
		return result(text, ast, 'surface', ['x', 'y'], without(otherFree, 'x', 'y'), { body: other, dependent: side.name });
	}
	// Prefer conventional inputs, then any symbol that isn't an existing slider.
	const variable = ['x', 't', 'theta'].find(name => otherFree.includes(name))
		?? otherFree.find(name => !known.has(name))
		?? otherFree[0]
		?? 'x';
	const kind = usesComplexArithmetic(other) ? 'complexCurve' : 'explicit';
	return result(text, ast, kind, [variable], without(otherFree, variable), { body: other, dependent: side.name });
}

function analyzeRelation(text: string, ast: Extract<Node, { k: 'rel' }>, options: AnalyzeOptions): ExprAnalysis {
	const ops = ast.ops;
	if (ops.includes('=') && ops.length > 1) {
		throw new MathParseError('Mixing “=” with inequalities is not supported.');
	}

	if (ops.length === 1 && ops[0] === '=') {
		const [lhs, rhs] = ast.items;
		const lFree = symbols(lhs);
		const rFree = symbols(rhs);

		const explicitIn = (target: string, side: Node, other: Node, otherFree: string[]): ExprAnalysis | null => {
			if (!isSym(side, target) || otherFree.includes(target)) {
				return null;
			}
			switch (target) {
				case 'y': {
					if (usesComplexArithmetic(other)) {
						return result(text, ast, 'complexCurve', ['x'], without(otherFree, 'x'), { body: other });
					}
					return result(text, ast, 'explicit', ['x'], without(otherFree, 'x'), { body: other });
				}
				case 'x':
					return result(text, ast, 'explicitX', ['y'], without(otherFree, 'y'), { body: other });
				case 'z':
					return result(text, ast, 'surface', ['x', 'y'], without(otherFree, 'x', 'y'), { body: other });
				case 'r': {
					const angle = ANGLE_VARS.find(name => otherFree.includes(name)) ?? 'theta';
					return result(text, ast, 'polar', [angle], without(otherFree, angle), { body: other });
				}
				case 'w':
					if (otherFree.includes('z')) {
						return result(text, ast, 'complexDomain', ['z'], without(otherFree, 'z'), { body: other });
					}
					return null;
				default:
					return null;
			}
		};

		for (const target of ['y', 'z', 'r', 'x', 'w']) {
			const found = explicitIn(target, lhs, rhs, rFree) ?? explicitIn(target, rhs, lhs, lFree);
			if (found) {
				return found;
			}
		}

		const known = new Set(options.knownNames ?? []);
		const named = namedExplicit(text, ast, lhs, rhs, rFree, known) ?? namedExplicit(text, ast, rhs, lhs, lFree, known);
		if (named && !(symbols(ast).includes('x') && symbols(ast).includes('y'))) {
			return named;
		}

		const free = symbols(ast);
		if (free.includes('z')) {
			// x^2 + y^2 + z^2 = 4, x^3 + y^3 + z^3 = 1 …: a level surface F(x, y, z) = 0.
			const surfaceF: Node = { k: 'bin', op: '-', a: lhs, b: rhs };
			return result(text, ast, 'implicit3d', ['x', 'y', 'z'], without(free, 'x', 'y', 'z'), { implicitF: surfaceF });
		}
		const implicitF: Node = { k: 'bin', op: '-', a: lhs, b: rhs };
		return result(text, ast, 'implicit', ['x', 'y'], without(free, 'x', 'y'), { implicitF });
	}

	// Inequalities, including chains like 0 < y < x or -1 ≤ x ≤ 1.
	const conditions: InequalityCondition[] = ops.map((op, index) => ({
		lhs: ast.items[index],
		rhs: ast.items[index + 1],
		op: op as InequalityCondition['op'],
	}));
	const free = symbols(ast);
	if (free.includes('z')) {
		throw new MathParseError('3D inequalities are not supported — use x and y.');
	}
	return result(text, ast, 'inequality', ['x', 'y'], without(free, 'x', 'y'), { conditions });
}

function analyzePlain(text: string, ast: Node, options: AnalyzeOptions): ExprAnalysis {
	const free = symbols(ast);
	const complex = usesComplexArithmetic(ast);
	const has = (name: string) => free.includes(name);

	if (has('z') && !has('x') && !has('y')) {
		return result(text, ast, 'complexDomain', ['z'], without(free, 'z'), { body: ast });
	}
	if (has('x') && has('y')) {
		if (options.preferImplicit) {
			return result(text, ast, 'implicit', ['x', 'y'], without(free, 'x', 'y'), { implicitF: ast });
		}
		return result(text, ast, 'surface', ['x', 'y'], without(free, 'x', 'y'), { body: ast });
	}
	if (has('x')) {
		return result(text, ast, complex ? 'complexCurve' : 'explicit', ['x'], without(free, 'x'), { body: ast });
	}
	if (has('y') && !has('x')) {
		// A bare f(y) is most naturally a surface that only varies along y.
		return result(text, ast, 'surface', ['x', 'y'], without(free, 'y'), { body: ast });
	}
	if (has('theta')) {
		return result(text, ast, 'polar', ['theta'], without(free, 'theta'), { body: ast });
	}
	if (has('t')) {
		return result(text, ast, complex ? 'complexCurve' : 'explicit', ['t'], without(free, 't'), { body: ast });
	}
	if (free.length === 1) {
		const v = free[0];
		return result(text, ast, complex ? 'complexCurve' : 'explicit', [v], [], { body: ast });
	}
	// No variable at all — a constant (horizontal line) whose parameters stay sliders.
	return result(text, ast, complex ? 'complexCurve' : 'explicit', ['x'], free, { body: ast });
}

/** Short human description, e.g. “Function of x · parameters a, b”. */
export function describeAnalysis(analysis: ExprAnalysis): string {
	const label = KIND_LABELS[analysis.kind];
	const varText = analysis.vars.length > 0 ? ` of ${analysis.vars.map(prettySymbol).join(', ')}` : '';
	return `${label}${analysis.kind === 'points' || analysis.kind === 'implicit' || analysis.kind === 'inequality' ? '' : varText}`;
}

const PRETTY: Record<string, string> = { theta: 'θ', phi: 'φ', pi: 'π', alpha: 'α', beta: 'β', omega: 'ω', lambda: 'λ', mu: 'μ', sigma: 'σ', tau: 'τ' };

export function prettySymbol(name: string): string {
	const [head, sub] = name.split('_');
	const base = PRETTY[head] ?? head;
	if (!sub) {
		return base;
	}
	const chars = sub.split('');
	return chars.every(ch => SUBSCRIPT_CHARS[ch])
		? `${base}${chars.map(ch => SUBSCRIPT_CHARS[ch]).join('')}`
		: `${base}_${sub}`;
}

const SUBSCRIPT_CHARS: Record<string, string> = {
	0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
	a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ',
	r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
};
