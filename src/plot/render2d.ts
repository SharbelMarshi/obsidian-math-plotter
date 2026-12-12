/* ── 2D renderer ─────────────────────────────────────────────────────────────
   Draws every 2D layer kind onto one set of axes:
   explicit / x = f(y) curves (with asymptote detection), implicit curves
   (marching squares), shaded inequality regions, polar and parametric curves,
   points, slope fields with RK4 solutions, complex-valued curves and complex
   domain colouring.
   ───────────────────────────────────────────────────────────────────────── */

import type { ExprAnalysis, InequalityCondition } from '../math/analyze';
import { cAbs, cArg, type Complex } from '../math/complex';
import { estimateLabelWidth, labelToSvgMarkup, toSvgMarkup } from '../math/latex';
import { evaluateConstant } from '../math/compile';
import { containsSymbol, type Node } from '../math/parser';
import { gridEnabledForGraph } from '../spec/graphGridStyle';
import { resolveGraphPointCoordinates } from '../spec/graphPointResolution';
import type { GraphSpec } from '../spec/graphSpec';
import { ensureGraphSize } from '../spec/graphSize';
import type { GraphThemeColors } from '../ui/graphThemeColors';
import { resolveAxisLineWidth, resolveLabelFontSize } from '../spec/renderStyleConfig';
import {
	complexFunction,
	parseNumber,
	realFunction,
	type PlotLayer,
	type PlotModel,
} from './model';
import { svgFontStyle } from './svgFonts';
import {
	MATH_FONT,
	MATH_ITALIC_FONT,
	esc,
	f2,
	formatTick,
	hslToRgb,
	niceStep,
	paletteColor,
	plotTheme,
	rgbaToDataUrl,
	ticksFor,
	type PlotTheme,
} from './svgUtil';

export interface RenderOptions {
	/** Draw the equation legend inside the SVG (exports); the live view shows a typeset HTML legend instead. */
	legend?: boolean;
	/** Internal (panel layouts): prefix for element ids so several plots can share one SVG. */
	idPrefix?: string;
	/** Internal (panel layouts): scale the plot area relative to the figure size. */
	panelScale?: { w: number; h: number };
	/** Internal (panel layouts): the composed figure draws the title once. */
	hideTitle?: boolean;
	/** Internal (panel layouts): user points are drawn on the first panel only. */
	hidePoints?: boolean;
	/** Internal (panel layouts): fonts are embedded once in the outer SVG. */
	skipFonts?: boolean;
}

interface Frame {
	width: number;
	height: number;
	left: number;
	top: number;
	pw: number;
	ph: number;
	xmin: number;
	xmax: number;
	ymin: number;
	ymax: number;
	sx: (x: number) => number;
	sy: (y: number) => number;
	wx: (px: number) => number;
	wy: (py: number) => number;
}

const PRESET_WIDTH: Record<string, number> = { small: 440, medium: 560, large: 680, fullWidth: 820 };

/** Width : height of a function plot, like a TikZ figure drawn with independent x and y scales. */
const FUNCTION_ASPECT = 2.1;
/** Width : height when nothing else decides the shape. */
const DEFAULT_ASPECT = 1.6;

/**
 * Plot area in px. `aspectHint` is the data aspect for geometric graphs (circles stay round);
 * null means the shape is free and `freeAspect` is used.
 */
function plotSize(
	spec: GraphSpec,
	aspectHint: number | null,
	scale: { w: number; h: number } = { w: 1, h: 1 },
	freeAspect = DEFAULT_ASPECT,
): { pw: number; ph: number } {
	const size = ensureGraphSize(spec);
	let pw: number;
	let ph: number;
	if (size.preset === 'custom') {
		const w = parseCm(size.width) ?? 15;
		const h = parseCm(size.height) ?? 9;
		pw = clamp(w * 40, 240, 1400);
		ph = clamp(h * 40, 160, 1200);
	} else {
		pw = PRESET_WIDTH[size.preset] ?? 680;
		// Panels in a layout keep a fixed shape so stacked strips line up.
		const panel = scale.w !== 1 || scale.h !== 1;
		const aspect = panel || size.aspectMode === 'fixed' ? DEFAULT_ASPECT : aspectHint === null ? freeAspect : clamp(aspectHint, 0.85, 2.2);
		ph = pw / aspect;
	}
	return { pw: Math.round(pw * scale.w), ph: Math.round(Math.max(90, ph * scale.h)) };
}

function parseCm(value: string | undefined): number | null {
	const m = /^([\d.]+)\s*(cm|mm|in|pt)?$/i.exec(value?.trim() ?? '');
	if (!m) {
		return null;
	}
	const n = Number.parseFloat(m[1]);
	const unit = (m[2] ?? 'cm').toLowerCase();
	return unit === 'mm' ? n / 10 : unit === 'in' ? n * 2.54 : unit === 'pt' ? n / 28.45 : n;
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

function userRange(range: [string, string] | undefined): [number, number] | null {
	const a = parseNumber(range?.[0]);
	const b = parseNumber(range?.[1]);
	if (a === null || b === null || a === b) {
		return null;
	}
	return a < b ? [a, b] : [b, a];
}

function partialRange(range: [string, string] | undefined): { lo: number | null; hi: number | null } {
	return { lo: parseNumber(range?.[0]), hi: parseNumber(range?.[1]) };
}

/** Width of a curve stroke from the style field ("2", "1.5pt", "thick"). */
function strokeWidth(spec: GraphSpec): number {
	const raw = spec.style?.width?.trim() ?? '';
	const m = /^([\d.]+)/.exec(raw);
	if (m) {
		return clamp(Number.parseFloat(m[1]) * 1.4, 0.6, 8);
	}
	// TikZ line-width names (thin 0.4pt … ultra thick 1.6pt), scaled for screen.
	const named: Record<string, number> = { 'ultra thin': 0.6, 'very thin': 0.8, thin: 1, semithick: 1.3, thick: 1.6, 'very thick': 2.1, 'ultra thick': 2.8 };
	if (named[raw] !== undefined) {
		return named[raw];
	}
	return 1.9;
}

/* ── Range computation ─────────────────────────────────────────────────── */

function quantile(sorted: number[], q: number): number {
	if (sorted.length === 0) {
		return Number.NaN;
	}
	const pos = (sorted.length - 1) * q;
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

interface ShapeBounds {
	xs: number[];
	ys: number[];
}

/** Rough samples of every layer, used only to choose an automatic window. */
function previewSamples(layer: PlotLayer, model: PlotModel, xr: [number, number], spec: GraphSpec, out: ShapeBounds, explicitYs: number[]): void {
	const a = layer.analysis;
	try {
		switch (a.kind) {
			case 'explicit': {
				const f = realFunction(a.body as Node, a.vars, model.scope);
				for (let i = 0; i <= 400; i++) {
					const y = f(xr[0] + ((xr[1] - xr[0]) * i) / 400);
					if (Number.isFinite(y)) {
						explicitYs.push(y);
					}
				}
				break;
			}
			case 'complexCurve': {
				const f = complexFunction(a.body as Node, a.vars, model.scope);
				for (let i = 0; i <= 300; i++) {
					const z = f({ re: xr[0] + ((xr[1] - xr[0]) * i) / 300, im: 0 });
					if (Number.isFinite(z.re)) {
						explicitYs.push(z.re);
					}
					if (Number.isFinite(z.im)) {
						explicitYs.push(z.im);
					}
				}
				break;
			}
			case 'polar':
			case 'parametric2d': {
				for (const p of sampleShape(a, model, spec, 600)) {
					if (Number.isFinite(p[0]) && Number.isFinite(p[1])) {
						out.xs.push(p[0]);
						out.ys.push(p[1]);
					}
				}
				break;
			}
			case 'points': {
				for (const p of evaluatePointList(a, model)) {
					out.xs.push(p[0]);
					out.ys.push(p[1]);
				}
				break;
			}
			case 'inequality': {
				// Boundaries of the form y ⋚ g(x) behave like explicit curves for framing.
				for (const cond of a.conditions ?? []) {
					const side = cond.lhs.k === 'sym' && cond.lhs.name === 'y' && !containsSymbol(cond.rhs, 'y')
						? cond.rhs
						: cond.rhs.k === 'sym' && cond.rhs.name === 'y' && !containsSymbol(cond.lhs, 'y') ? cond.lhs : null;
					if (!side) {
						continue;
					}
					const g = realFunction(side, ['x'], model.scope);
					for (let i = 0; i <= 200; i++) {
						const y = g(xr[0] + ((xr[1] - xr[0]) * i) / 200);
						if (Number.isFinite(y)) {
							explicitYs.push(y);
						}
					}
				}
				break;
			}
			default:
				break;
		}
	} catch {
		// Range estimation is best-effort.
	}
}

function robustRange(values: number[]): [number, number] | null {
	if (values.length === 0) {
		return null;
	}
	const sorted = [...values].sort((p, q) => p - q);
	let lo = quantile(sorted, 0.03);
	let hi = quantile(sorted, 0.97);
	const fullLo = sorted[0];
	const fullHi = sorted[sorted.length - 1];
	// If the extremes are only moderately beyond the robust band, show them too.
	const band = hi - lo || Math.abs(hi) || 1;
	if (fullLo >= lo - band * 0.6) {
		lo = fullLo;
	}
	if (fullHi <= hi + band * 0.6) {
		hi = fullHi;
	}
	if (hi - lo < 1e-9) {
		const pad = Math.max(1, Math.abs(lo) * 0.5);
		return [lo - pad, hi + pad];
	}
	const pad = (hi - lo) * 0.1;
	return [lo - pad, hi + pad];
}

function boundsOf(values: number[]): [number, number] | null {
	if (values.length === 0) {
		return null;
	}
	let lo = Infinity;
	let hi = -Infinity;
	for (const v of values) {
		lo = Math.min(lo, v);
		hi = Math.max(hi, v);
	}
	return [lo, hi];
}

/**
 * Numbers that piecewise conditions and {a < x < b} restrictions compare the
 * input variable against (e.g. 4.5 and 9) suggest where the interesting part is.
 */
function domainHint(model: PlotModel): [number, number] | null {
	const hints: Array<[number, number]> = [];
	let unhinted = false;
	for (const layer of model.layers) {
		const a = layer.analysis;
		const hint = (a.kind === 'explicit' || a.kind === 'complexCurve') && a.body
			? layerDomainHint(a.body, a.vars[0], model)
			: null;
		if (hint) {
			hints.push(hint);
		} else {
			unhinted = true;
		}
	}
	if (hints.length === 0) {
		return null;
	}
	if (unhinted) {
		// Other expressions have no preferred window — keep the default one visible too.
		hints.push([-5, 5]);
	}
	return [Math.min(...hints.map(h => h[0])), Math.max(...hints.map(h => h[1]))];
}

function layerDomainHint(body: Node, variable: string, model: PlotModel): [number, number] | null {
	const bounds: number[] = [];
	const restricted = body.k === 'piece' && body.cases.length === 1;
	const visit = (node: Node) => {
		if (node.k !== 'piece') {
			return;
		}
		for (const c of node.cases) {
			if (c.cond?.k === 'rel' && containsSymbol(c.cond, variable)) {
				for (const item of c.cond.items) {
					if (!containsSymbol(item, variable)) {
						const value = evaluateConstant(item, model.scope);
						if (value !== null && Number.isFinite(value)) {
							bounds.push(value);
						}
					}
				}
			}
			visit(c.value);
		}
	};
	visit(body);
	if (bounds.length === 0) {
		return null;
	}
	const lo = Math.min(...bounds);
	const hi = Math.max(...bounds);
	if (restricted && hi > lo) {
		const pad = (hi - lo) * 0.08;
		return [lo - pad, hi + pad];
	}
	// Breakpoints: show every piece, with room on both sides.
	const span = Math.max(hi - lo, Math.abs(hi) * 0.5, 1);
	let from = lo - span * 0.5;
	const to = hi + span * 0.5;
	if (from > 0 && from < span) {
		from = 0;
	}
	return [from, to];
}

const FUNCTION_KINDS = new Set<string>(['explicit', 'complexCurve', 'slopefield']);

function computeFrame(spec: GraphSpec, model: PlotModel, hasTitle: boolean, panelScale?: { w: number; h: number }): Frame {
	const xUser = userRange(spec.ranges?.x);
	const yUser = userRange(spec.ranges?.y);
	const kinds = new Set(model.layers.map(l => l.analysis.kind));
	const shapeOnly = model.layers.length > 0 && [...kinds].every(k => k === 'polar' || k === 'parametric2d' || k === 'points');
	const isComplexDomain = kinds.has('complexDomain');

	// Functions of x read like TikZ plots: wide, with x and y scaled independently, so the
	// ranges don't squeeze the width. Only geometric graphs (curves, regions, points) take
	// their shape from the ranges.
	const functionPlot = model.layers.length > 0 && [...kinds].every(k => FUNCTION_KINDS.has(k));
	const aspectHint = xUser && yUser && !functionPlot ? (xUser[1] - xUser[0]) / (yUser[1] - yUser[0]) : null;
	const { pw, ph } = plotSize(spec, aspectHint, panelScale, functionPlot ? FUNCTION_ASPECT : DEFAULT_ASPECT);
	const plotAspect = pw / ph;

	let xr: [number, number] = xUser ?? domainHint(model) ?? [-5, 5];
	const shapes: ShapeBounds = { xs: [], ys: [] };
	const explicitYs: number[] = [];
	for (const layer of model.layers) {
		previewSamples(layer, model, xr, spec, shapes, explicitYs);
	}

	let yr: [number, number];
	if (!xUser && shapeOnly) {
		const bx = boundsOf(shapes.xs);
		const by = boundsOf(shapes.ys);
		if (bx && by) {
			const cx = (bx[0] + bx[1]) / 2;
			const cy = (by[0] + by[1]) / 2;
			let sx = Math.max(bx[1] - bx[0], 1e-6) * 1.15;
			let sy = Math.max(by[1] - by[0], 1e-6) * 1.15;
			if (!yUser) {
				// Equal scaling keeps circles round.
				if (sx / sy > plotAspect) {
					sy = sx / plotAspect;
				} else {
					sx = sy * plotAspect;
				}
			}
			xr = [cx - sx / 2, cx + sx / 2];
			yr = yUser ?? [cy - sy / 2, cy + sy / 2];
		} else {
			yr = yUser ?? [-5 / plotAspect, 5 / plotAspect];
		}
	} else if (yUser) {
		yr = yUser;
	} else {
		const xSpan = xr[1] - xr[0];
		const equalSpan = xSpan / plotAspect;
		const fitted = robustRange([...explicitYs, ...shapes.ys]);
		if (!fitted || isComplexDomain) {
			yr = [-equalSpan / 2, equalSpan / 2];
		} else {
			const span = fitted[1] - fitted[0];
			const center = (fitted[0] + fitted[1]) / 2;
			if (span <= equalSpan * 1.5 && span >= equalSpan * 0.25) {
				// Comparable scale: use equal axes, shifted only as much as needed.
				let lo = Math.min(-equalSpan / 2, fitted[0]);
				lo = Math.max(lo, fitted[1] - equalSpan);
				yr = fitted[0] >= -equalSpan / 2 && fitted[1] <= equalSpan / 2
					? [-equalSpan / 2, equalSpan / 2]
					: [lo, lo + equalSpan];
				if (yr[0] > fitted[0] || yr[1] < fitted[1]) {
					yr = [center - equalSpan / 2, center + equalSpan / 2];
				}
			} else if (kinds.has('inequality') && span > equalSpan * 1.5) {
				// Regions extend forever anyway — keep the view near the origin and
				// anchor it on the boundary extremum closest to it (e.g. a vertex).
				const w = equalSpan * 1.5;
				const anchorHigh = Math.abs(fitted[1]) <= Math.abs(fitted[0]);
				yr = anchorHigh ? [fitted[1] - w, fitted[1]] : [fitted[0], fitted[0] + w];
				if (yr[0] > 0 || yr[1] < 0) {
					yr = [-w / 2, w / 2];
				}
			} else {
				yr = fitted;
			}
		}
	}

	// Allow one-sided ranges ("0 … blank").
	const xp = partialRange(spec.ranges?.x);
	const yp = partialRange(spec.ranges?.y);
	if (!xUser) {
		if (xp.lo !== null && xp.lo < xr[1]) {
			xr = [xp.lo, xr[1]];
		}
		if (xp.hi !== null && xp.hi > xr[0]) {
			xr = [xr[0], xp.hi];
		}
	}
	if (!yUser) {
		if (yp.lo !== null && yp.lo < yr[1]) {
			yr = [yp.lo, yr[1]];
		}
		if (yp.hi !== null && yp.hi > yr[0]) {
			yr = [yr[0], yp.hi];
		}
	}

	return placeFrame(xr, yr, pw, ph, { left: 44, right: 18, top: hasTitle ? 40 : 14, bottom: 30 });
}

interface Margins {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

function placeFrame(xr: [number, number], yr: [number, number], pw: number, ph: number, m: Margins): Frame {
	const { left, right, top, bottom } = m;
	const [xmin, xmax] = xr;
	const [ymin, ymax] = yr;
	const sx = (x: number) => left + ((x - xmin) / (xmax - xmin)) * pw;
	const sy = (y: number) => top + ph - ((y - ymin) / (ymax - ymin)) * ph;
	return {
		width: left + pw + right,
		height: top + ph + bottom,
		left,
		top,
		pw,
		ph,
		xmin,
		xmax,
		ymin,
		ymax,
		sx,
		sy,
		wx: px => xmin + ((px - left) / pw) * (xmax - xmin),
		wy: py => ymax - ((py - top) / ph) * (ymax - ymin),
	};
}

/* ── Ticks (TikZ style) ────────────────────────────────────────────────── */

interface TickSet {
	values: number[];
	step: number;
	/** SVG text markup for a tick value. */
	label: (value: number) => string;
	/** Plain-text width estimate in em, for margins. */
	widthEm: (value: number) => number;
}

/** A range typed with π (e.g. "0 … 4pi", "-π … π") gets ticks at multiples of π. */
function rangeUsesPi(range: [string, string] | undefined): boolean {
	return Boolean(range && range.some(part => /pi|π/i.test(part ?? '')));
}

const PI_FRACTIONS = [1 / 12, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4, 5, 10, 20, 50, 100];

function piStep(span: number, target: number): number {
	const ideal = span / Math.PI / Math.max(1, target);
	let best = PI_FRACTIONS[0];
	for (const f of PI_FRACTIONS) {
		if (Math.abs(Math.log(f / ideal)) < Math.abs(Math.log(best / ideal))) {
			best = f;
		}
	}
	return best * Math.PI;
}

function piFraction(value: number): { p: number; q: number } | null {
	const r = value / Math.PI;
	for (const q of [1, 2, 3, 4, 6, 12]) {
		const p = Math.round(r * q);
		if (Math.abs(r * q - p) < 1e-6) {
			const g = gcd(Math.abs(p), q);
			return { p: p / g, q: q / g };
		}
	}
	return null;
}

function gcd(a: number, b: number): number {
	return b === 0 ? a || 1 : gcd(b, a % b);
}

const PI_MARKUP = `<tspan font-style="italic" font-family="${MATH_ITALIC_FONT}">π</tspan>`;

function piLabel(value: number): string {
	const frac = piFraction(value);
	if (!frac || frac.p === 0) {
		return frac ? '0' : esc(formatTick(value, 0.01));
	}
	const sign = frac.p < 0 ? '−' : '';
	const coef = Math.abs(frac.p) === 1 ? '' : String(Math.abs(frac.p));
	return `${sign}${coef}${PI_MARKUP}${frac.q > 1 ? `/${frac.q}` : ''}`;
}

function makeTicks(min: number, max: number, target: number, usePi: boolean): TickSet {
	if (usePi && max - min > Math.PI / 13) {
		const step = piStep(max - min, target);
		return {
			values: ticksFor(min, max, step),
			step,
			label: piLabel,
			widthEm: v => {
				const f = piFraction(v);
				return f ? 0.6 + String(Math.abs(f.p)).length * 0.5 + (f.q > 1 ? 1 : 0) + (f.p < 0 ? 0.7 : 0) : 2;
			},
		};
	}
	const step = niceStep(max - min, target);
	return {
		values: ticksFor(min, max, step),
		step,
		label: v => esc(formatTick(v, step)),
		widthEm: v => formatTick(v, step).length * 0.52,
	};
}

/** Comma-separated guide values ("π, 2π, -1"). */
function parseValueList(raw: string | undefined): number[] {
	return (raw ?? '')
		.split(/[,;]/)
		.map(part => parseNumber(part.trim()))
		.filter((v): v is number => v !== null && Number.isFinite(v));
}

/* ── Grid, guides and axes ─────────────────────────────────────────────── */

function renderGrid(fr: Frame, t: PlotTheme, xs: number[], ys: number[]): string {
	const d: string[] = [];
	for (const x of xs) {
		d.push(`M${f2(fr.sx(x))},${fr.top}V${fr.top + fr.ph}`);
	}
	for (const y of ys) {
		d.push(`M${fr.left},${f2(fr.sy(y))}H${fr.left + fr.pw}`);
	}
	return d.length ? `<path d="${d.join('')}" stroke="${t.gridMajor}" stroke-width="0.8" fill="none"/>` : '';
}

function renderGuides(fr: Frame, t: PlotTheme, xs: number[], ys: number[]): string {
	const d: string[] = [];
	for (const x of xs) {
		if (x >= fr.xmin && x <= fr.xmax) {
			d.push(`M${f2(fr.sx(x))},${fr.top}V${fr.top + fr.ph}`);
		}
	}
	for (const y of ys) {
		if (y >= fr.ymin && y <= fr.ymax) {
			d.push(`M${fr.left},${f2(fr.sy(y))}H${fr.left + fr.pw}`);
		}
	}
	return d.length ? `<path d="${d.join('')}" stroke="${t.guide}" stroke-width="0.9" stroke-dasharray="4 3" fill="none"/>` : '';
}

/** TikZ `stealth` arrow tip at (x, y) pointing along (dx, dy) ∈ {±1, 0}. */
function stealthTip(x: number, y: number, dx: number, dy: number, size: number, color: string): string {
	const len = size;
	const half = size * 0.42;
	const notch = size * 0.62;
	const px = -dy;
	const py = dx;
	const pt = (along: number, side: number) => `${f2(x + dx * along + px * side)},${f2(y + dy * along + py * side)}`;
	return `<path d="M${pt(0, 0)}L${pt(-len, half)}L${pt(-notch, 0)}L${pt(-len, -half)}Z" fill="${color}" stroke="${color}" stroke-width="0.6" stroke-linejoin="miter"/>`;
}

interface AxisLayout {
	inX: boolean;
	inY: boolean;
	axisY: number;
	axisX: number;
}

function axisLayout(fr: Frame): AxisLayout {
	const inX = fr.ymin <= 0 && fr.ymax >= 0;
	const inY = fr.xmin <= 0 && fr.xmax >= 0;
	return {
		inX,
		inY,
		axisY: inX ? fr.sy(0) : fr.top + fr.ph,
		axisX: inY ? fr.sx(0) : fr.left,
	};
}

const ARROW_OVERSHOOT = 16;

function textAttrs(size: number, t: PlotTheme, anchor: string, baseline = 'alphabetic'): string {
	return `font-size="${f2(size)}" font-family="${MATH_FONT}" fill="${t.text}" text-anchor="${anchor}" dominant-baseline="${baseline}"`;
}

function renderAxes(
	spec: GraphSpec,
	fr: Frame,
	t: PlotTheme,
	xt: TickSet,
	yt: TickSet,
	names: { x: string; y: string },
	guides: { x: number[]; y: number[] },
	ids: string,
): string {
	void ids;
	const parts: string[] = [];
	const aw = resolveAxisLineWidth(spec);
	const { inX, inY, axisY, axisX } = axisLayout(fr);
	const right = fr.left + fr.pw;
	const bottom = fr.top + fr.ph;
	const tickFont = Math.max(9, resolveLabelFontSize(spec) * 0.86);
	const tick = 3.2;
	const tip = 6.5 + aw * 2.2;

	// Axis lines run a little past the plot window, like `\draw[->] (-0.3,0) -- (13.2,0)`.
	const xStart = axisX <= fr.left + 0.5 ? fr.left - 8 : fr.left;
	const yStart = axisY >= bottom - 0.5 ? bottom + 8 : bottom;
	const xEnd = right + ARROW_OVERSHOOT;
	const yEnd = fr.top - ARROW_OVERSHOOT;
	parts.push(`<path d="M${f2(xStart)},${f2(axisY)}H${f2(xEnd - tip * 0.5)}M${f2(axisX)},${f2(yStart)}V${f2(yEnd + tip * 0.5)}" stroke="${t.axis}" stroke-width="${aw}" fill="none" stroke-linecap="butt"/>`);
	parts.push(stealthTip(xEnd, axisY, 1, 0, tip, t.axis));
	parts.push(stealthTip(axisX, yEnd, 0, -1, tip, t.axis));

	const atOrigin = inX && inY;
	const tickPath: string[] = [];
	const labels: string[] = [];
	const xLabelY = axisY + tick + tickFont * 0.95;
	// Tick labels give way to guide labels that would overlap them.
	const xTickLabels: Array<{ at: number; svg: string }> = [];
	const yTickLabels: Array<{ at: number; svg: string }> = [];
	const xGuideAt: number[] = [];
	const yGuideAt: number[] = [];
	const xValues = new Set<number>();
	for (const x of xt.values) {
		const px = fr.sx(x);
		if (px < fr.left - 0.5 || px > right + 0.5) {
			continue;
		}
		if (Math.abs(px - axisX) < 1 && (atOrigin || !inY)) {
			// The tick where the axes cross is labelled once (origin) or not at all.
			if (!atOrigin && Math.abs(x) > xt.step * 1e-6) {
				tickPath.push(`M${f2(px)},${f2(axisY - tick)}V${f2(axisY + tick)}`);
				labels.push(`<text x="${f2(px)}" y="${f2(xLabelY)}" ${textAttrs(tickFont, t, 'middle')}>${xt.label(x)}</text>`);
			}
			continue;
		}
		xValues.add(Math.round(px));
		tickPath.push(`M${f2(px)},${f2(axisY - tick)}V${f2(axisY + tick)}`);
		xTickLabels.push({ at: px, svg: `<text x="${f2(px)}" y="${f2(xLabelY)}" ${textAttrs(tickFont, t, 'middle')}>${xt.label(x)}</text>` });
	}
	const yLabelX = axisX - tick - 3;
	const yValues = new Set<number>();
	for (const y of yt.values) {
		const py = fr.sy(y);
		if (py < fr.top - 0.5 || py > bottom + 0.5) {
			continue;
		}
		if (Math.abs(py - axisY) < 1 && (atOrigin || !inX)) {
			if (!atOrigin && Math.abs(y) > yt.step * 1e-6) {
				tickPath.push(`M${f2(axisX - tick)},${f2(py)}H${f2(axisX + tick)}`);
				labels.push(`<text x="${f2(yLabelX)}" y="${f2(py)}" ${textAttrs(tickFont, t, 'end', 'central')}>${yt.label(y)}</text>`);
			}
			continue;
		}
		yValues.add(Math.round(py));
		tickPath.push(`M${f2(axisX - tick)},${f2(py)}H${f2(axisX + tick)}`);
		yTickLabels.push({ at: py, svg: `<text x="${f2(yLabelX)}" y="${f2(py)}" ${textAttrs(tickFont, t, 'end', 'central')}>${yt.label(y)}</text>` });
	}
	// Guide lines are labelled on their axis when no tick already sits there (`\node[left] at (0,1) {$10$}`).
	for (const x of guides.x) {
		const px = fr.sx(x);
		if (px >= fr.left && px <= right && !xValues.has(Math.round(px)) && Math.abs(px - axisX) > 2) {
			tickPath.push(`M${f2(px)},${f2(axisY - tick)}V${f2(axisY + tick)}`);
			labels.push(`<text x="${f2(px)}" y="${f2(xLabelY)}" ${textAttrs(tickFont, t, 'middle')}>${guideLabel(x)}</text>`);
			xGuideAt.push(px);
		}
	}
	for (const y of guides.y) {
		const py = fr.sy(y);
		if (py >= fr.top && py <= bottom && !yValues.has(Math.round(py)) && Math.abs(py - axisY) > 2) {
			tickPath.push(`M${f2(axisX - tick)},${f2(py)}H${f2(axisX + tick)}`);
			labels.push(`<text x="${f2(yLabelX)}" y="${f2(py)}" ${textAttrs(tickFont, t, 'end', 'central')}>${guideLabel(y)}</text>`);
			yGuideAt.push(py);
		}
	}
	const xGap = tickFont * 2.2;
	const yGap = tickFont * 1.15;
	for (const l of xTickLabels) {
		if (!xGuideAt.some(g => Math.abs(g - l.at) < xGap)) {
			labels.push(l.svg);
		}
	}
	for (const l of yTickLabels) {
		if (!yGuideAt.some(g => Math.abs(g - l.at) < yGap)) {
			labels.push(l.svg);
		}
	}
	if (atOrigin) {
		labels.push(`<text x="${f2(axisX - 4)}" y="${f2(axisY + tick + tickFont * 0.9)}" ${textAttrs(tickFont, t, 'end')}>0</text>`);
	}
	if (tickPath.length) {
		parts.push(`<path d="${tickPath.join('')}" stroke="${t.axis}" stroke-width="${f2(Math.max(0.7, aw * 0.8))}" fill="none"/>`);
	}
	parts.push(labels.join(''));

	// Axis names at the arrow tips: x to the right (`node[right]`), y above (`node[above]`).
	const fontSize = resolveLabelFontSize(spec);
	if (names.x) {
		parts.push(`<text class="mathgraph-axis-label mathgraph-axis-label-x" x="${f2(xEnd + 5)}" y="${f2(axisY)}" ${textAttrs(fontSize, t, 'start', 'central')}>${labelToSvgMarkup(names.x, fontSize)}</text>`);
	}
	if (names.y) {
		parts.push(`<text class="mathgraph-axis-label mathgraph-axis-label-y" x="${f2(axisX)}" y="${f2(yEnd - 6)}" ${textAttrs(fontSize, t, 'middle')}>${labelToSvgMarkup(names.y, fontSize)}</text>`);
	}
	return parts.join('');
}

function guideLabel(value: number): string {
	const frac = piFraction(value);
	const isInteger = Math.abs(value - Math.round(value)) < 1e-9;
	if (frac && frac.p !== 0 && !isInteger) {
		return piLabel(value);
	}
	return esc(String(Number.parseFloat(value.toPrecision(6))).replace(/^-/, '−'));
}


/* ── Curve sampling ────────────────────────────────────────────────────── */

type Polyline = Array<[number, number]>;

function polylinesToPath(lines: Polyline[]): string {
	const out: string[] = [];
	for (const line of lines) {
		if (line.length < 2) {
			continue;
		}
		out.push(`M${f2(line[0][0])},${f2(line[0][1])}`);
		for (let i = 1; i < line.length; i++) {
			out.push(`L${f2(line[i][0])},${f2(line[i][1])}`);
		}
	}
	return out.join('');
}

/**
 * Sample v ↦ f(v) across [v0, v1] in screen space with:
 * - domain edges refined by bisection (√x starts exactly at 0)
 * - jumps tested for discontinuities (tan, 1/x, floor) so poles are not joined
 * - steep continuous parts subdivided so they stay smooth
 * `toScreen` maps (v, f(v)) to screen coordinates; `valueSpan` is the visible value span.
 */
function sampleFunctionCurve(
	f: (v: number) => number,
	v0: number,
	v1: number,
	count: number,
	toScreen: (v: number, w: number) => [number, number],
	valueSpan: number,
	screenSpan: number,
	clampScreen: (p: [number, number]) => [number, number],
): Polyline[] {
	const lines: Polyline[] = [];
	let current: Polyline = [];
	const threshold = valueSpan * 0.004;
	const jumpTrigger = valueSpan * 0.06;

	const flush = () => {
		if (current.length > 1) {
			lines.push(current);
		}
		current = [];
	};
	const push = (v: number, w: number) => {
		current.push(clampScreen(toScreen(v, w)));
	};

	const edge = (va: number, wa: number, vb: number): [number, number] => {
		// va is finite, vb is not — walk towards the boundary.
		let good = va;
		let goodW = wa;
		let bad = vb;
		for (let k = 0; k < 40; k++) {
			const mid = (good + bad) / 2;
			const w = f(mid);
			if (Number.isFinite(w)) {
				good = mid;
				goodW = w;
			} else {
				bad = mid;
			}
		}
		return [good, goodW];
	};

	const isDiscontinuous = (va: number, wa: number, vb: number, wb: number): boolean => {
		let a = va;
		let fa = wa;
		let b = vb;
		let fb = wb;
		for (let k = 0; k < 30; k++) {
			const m = (a + b) / 2;
			const fm = f(m);
			if (!Number.isFinite(fm)) {
				return true;
			}
			const lo = Math.min(fa, fb);
			const hi = Math.max(fa, fb);
			if (fm < lo - threshold || fm > hi + threshold) {
				// Overshoot past both ends: a pole or a wild oscillation.
				if (Math.abs(fm - fa) > valueSpan || Math.abs(fm - fb) > valueSpan) {
					return true;
				}
			}
			if (Math.abs(fm - fa) > Math.abs(fb - fm)) {
				b = m;
				fb = fm;
			} else {
				a = m;
				fa = fm;
			}
			if (Math.abs(fb - fa) < threshold) {
				return false;
			}
		}
		return true;
	};

	const refine = (va: number, wa: number, vb: number, wb: number, depth: number) => {
		const [, ya] = toScreen(va, wa);
		const [, yb] = toScreen(vb, wb);
		if (depth === 0 || Math.abs(ya - yb) < 3) {
			return;
		}
		const m = (va + vb) / 2;
		const wm = f(m);
		if (!Number.isFinite(wm)) {
			return;
		}
		refine(va, wa, m, wm, depth - 1);
		push(m, wm);
		refine(m, wm, vb, wb, depth - 1);
	};

	let pv = v0;
	let pw = f(v0);
	if (Number.isFinite(pw)) {
		push(pv, pw);
	}
	for (let i = 1; i <= count; i++) {
		const v = v0 + ((v1 - v0) * i) / count;
		const w = f(v);
		const pFinite = Number.isFinite(pw);
		const cFinite = Number.isFinite(w);
		if (pFinite && cFinite) {
			if (Math.abs(w - pw) > jumpTrigger && isDiscontinuous(pv, pw, v, w)) {
				flush();
			} else {
				refine(pv, pw, v, w, 6);
			}
			push(v, w);
		} else if (pFinite && !cFinite) {
			const [ev, ew] = edge(pv, pw, v);
			push(ev, ew);
			flush();
		} else if (!pFinite && cFinite) {
			const [ev, ew] = edge(v, w, pv);
			push(ev, ew);
			push(v, w);
		}
		pv = v;
		pw = w;
	}
	flush();
	void screenSpan;
	return lines;
}

function shapeRange(spec: GraphSpec, fallback: [number, number]): [number, number] {
	return userRange(spec.ranges?.t) ?? fallback;
}

/** Sample a polar or parametric layer into world points. */
function sampleShape(a: ExprAnalysis, model: PlotModel, spec: GraphSpec, count: number): Array<[number, number, number]> {
	const out: Array<[number, number, number]> = [];
	if (a.kind === 'polar') {
		const [t0, t1] = shapeRange(spec, [0, 2 * Math.PI]);
		const r = realFunction(a.body as Node, a.vars, model.scope);
		for (let i = 0; i <= count; i++) {
			const th = t0 + ((t1 - t0) * i) / count;
			const rv = r(th);
			out.push([rv * Math.cos(th), rv * Math.sin(th), th]);
		}
	} else if (a.kind === 'parametric2d' && a.components) {
		const [t0, t1] = shapeRange(spec, [0, 2 * Math.PI]);
		const fx = realFunction(a.components[0], a.vars, model.scope);
		const fy = realFunction(a.components[1], a.vars, model.scope);
		for (let i = 0; i <= count; i++) {
			const t = t0 + ((t1 - t0) * i) / count;
			out.push([fx(t), fy(t), t]);
		}
	}
	return out;
}

function shapeToPolylines(points: Array<[number, number, number]>, fr: Frame): Polyline[] {
	const lines: Polyline[] = [];
	let current: Polyline = [];
	const maxJump = Math.max(fr.pw, fr.ph) * 0.35;
	const lim = (v: number, lo: number, hi: number) => clamp(v, lo - 4000, hi + 4000);
	for (const [x, y] of points) {
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			if (current.length > 1) {
				lines.push(current);
			}
			current = [];
			continue;
		}
		const p: [number, number] = [lim(fr.sx(x), fr.left, fr.left + fr.pw), lim(fr.sy(y), fr.top, fr.top + fr.ph)];
		const prev = current[current.length - 1];
		if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) > maxJump) {
			if (current.length > 1) {
				lines.push(current);
			}
			current = [];
		}
		current.push(p);
	}
	if (current.length > 1) {
		lines.push(current);
	}
	return lines;
}

/* ── Marching squares ──────────────────────────────────────────────────── */

type Seg = [number, number, number, number];

/** Zero set of F(x, y) as screen-space segments. */
function marchingSquares(F: (x: number, y: number) => number, fr: Frame, cell: number): Seg[] {
	const nx = Math.ceil(fr.pw / cell);
	const ny = Math.ceil(fr.ph / cell);
	const values = new Float64Array((nx + 1) * (ny + 1));
	const px = (i: number) => fr.left + (i / nx) * fr.pw;
	const py = (j: number) => fr.top + (j / ny) * fr.ph;
	for (let j = 0; j <= ny; j++) {
		const y = fr.wy(py(j));
		for (let i = 0; i <= nx; i++) {
			values[j * (nx + 1) + i] = F(fr.wx(px(i)), y);
		}
	}
	const segs: Seg[] = [];
	const interp = (x1: number, y1: number, v1: number, x2: number, y2: number, v2: number): [number, number] | null => {
		const t = v1 / (v1 - v2);
		const x = x1 + (x2 - x1) * t;
		const y = y1 + (y2 - y1) * t;
		// Reject sign changes caused by poles (|F| large at the crossing).
		const check = F(fr.wx(x), fr.wy(y));
		if (!Number.isFinite(check) || Math.abs(check) > (Math.abs(v1) + Math.abs(v2)) * 0.75) {
			return null;
		}
		return [x, y];
	};
	for (let j = 0; j < ny; j++) {
		for (let i = 0; i < nx; i++) {
			const v00 = values[j * (nx + 1) + i];
			const v10 = values[j * (nx + 1) + i + 1];
			const v01 = values[(j + 1) * (nx + 1) + i];
			const v11 = values[(j + 1) * (nx + 1) + i + 1];
			if (!Number.isFinite(v00) || !Number.isFinite(v10) || !Number.isFinite(v01) || !Number.isFinite(v11)) {
				continue;
			}
			const x0 = px(i);
			const x1 = px(i + 1);
			const y0 = py(j);
			const y1 = py(j + 1);
			const s00 = v00 > 0;
			const s10 = v10 > 0;
			const s01 = v01 > 0;
			const s11 = v11 > 0;
			const edges: Array<[number, number] | null> = [];
			// edge order: top (00-10), right (10-11), bottom (01-11), left (00-01)
			const top = s00 !== s10 ? interp(x0, y0, v00, x1, y0, v10) : undefined;
			const rgt = s10 !== s11 ? interp(x1, y0, v10, x1, y1, v11) : undefined;
			const bot = s01 !== s11 ? interp(x0, y1, v01, x1, y1, v11) : undefined;
			const lft = s00 !== s01 ? interp(x0, y0, v00, x0, y1, v01) : undefined;
			for (const e of [top, rgt, bot, lft]) {
				if (e !== undefined) {
					edges.push(e);
				}
			}
			if (edges.length === 2) {
				if (edges[0] && edges[1]) {
					segs.push([edges[0][0], edges[0][1], edges[1][0], edges[1][1]]);
				}
			} else if (edges.length === 4) {
				// Saddle: decide pairing from the centre value.
				const center = F(fr.wx((x0 + x1) / 2), fr.wy((y0 + y1) / 2));
				const pairs: Array<[number, number]> = (center > 0) === s00 ? [[0, 1], [2, 3]] : [[0, 3], [1, 2]];
				for (const [a, b] of pairs) {
					const pa = edges[a];
					const pb = edges[b];
					if (pa && pb) {
						segs.push([pa[0], pa[1], pb[0], pb[1]]);
					}
				}
			}
		}
	}
	return segs;
}

function segsToPath(segs: Seg[]): string {
	return segs.map(s => `M${f2(s[0])},${f2(s[1])}L${f2(s[2])},${f2(s[3])}`).join('');
}

/* ── Inequalities ──────────────────────────────────────────────────────── */

function conditionFns(conds: InequalityCondition[], model: PlotModel): Array<{ F: (x: number, y: number) => number; op: InequalityCondition['op'] }> {
	return conds.map(cond => ({
		F: realFunction({ k: 'bin', op: '-', a: cond.lhs, b: cond.rhs }, ['x', 'y'], model.scope) as (x: number, y: number) => number,
		op: cond.op,
	}));
}

function holds(value: number, op: InequalityCondition['op'], tol = 0): boolean {
	if (!Number.isFinite(value)) {
		return false;
	}
	switch (op) {
		case '<': return value < tol;
		case '<=': return value <= tol;
		case '>': return value > -tol;
		case '>=': return value >= -tol;
	}
}

function renderInequality(layer: PlotLayer, model: PlotModel, fr: Frame, color: string, width: number): string {
	const fns = conditionFns(layer.analysis.conditions ?? [], model);
	const inside = (x: number, y: number) => fns.every(c => holds(c.F(x, y), c.op));
	const colW = 1.5;
	const rowH = 3;
	const nx = Math.ceil(fr.pw / colW);
	const ny = Math.ceil(fr.ph / rowH);
	const rects: string[] = [];
	for (let i = 0; i < nx; i++) {
		const pxL = fr.left + i * colW;
		const pxR = Math.min(fr.left + fr.pw, pxL + colW + 0.35);
		const x = fr.wx(pxL + colW / 2);
		const test = (py: number) => inside(x, fr.wy(py));
		let runStart: number | null = null;
		let prevIn = false;
		let prevPy = fr.top;
		for (let j = 0; j <= ny; j++) {
			const py = Math.min(fr.top + fr.ph, fr.top + j * rowH);
			const isIn = test(py);
			if (j === 0) {
				if (isIn) {
					runStart = py;
				}
			} else if (isIn !== prevIn) {
				// Bisect the boundary between prevPy and py.
				let a = prevPy;
				let b = py;
				for (let k = 0; k < 9; k++) {
					const m = (a + b) / 2;
					if (test(m) === prevIn) {
						a = m;
					} else {
						b = m;
					}
				}
				const boundary = (a + b) / 2;
				if (isIn) {
					runStart = boundary;
				} else if (runStart !== null) {
					rects.push(`M${f2(pxL)},${f2(runStart)}H${f2(pxR)}V${f2(boundary)}H${f2(pxL)}Z`);
					runStart = null;
				}
			}
			prevIn = isIn;
			prevPy = py;
		}
		if (runStart !== null) {
			rects.push(`M${f2(pxL)},${f2(runStart)}H${f2(pxR)}V${f2(fr.top + fr.ph)}H${f2(pxL)}Z`);
		}
	}

	const parts: string[] = [];
	if (rects.length > 0) {
		parts.push(`<path d="${rects.join('')}" fill="${color}" fill-opacity="0.24" stroke="none"/>`);
	}
	// Boundaries: dashed for strict (<, >), solid for ≤, ≥ — only where the other conditions hold.
	fns.forEach((cond, index) => {
		const others = fns.filter((_, k) => k !== index);
		const segs = marchingSquares(cond.F, fr, 3).filter(s => {
			const mx = fr.wx((s[0] + s[2]) / 2);
			const my = fr.wy((s[1] + s[3]) / 2);
			const tol = 1e-6 + 1e-3 * Math.max(fr.xmax - fr.xmin, fr.ymax - fr.ymin);
			return others.every(o => holds(o.F(mx, my), o.op, tol * 50));
		});
		if (segs.length === 0) {
			return;
		}
		const strict = cond.op === '<' || cond.op === '>';
		parts.push(`<path d="${segsToPath(segs)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" ${strict ? `stroke-dasharray="${f2(width * 3)} ${f2(width * 2.4)}"` : ''}/>`);
	});
	return parts.join('');
}

/* ── Slope fields ──────────────────────────────────────────────────────── */

function renderSlopeField(layer: PlotLayer, model: PlotModel, spec: GraphSpec, fr: Frame, color: string, width: number, t: PlotTheme): string {
	const f = realFunction(layer.analysis.body as Node, ['x', 'y'], model.scope) as (x: number, y: number) => number;
	const spacing = 26;
	const half = 8;
	const kx = fr.pw / (fr.xmax - fr.xmin);
	const ky = fr.ph / (fr.ymax - fr.ymin);
	const segs: string[] = [];
	for (let py = fr.top + spacing / 2; py < fr.top + fr.ph; py += spacing) {
		for (let px = fr.left + spacing / 2; px < fr.left + fr.pw; px += spacing) {
			const m = f(fr.wx(px), fr.wy(py));
			if (!Number.isFinite(m)) {
				continue;
			}
			const dx = kx;
			const dy = -m * ky;
			const len = Math.hypot(dx, dy) || 1;
			const ux = (dx / len) * half;
			const uy = (dy / len) * half;
			segs.push(`M${f2(px - ux)},${f2(py - uy)}L${f2(px + ux)},${f2(py + uy)}`);
		}
	}
	const parts = [`<path d="${segs.join('')}" stroke="${t.guide}" stroke-opacity="0.9" stroke-width="1" stroke-linecap="round" fill="none"/>`];

	// Solutions through each marker (initial conditions) via RK4.
	const h = (fr.xmax - fr.xmin) / 500;
	const yLimit = (fr.ymax - fr.ymin) * 20;
	const integrate = (x0: number, y0: number, dir: 1 | -1): Polyline => {
		const line: Polyline = [[fr.sx(x0), fr.sy(y0)]];
		let x = x0;
		let y = y0;
		for (let k = 0; k < 2000; k++) {
			const step = h * dir;
			const k1 = f(x, y);
			const k2 = f(x + step / 2, y + (step * k1) / 2);
			const k3 = f(x + step / 2, y + (step * k2) / 2);
			const k4 = f(x + step, y + step * k3);
			const ny = y + (step / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
			x += step;
			if (!Number.isFinite(ny) || Math.abs(ny) > yLimit || x < fr.xmin - h || x > fr.xmax + h) {
				break;
			}
			y = ny;
			line.push([fr.sx(x), clamp(fr.sy(y), fr.top - 2000, fr.top + fr.ph + 2000)]);
		}
		return line;
	};
	const solutions: Polyline[] = [];
	for (const point of spec.points ?? []) {
		const x0 = parseNumber(point.x);
		const y0 = parseNumber(point.y);
		if (x0 === null || y0 === null) {
			continue;
		}
		solutions.push(integrate(x0, y0, 1), integrate(x0, y0, -1));
	}
	if (solutions.length > 0) {
		parts.push(`<path d="${polylinesToPath(solutions)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`);
	}
	return parts.join('');
}

/* ── Complex domain colouring ──────────────────────────────────────────── */

function renderDomainColoring(layer: PlotLayer, model: PlotModel, fr: Frame): string {
	const f = complexFunction(layer.analysis.body as Node, layer.analysis.vars, model.scope);
	const scale = fr.pw * fr.ph > 400_000 ? 0.75 : 1;
	const w = Math.max(80, Math.round(fr.pw * scale));
	const h = Math.max(60, Math.round(fr.ph * scale));
	const rgba = new Uint8ClampedArray(w * h * 4);
	for (let j = 0; j < h; j++) {
		const im = fr.ymax - ((j + 0.5) / h) * (fr.ymax - fr.ymin);
		for (let i = 0; i < w; i++) {
			const re = fr.xmin + ((i + 0.5) / w) * (fr.xmax - fr.xmin);
			const value: Complex = f({ re, im });
			const o = (j * w + i) * 4;
			const mod = cAbs(value);
			if (!Number.isFinite(mod)) {
				rgba[o] = rgba[o + 1] = rgba[o + 2] = 255;
				rgba[o + 3] = 255;
				continue;
			}
			const hue = ((cArg(value) / (2 * Math.PI)) + 1) % 1;
			// Brightness rises with |f| (zeros dark, poles light); log-spaced bands show |f| contours.
			const logMod = Math.log2(mod || 1e-300);
			const band = logMod - Math.floor(logMod);
			const light = 0.12 + 0.76 * (2 / Math.PI) * Math.atan(Math.pow(mod, 0.45));
			const shade = 0.82 + 0.18 * band;
			const [r, g, b] = hslToRgb(hue, 0.88, Math.min(0.95, light * shade));
			rgba[o] = r;
			rgba[o + 1] = g;
			rgba[o + 2] = b;
			rgba[o + 3] = 255;
		}
	}
	const url = rgbaToDataUrl(w, h, rgba);
	return `<image href="${url}" x="${fr.left}" y="${fr.top}" width="${fr.pw}" height="${fr.ph}" preserveAspectRatio="none"/>`;
}

/* ── Points ────────────────────────────────────────────────────────────── */

function evaluatePointList(a: ExprAnalysis, model: PlotModel): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	for (const row of a.pointList ?? []) {
		try {
			const x = realFunction(row[0], [], model.scope)();
			const y = realFunction(row[1], [], model.scope)();
			if (Number.isFinite(x) && Number.isFinite(y)) {
				out.push([x, y]);
			}
		} catch {
			// skip invalid rows
		}
	}
	return out;
}

function formatCoord(value: number): string {
	return String(Number.parseFloat(value.toFixed(3))).replace(/^-/, '−');
}

function renderUserPoints(spec: GraphSpec, fr: Frame, t: PlotTheme, accent: string): string {
	const parts: string[] = [];
	const { axisX, axisY } = axisLayout(fr);
	for (const point of spec.points ?? []) {
		const resolved = resolveGraphPointCoordinates(spec, point);
		if (!resolved) {
			continue;
		}
		const x = parseNumber(resolved.x.replace(/^\{|\}$/g, ''));
		const y = parseNumber(resolved.y.replace(/^\{|\}$/g, ''));
		if (x === null || y === null) {
			continue;
		}
		const px = fr.sx(x);
		const py = fr.sy(y);
		if (px < fr.left - 1 || px > fr.left + fr.pw + 1 || py < fr.top - 1 || py > fr.top + fr.ph + 1) {
			continue;
		}
		const color = point.color?.trim() || accent;
		if (point.showValue) {
			// Dashed drop lines to both axes, the usual TikZ way of marking a coordinate.
			parts.push(`<path d="M${f2(px)},${f2(py)}V${f2(axisY)}M${f2(px)},${f2(py)}H${f2(axisX)}" stroke="${t.guide}" stroke-width="0.9" stroke-dasharray="3 2.5" fill="none"/>`);
		}
		parts.push(`<circle cx="${f2(px)}" cy="${f2(py)}" r="3.4" fill="${color}"/>`);
		const label = point.label?.trim();
		const coords = point.showValue ? `(${formatCoord(x)}, ${formatCoord(y)})` : '';
		if (label || coords) {
			const anchorRight = px > fr.left + fr.pw - 120;
			const tx = anchorRight ? px - 7 : px + 7;
			const anchor = anchorRight ? 'end' : 'start';
			let text = '';
			if (label) {
				text += labelToSvgMarkup(label, 15);
			}
			if (coords) {
				text += `<tspan font-size="13.5">${label ? ' ' : ''}${esc(coords)}</tspan>`;
			}
			parts.push(`<text x="${f2(tx)}" y="${f2(py - 8)}" text-anchor="${anchor}" font-size="15" font-family="${MATH_FONT}" fill="${t.text}">${text}</text>`);
		}
	}
	return parts.join('');
}

/* ── Legend (exports) ──────────────────────────────────────────────────── */

export function renderLegend(entries: Array<{ color: string; markup: string; dashed?: boolean }>, x: number, y: number, t: PlotTheme): string {
	if (entries.length === 0) {
		return '';
	}
	const rowH = 21;
	const width = Math.min(360, 46 + Math.max(...entries.map(e => e.markup.replace(/<[^>]+>/g, '').length)) * 7.8);
	const height = entries.length * rowH + 8;
	// pgfplots-style legend: square box with a thin black frame.
	const parts = [`<rect x="${x}" y="${y}" width="${f2(width)}" height="${height}" fill="${t.isDark ? '#1e1e1e' : '#ffffff'}" fill-opacity="0.92" stroke="${t.axis}" stroke-width="0.7"/>`];
	entries.forEach((entry, index) => {
		const cy = y + 4 + rowH * index + rowH / 2;
		parts.push(`<line x1="${x + 9}" y1="${cy}" x2="${x + 31}" y2="${cy}" stroke="${entry.color}" stroke-width="2" ${entry.dashed ? 'stroke-dasharray="5 3"' : ''}/>`);
		parts.push(`<text x="${x + 38}" y="${cy}" dominant-baseline="central" font-size="14" font-family="${MATH_FONT}" fill="${t.text}">${entry.markup}</text>`);
	});
	return parts.join('');
}

/* ── Main ──────────────────────────────────────────────────────────────── */

/** Layer colour: explicit, or the palette slot of the expression's row (stable across panels). */
export function layerColor(layer: PlotLayer, position: number, isDark: boolean): string {
	return layer.color ?? paletteColor(layer.index ?? position, isDark);
}

function defaultAxisNames(model: PlotModel): { x: string; y: string } {
	if (model.axisNames) {
		return model.axisNames;
	}
	const first = model.layers[0]?.analysis;
	if (!first) {
		return { x: 'x', y: 'y' };
	}
	if (first.kind === 'complexDomain') {
		return { x: 'Re', y: 'Im' };
	}
	if ((first.kind === 'explicit' || first.kind === 'complexCurve') && first.vars[0] && (first.vars[0] !== 'x' || first.dependent)) {
		// Brace multi-letter subscripts so V_in typesets as V with subscript "in".
		const brace = (name: string) => name.replace(/_(\w{2,})$/, '_{$1}');
		return { x: brace(first.vars[0]), y: brace(first.dependent ?? 'y') };
	}
	return { x: 'x', y: 'y' };
}

function resolveAxisNames(spec: GraphSpec, model: PlotModel): { x: string; y: string } {
	const defaults = defaultAxisNames(model);
	const labels = spec.labels ?? {};
	// The stock "x"/"y" labels defer to context-aware defaults (Re/Im for complex plots, t for f(t)…).
	const pick = (raw: string | undefined, stock: string, fallback: string) => {
		const value = (raw ?? '').trim();
		return !value || value === stock ? fallback : value;
	};
	return { x: pick(labels.x, 'x', defaults.x), y: pick(labels.y, 'y', defaults.y) };
}

export function render2DGraph(spec: GraphSpec, model: PlotModel, theme: GraphThemeColors, options: RenderOptions = {}): string {
	const t = plotTheme(theme);
	const ids = options.idPrefix ?? 'mg';
	const hasTitle = Boolean(spec.title?.trim()) && !options.hideTitle;
	const raw = computeFrame(spec, model, hasTitle, options.panelScale);
	// π ticks when the range or the dashed guide lines are typed with π.
	const piX = rangeUsesPi(spec.ranges?.x) || /pi|π/i.test(spec.style?.guides?.x ?? '');
	const piY = rangeUsesPi(spec.ranges?.y) || /pi|π/i.test(spec.style?.guides?.y ?? '');
	const xt = makeTicks(raw.xmin, raw.xmax, Math.max(3, Math.round(raw.pw / 85)), piX);
	const yt = makeTicks(raw.ymin, raw.ymax, Math.max(3, Math.round(raw.ph / 62)), piY);
	const names = resolveAxisNames(spec, model);
	const guides = { x: parseValueList(spec.style?.guides?.x), y: parseValueList(spec.style?.guides?.y) };

	// Margins sized from what actually sits outside the plot window.
	const fontSize = resolveLabelFontSize(spec);
	const tickFont = Math.max(9, fontSize * 0.86);
	const xRel = raw.xmin <= 0 && raw.xmax >= 0 ? ((0 - raw.xmin) / (raw.xmax - raw.xmin)) * raw.pw : 0;
	const yRelFromBottom = raw.ymin <= 0 && raw.ymax >= 0 ? ((0 - raw.ymin) / (raw.ymax - raw.ymin)) * raw.ph : 0;
	const yTickW = Math.max(0, ...yt.values.map(v => yt.widthEm(v)), ...guides.y.map(v => String(Number.parseFloat(v.toPrecision(4))).length * 0.52)) * tickFont;
	const yNameW = names.y ? estimateLabelWidth(names.y, fontSize) : 0;
	const xNameW = names.x ? estimateLabelWidth(names.x, fontSize) : 0;
	const titleH = hasTitle ? fontSize + 14 : 0;
	const margins: Margins = {
		left: Math.ceil(Math.max(14, yTickW + 12 - xRel, yNameW / 2 + 4 - xRel)),
		right: Math.ceil(ARROW_OVERSHOOT + 9 + xNameW),
		top: Math.ceil(titleH + ARROW_OVERSHOOT + 8 + fontSize),
		bottom: Math.ceil(Math.max(12, 3.2 + tickFont * 1.25 + 8 - yRelFromBottom)),
	};
	const fr = placeFrame([raw.xmin, raw.xmax], [raw.ymin, raw.ymax], raw.pw, raw.ph, margins);

	const width = strokeWidth(spec);
	const isComplexDomain = model.layers.some(l => l.analysis.kind === 'complexDomain');

	const under: string[] = [];
	const curves: string[] = [];
	const legend: Array<{ color: string; markup: string; dashed?: boolean }> = [];
	const clampScreen = (p: [number, number]): [number, number] => [
		clamp(p[0], fr.left - 2000, fr.left + fr.pw + 2000),
		clamp(p[1], fr.top - 2000, fr.top + fr.ph + 2000),
	];
	const xSamples = Math.min(4000, Math.max(spec.samples ?? 0, Math.round(fr.pw * 1.25)));

	model.layers.forEach((layer, position) => {
		const a = layer.analysis;
		const color = layerColor(layer, position, t.isDark);
		const stroke = (d: string, dashed = false) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${dashed ? `stroke-dasharray="${f2(width * 3)} ${f2(width * 2.2)}"` : ''}/>`;
		legend.push({ color, markup: layer.label ? labelToSvgMarkup(layer.label, 14) : toSvgMarkup(a.ast, 14) });
		try {
			switch (a.kind) {
				case 'explicit': {
					const f = realFunction(a.body as Node, a.vars, model.scope);
					const lines = sampleFunctionCurve(f, fr.xmin, fr.xmax, xSamples, (v, w) => [fr.sx(v), fr.sy(w)], fr.ymax - fr.ymin, fr.ph, clampScreen);
					curves.push(stroke(polylinesToPath(lines)));
					break;
				}
				case 'explicitX': {
					const f = realFunction(a.body as Node, a.vars, model.scope);
					const lines = sampleFunctionCurve(f, fr.ymin, fr.ymax, Math.round(fr.ph * 1.25), (v, w) => [fr.sx(w), fr.sy(v)], fr.xmax - fr.xmin, fr.pw, clampScreen);
					curves.push(stroke(polylinesToPath(lines)));
					break;
				}
				case 'complexCurve': {
					const f = complexFunction(a.body as Node, a.vars, model.scope);
					const re = (v: number) => f({ re: v, im: 0 }).re;
					const im = (v: number) => f({ re: v, im: 0 }).im;
					const imColor = paletteColor(position + 1, t.isDark);
					const reLines = sampleFunctionCurve(re, fr.xmin, fr.xmax, xSamples, (v, w) => [fr.sx(v), fr.sy(w)], fr.ymax - fr.ymin, fr.ph, clampScreen);
					const imLines = sampleFunctionCurve(im, fr.xmin, fr.xmax, xSamples, (v, w) => [fr.sx(v), fr.sy(w)], fr.ymax - fr.ymin, fr.ph, clampScreen);
					curves.push(stroke(polylinesToPath(reLines)));
					curves.push(`<path d="${polylinesToPath(imLines)}" fill="none" stroke="${imColor}" stroke-width="${width}" stroke-dasharray="${f2(width * 3)} ${f2(width * 2.2)}" stroke-linecap="round"/>`);
					legend.pop();
					const inner = toSvgMarkup(a.body as Node, 14);
					legend.push({ color, markup: `Re(${inner})` });
					legend.push({ color: imColor, markup: `Im(${inner})`, dashed: true });
					break;
				}
				case 'implicit': {
					const F = realFunction(a.implicitF as Node, ['x', 'y'], model.scope) as (x: number, y: number) => number;
					curves.push(stroke(segsToPath(marchingSquares(F, fr, 2.5))));
					break;
				}
				case 'inequality':
					under.push(renderInequality(layer, model, fr, color, width));
					break;
				case 'polar':
				case 'parametric2d': {
					const count = Math.max(spec.samples ?? 0, 1600);
					curves.push(stroke(polylinesToPath(shapeToPolylines(sampleShape(a, model, spec, count), fr))));
					break;
				}
				case 'points': {
					const pts = evaluatePointList(a, model);
					const connect = spec.type === 'data' && pts.length > 1;
					if (connect) {
						const sorted = [...pts];
						curves.push(stroke(polylinesToPath([sorted.map(p => [fr.sx(p[0]), fr.sy(p[1])] as [number, number])])));
					}
					if (pts.length <= 80) {
						curves.push(pts.map(p => `<circle cx="${f2(fr.sx(p[0]))}" cy="${f2(fr.sy(p[1]))}" r="${connect ? 2.6 : 3.4}" fill="${color}"/>`).join(''));
					}
					break;
				}
				case 'slopefield':
					under.push(renderSlopeField(layer, model, spec, fr, color, width, t));
					if (layer.label === '') {
						legend.pop();
					}
					break;
				case 'complexDomain':
					under.push(renderDomainColoring(layer, model, fr));
					break;
				default:
					break;
			}
		} catch {
			// A layer that fails to evaluate is skipped; the builder shows its error.
		}
	});

	const accent = t.isDark ? '#e8e8e8' : '#000000';
	const showGrid = gridEnabledForGraph(spec) && !isComplexDomain;
	const titleSize = fontSize + 1;
	const title = hasTitle
		? `<text x="${f2(fr.left + fr.pw / 2)}" y="${f2(fontSize + 6)}" text-anchor="middle" font-size="${titleSize}" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(spec.title?.trim() ?? '', titleSize)}</text>`
		: '';

	const calibration = `data-mg-plot="${fr.left},${fr.top},${fr.pw},${fr.ph}" data-mg-window="${fr.xmin},${fr.xmax},${fr.ymin},${fr.ymax}"`;
	const showLegend = options.legend && legend.length > 0 && spec.style?.showLegend !== false;
	const clip = `${ids}-plot-clip`;

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${fr.width}" height="${fr.height}" viewBox="0 0 ${fr.width} ${fr.height}" ${calibration}>`,
		`<defs>${options.skipFonts ? '' : svgFontStyle()}<clipPath id="${clip}"><rect x="${fr.left}" y="${fr.top}" width="${fr.pw}" height="${fr.ph}"/></clipPath></defs>`,
		title,
		showGrid ? renderGrid(fr, t, xt.values, yt.values) : '',
		renderGuides(fr, t, guides.x, guides.y),
		`<g clip-path="url(#${clip})">${under.join('')}</g>`,
		renderAxes(spec, fr, t, xt, yt, names, guides, ids),
		`<g clip-path="url(#${clip})">${curves.join('')}</g>`,
		options.hidePoints ? '' : renderUserPoints(spec, fr, t, accent),
		showLegend ? renderLegend(legend, fr.left + 10, fr.top + 10, t) : '',
		'</svg>',
	].join('');
}

