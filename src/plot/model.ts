/* ── Plot model ──────────────────────────────────────────────────────────────
   Bridges a stored GraphSpec (including legacy fields) to analysed, compiled
   expression layers the renderers can draw.
   ───────────────────────────────────────────────────────────────────────── */

import { analyzeExpression, isExprError, type ExprAnalysis } from '../math/analyze';
import { parseDifferentialEquation } from '../math/diffeq';
import { hslToRgb, rgbString } from './svgUtil';
import { compileComplex, compileReal, evaluateConstant, type RealScope } from '../math/compile';
import type { Complex } from '../math/complex';
import { parseMath, substitute, type Node } from '../math/parser';
import { isComplexSurfaceView, type ComplexView, type ExpressionPlacement, type GraphSpec } from '../spec/graphSpec';
import { assignPanels, panelOfIndex } from './panelGrid';

export interface PlotLayer {
	index: number;
	source: string;
	analysis: ExprAnalysis;
	/** Explicit colour, or undefined for the palette default. */
	color?: string;
	/** Legend text overriding the typeset expression (e.g. "$t = 0.5$" for PDE snapshots). */
	label?: string;
	/** For complex surfaces: what the height shows (|f|, Re f or Im f). */
	complexView?: ComplexView;
	/** Colour cubes drawn from a vault data file (x, y, z, value). */
	fieldData?: string;
}

export interface PlotModel {
	dim: 2 | 3;
	layers: PlotLayer[];
	errors: Array<{ index: number; message: string }>;
	/** Parameter values (sliders) shared by all layers. */
	scope: RealScope;
	/** Every parameter name any layer uses, in order of appearance. */
	params: string[];
	/** Default axis names when the layers imply them (PDE: x, t, u). */
	axisNames?: { x: string; y: string; z?: string };
	/** Range for the second 3D axis when it is not the spec's y range (PDE time). */
	yRange?: [string, string];
}

/** Every expression the spec holds, in display order (index 0 = primary). */
export interface ExpressionSource {
	source: string;
	color?: string;
	hidden?: boolean;
	placement?: ExpressionPlacement;
	/** Complex f(z): domain colouring or a 3D surface, chosen per expression. */
	complexView?: ComplexView;
	/** Colour cube values come from this vault data file instead of the formula. */
	fieldData?: string;
}

export function specExpressionSources(spec: GraphSpec): ExpressionSource[] {
	const out: ExpressionSource[] = [];
	const primary = primarySource(spec);
	const fieldData = spec.fieldData?.trim() || undefined;
	if (primary || fieldData) {
		out.push({
			source: primary,
			color: autoColor(spec.style?.color),
			complexView: spec.type === 'complex' ? spec.style?.complexView : undefined,
			fieldData,
		});
	}
	for (const entry of spec.expressions ?? []) {
		const dataFile = entry?.fieldData?.trim() || undefined;
		if (entry?.function?.trim() || dataFile) {
			out.push({
				source: entry.function?.trim() ?? '',
				color: autoColor(entry.color),
				hidden: entry.hidden,
				placement: entry.placement,
				complexView: entry.complexView,
				fieldData: dataFile,
			});
		}
	}
	return out;
}

function autoColor(color: string | undefined): string | undefined {
	const c = color?.trim();
	return !c || c === 'auto' ? undefined : c;
}

function primarySource(spec: GraphSpec): string {
	const fn = (spec.function ?? spec.expression ?? spec.solution ?? '').trim();
	if (fn) {
		return fn;
	}
	if ((spec.type === 'parametric2d' || spec.type === 'parametric3d') && spec.xExpression?.trim() && spec.yExpression?.trim()) {
		const parts = [spec.xExpression, spec.yExpression];
		if (spec.type === 'parametric3d' && spec.zExpression?.trim()) {
			parts.push(spec.zExpression);
		}
		return `(${parts.map(part => part.trim()).join(', ')})`;
	}
	if (spec.type === 'data' && (spec.data?.length ?? 0) > 0) {
		return (spec.data ?? []).map(row => `(${row.x}, ${row.y})`).join(', ');
	}
	return '';
}

/** A colour cube with no formula: its values come from the data file. */
function dataFieldAnalysis(path: string): ExprAnalysis {
	const name = path.split('/').pop() ?? path;
	const sym: Node = { k: 'sym', name: 'v' };
	return {
		ok: true,
		input: name,
		kind: 'field3d',
		dim: 3,
		vars: ['x', 'y', 'z'],
		params: [],
		latex: `\\text{${name.replace(/[{}\\]/g, '')}}`,
		complex: false,
		ast: sym,
		fnName: '',
	};
}

export function analyzeForSpec(spec: GraphSpec, source: string): ReturnType<typeof analyzeExpression> {
	return analyzeExpression(source, {
		knownNames: Object.keys(spec.parameters ?? {}),
		preferImplicit: Boolean(spec.implicit) || spec.type === 'implicit2d',
	});
}

/** Analyse the spec's expressions — all of them, or only the given indices (one panel of a layout). */
export function buildPlotModel(spec: GraphSpec, only?: number[]): PlotModel {
	const sources = specExpressionSources(spec);
	const layers: PlotLayer[] = [];
	const errors: PlotModel['errors'] = [];
	let dim: 2 | 3 | null = null;
	// 2D and 3D may only be mixed across panels, never on one set of axes.
	const panelOf = panelOfIndex(assignPanels(sources.map(entry => entry.placement)));
	const panelDims = new Map<number, 2 | 3>();
	const panelLayers = new Set<number>();
	const panelFields = new Set<number>();
	let axisNames: PlotModel['axisNames'];
	let yRange: PlotModel['yRange'];

	sources.forEach((entry, index) => {
		if (entry.hidden || (only && !only.includes(index))) {
			return;
		}
		const analysis = entry.fieldData && !entry.source.trim()
			? dataFieldAnalysis(entry.fieldData)
			: analyzeForSpec(spec, entry.source);
		if (isExprError(analysis)) {
			errors.push({ index, message: analysis.error });
			return;
		}
		// PDE solution u(x, t): a surface over (x, t), or snapshots u(x, t₀), u(x, t₁) … in 2D.
		const timeSolution = spec.type === 'pde' ? resolvePdeSolution(analysis) : null;
		if (timeSolution) {
			const pde = pdeLayers(spec, analysis, timeSolution, index, entry.color);
			const panel = panelOf.get(index) ?? 0;
			const panelDim = panelDims.get(panel);
			if (panelDim !== undefined && pde.dim !== panelDim) {
				errors.push({ index, message: `Can't mix 2D and 3D on the same axes — this one is ${pde.dim}D. Place it below or beside instead.` });
				return;
			}
			panelDims.set(panel, pde.dim);
			panelLayers.add(panel);
			dim = dim ?? pde.dim;
			layers.push(...pde.layers);
			axisNames = axisNames ?? pde.axisNames;
			yRange = yRange ?? pde.yRange;
			return;
		}
		let resolved = analysis;
		// Complex f(z) in a 3D view: a surface over the complex plane instead of domain colouring.
		if (analysis.kind === 'complexDomain' && isComplexSurfaceView(entry.complexView)) {
			resolved = { ...analysis, kind: 'complexSurface', dim: 3 };
		}
		// Legacy PDE "2D slice" view: fix y at the middle of its range.
		if (spec.type === 'pde' && spec.view === '2d' && analysis.kind === 'surface' && analysis.body) {
			const yRange = spec.ranges?.y ?? ['', ''];
			const lo = parseNumber(yRange[0]) ?? -5;
			const hi = parseNumber(yRange[1]) ?? 5;
			resolved = {
				...analysis,
				kind: 'explicit',
				dim: 2,
				vars: ['x'],
				body: substitute(analysis.body, { y: { k: 'num', v: (lo + hi) / 2 } }),
			};
		}
		const layerDim = resolved.dim;
		const panel = panelOf.get(index) ?? 0;
		const panelDim = panelDims.get(panel);
		if (panelDim !== undefined && layerDim !== panelDim) {
			errors.push({ index, message: `Can't mix 2D and 3D on the same axes — this one is ${layerDim}D. Place it below or beside instead.` });
			return;
		}
		// A colour cube fills its whole box, so it gets a panel to itself.
		const isField = resolved.kind === 'field3d';
		if ((isField && panelLayers.has(panel)) || panelFields.has(panel)) {
			errors.push({ index, message: 'A colour cube needs its own graph. Place it below or beside the others.' });
			return;
		}
		panelDims.set(panel, layerDim);
		panelLayers.add(panel);
		if (isField) {
			panelFields.add(panel);
		}
		if (dim === null) {
			dim = layerDim;
		}
		layers.push({
			index,
			source: entry.source,
			analysis: resolved,
			color: entry.color,
			...(resolved.kind === 'complexSurface' ? { complexView: entry.complexView } : {}),
			...(isField && entry.fieldData ? { fieldData: entry.fieldData } : {}),
		});
	});

	// ODE: axes named after the equation's variables, optional direction field underneath.
	if (spec.type === 'ode' && spec.equation?.trim() && (!only || only.includes(0)) && (dim ?? 2) === 2) {
		const eq = parseDifferentialEquation(spec.equation, 'ode');
		if (eq.ok) {
			const first = layers[0]?.analysis;
			const independent = eq.independents[0] ?? first?.vars[0] ?? 'x';
			axisNames = { x: braceSubscript(independent), y: braceSubscript(eq.dependent) };
			if (spec.style?.slopeField && eq.slope) {
				const slope = substitute(eq.slope, { [independent]: { k: 'sym', name: 'x' }, [eq.dependent]: { k: 'sym', name: 'y' } });
				layers.unshift({
					index: 0,
					source: spec.equation,
					label: '',
					analysis: {
						ok: true,
						input: spec.equation,
						kind: 'slopefield',
						dim: 2,
						vars: ['x', 'y'],
						params: eq.params,
						latex: eq.latex,
						complex: false,
						ast: slope,
						body: slope,
					},
				});
				dim = 2;
			}
		}
	}

	const params: string[] = [];
	for (const layer of layers) {
		for (const name of layer.analysis.params) {
			if (!params.includes(name)) {
				params.push(name);
			}
		}
	}
	const scope: RealScope = {};
	for (const name of params) {
		scope[name] = parameterValue(spec, name);
	}

	return { dim: dim ?? 2, layers, errors, scope, params, axisNames, yRange };
}

/* ── PDE solutions ─────────────────────────────────────────────────────── */

/** Default time window for PDE solutions when the t range is left blank. */
export const DEFAULT_PDE_TIME: [string, string] = ['0', '4'];

export interface PdeTimeSolution {
	/** The space variable (x). */
	spatial: string;
	body: Node;
	/** Name of the unknown, for the value axis (u). */
	dependent: string;
}

/**
 * A PDE solution that varies in one space variable and time — u(x, t) = …,
 * or a bare expression in x with t in it. Solutions in x and y (t as a
 * slider) return null and are drawn like any surface.
 */
export function resolvePdeSolution(analysis: ExprAnalysis): PdeTimeSolution | null {
	if (!analysis.body) {
		return null;
	}
	const dependent = analysis.fnName ?? analysis.dependent ?? 'u';
	if (analysis.kind === 'surface' && analysis.vars.length === 2 && analysis.vars.includes('t')) {
		return { spatial: analysis.vars.find(v => v !== 't') ?? 'x', body: analysis.body, dependent };
	}
	if ((analysis.kind === 'explicit') && analysis.vars[0] !== 't' && analysis.params.includes('t')) {
		return { spatial: analysis.vars[0], body: analysis.body, dependent };
	}
	return null;
}

export function pdeTimeRange(spec: GraphSpec): [string, string] {
	const t = spec.ranges?.t;
	return t && parseNumber(t[0]) !== null && parseNumber(t[1]) !== null ? t : DEFAULT_PDE_TIME;
}

/** Snapshot times for the 2D view: the typed list, or five evenly spaced over the t range. */
export function pdeSnapshotTimes(spec: GraphSpec): number[] {
	const typed = (spec.pdeTimes ?? '').split(/[,;]/).map(part => parseNumber(part.trim())).filter((v): v is number => v !== null);
	if (typed.length > 0) {
		return typed.slice(0, 12);
	}
	const [a, b] = pdeTimeRange(spec).map(v => parseNumber(v) ?? 0);
	return Array.from({ length: 5 }, (_, k) => a + ((b - a) * k) / 4);
}

function braceSubscript(name: string): string {
	return name.replace(/_(\w{2,})$/, '_{$1}');
}

function pdeLayers(
	spec: GraphSpec,
	analysis: ExprAnalysis,
	solution: PdeTimeSolution,
	index: number,
	color: string | undefined,
): { dim: 2 | 3; layers: PlotLayer[]; axisNames: NonNullable<PlotModel['axisNames']>; yRange?: [string, string] } {
	const params = analysis.params.filter(name => name !== 't');
	const u = braceSubscript(solution.dependent);
	if ((spec.view ?? '3d') === '3d') {
		return {
			dim: 3,
			layers: [{
				index,
				source: analysis.input,
				color,
				analysis: { ...analysis, kind: 'surface', dim: 3, vars: [solution.spatial, 't'], params, body: solution.body },
			}],
			axisNames: { x: solution.spatial, y: 't', z: u },
			yRange: pdeTimeRange(spec),
		};
	}
	const times = pdeSnapshotTimes(spec);
	const layers: PlotLayer[] = times.map((time, k) => {
		// Early → late runs blue → magenta → red, saturated so every curve stays readable.
		const hue = times.length === 1 ? 0.62 : 0.62 + (0.38 * k) / (times.length - 1);
		const rgb = hslToRgb(hue % 1, 0.78, 0.44);
		return {
			index,
			source: analysis.input,
			color: times.length === 1 && color ? color : rgbString(rgb),
			label: `$t = ${Number.parseFloat(time.toPrecision(4))}$`,
			analysis: {
				...analysis,
				kind: 'explicit',
				dim: 2,
				vars: [solution.spatial],
				params,
				body: substitute(solution.body, { t: { k: 'num', v: time } }),
			},
		};
	});
	return { dim: 2, layers, axisNames: { x: solution.spatial, y: u } };
}

export function parameterValue(spec: GraphSpec, name: string): number {
	const raw = spec.parameters?.[name];
	if (raw === undefined || raw === '') {
		return 1;
	}
	return parseNumber(raw) ?? 1;
}

/** Parse constants like `2pi`, `-π/2`, `\frac{1}{3}`, `1e-3`. */
export function parseNumber(raw: string | undefined): number | null {
	const text = raw?.trim();
	if (!text) {
		return null;
	}
	if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) {
		return Number.parseFloat(text);
	}
	try {
		return evaluateConstant(parseMath(text));
	} catch {
		return null;
	}
}

/* ── Evaluation helpers ────────────────────────────────────────────────── */

export type Fn1 = (v: number) => number;
export type Fn2 = (a: number, b: number) => number;

/**
 * Compile a body as a real function of the given variables. Complex-valued
 * bodies are evaluated in complex mode and return their real part only when
 * the imaginary part vanishes (so `sqrt(x)` is undefined for x < 0 either way).
 */
export function realFunction(body: Node, vars: string[], scope: RealScope): (...values: number[]) => number {
	const complexMode = containsImaginaryUnit(body);
	if (complexMode) {
		const fn = compileComplex(body);
		const cscope: Record<string, Complex> = {};
		for (const [key, value] of Object.entries(scope)) {
			cscope[key] = { re: value, im: 0 };
		}
		return (...values: number[]) => {
			vars.forEach((name, i) => {
				cscope[name] = { re: values[i], im: 0 };
			});
			const out = fn(cscope);
			return Math.abs(out.im) <= 1e-9 * Math.max(1, Math.abs(out.re)) ? out.re : Number.NaN;
		};
	}
	const fn = compileReal(body);
	const local: RealScope = { ...scope };
	if (vars.length === 1) {
		const v = vars[0];
		return (a: number) => {
			local[v] = a;
			return fn(local);
		};
	}
	return (...values: number[]) => {
		vars.forEach((name, i) => {
			local[name] = values[i];
		});
		return fn(local);
	};
}

export function complexFunction(body: Node, vars: string[], scope: RealScope): (...values: Complex[]) => Complex {
	const fn = compileComplex(body);
	const cscope: Record<string, Complex> = {};
	for (const [key, value] of Object.entries(scope)) {
		cscope[key] = { re: value, im: 0 };
	}
	return (...values: Complex[]) => {
		vars.forEach((name, i) => {
			cscope[name] = values[i];
		});
		return fn(cscope);
	};
}

function containsImaginaryUnit(node: Node): boolean {
	return JSON.stringify(node).includes('"name":"i"');
}

/**
 * Evaluate the primary expression at a point — used to auto-compute a marker's
 * y (2D functions) or z (surfaces). Returns null when not applicable.
 */
export function evaluatePrimaryAt(spec: GraphSpec, coords: { x: number; y?: number }): number | null {
	const model = buildPlotModel(spec);
	const layer = model.layers.find(l => l.index === 0);
	if (!layer?.analysis.body) {
		return null;
	}
	const { analysis } = layer;
	let value: number;
	if (analysis.kind === 'explicit') {
		value = realFunction(analysis.body, analysis.vars, model.scope)(coords.x);
	} else if (analysis.kind === 'surface' && coords.y !== undefined) {
		value = realFunction(analysis.body, analysis.vars, model.scope)(coords.x, coords.y);
	} else {
		return null;
	}
	return Number.isFinite(value) ? value : null;
}
