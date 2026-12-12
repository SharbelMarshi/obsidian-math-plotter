/* ── Colour cube ─────────────────────────────────────────────────────────────
   A scalar field v = f(x, y, z), or a table of 3D data, painted on the three
   faces of its box that face the camera, with a colour bar beside it (the
   MATLAB `slice` / `surf`-on-a-box look). Each face is a raster image mapped
   onto its parallelogram by an affine transform; the orthographic camera keeps
   that mapping exact, so the faces stay smooth at any zoom.
   ───────────────────────────────────────────────────────────────────────── */

import { labelToSvgMarkup } from '../math/latex';
import { resolveGraphRotation, type GraphSpec } from '../spec/graphSpec';
import { ensureGraphSize } from '../spec/graphSize';
import { resolveAxisLineWidth, resolveLabelFontSize } from '../spec/renderStyleConfig';
import type { GraphThemeColors } from '../ui/graphThemeColors';
import { fieldDataFor } from './fieldData';
import { parseNumber, realFunction, type PlotLayer, type PlotModel } from './model';
import { projectNormalized, viewBasis, type ScreenFit, type Vec3 } from './projection';
import type { RenderOptions } from './render2d';
import { svgFontStyle } from './svgFonts';
import {
	MATH_FONT,
	TICK_FONT,
	colormapRgb,
	esc,
	f2,
	formatTick,
	niceStep,
	plotTheme,
	rgbString,
	rgbaToDataUrl,
	ticksFor,
} from './svgUtil';

const PRESET_SIZE: Record<string, [number, number]> = {
	small: [480, 380],
	medium: [580, 450],
	large: [680, 520],
	fullWidth: [800, 580],
};

/** Half-height of the normalised box: 1 draws a cube, like the reference figures. */
const Z_HALF = 1;

type Range = [number, number];

function userRange(range: [string, string] | undefined): Range | null {
	const a = parseNumber(range?.[0]);
	const b = parseNumber(range?.[1]);
	if (a === null || b === null || a === b) {
		return null;
	}
	return a < b ? [a, b] : [b, a];
}

interface FieldSource {
	sample: (x: number, y: number, z: number) => number;
	box: { x: Range; y: Range; z: Range };
	names: [string, string, string];
	valueName: string;
}

function fieldSource(spec: GraphSpec, model: PlotModel, layer: PlotLayer, inPanel: boolean): FieldSource {
	const ranges = spec.ranges ?? {};
	if (layer.fieldData) {
		const data = fieldDataFor(layer.fieldData);
		if (!data) {
			throw new Error('Loading the data file…');
		}
		if ('error' in data) {
			throw new Error(data.error);
		}
		// Next to other panels the graph's ranges belong to them, so data keeps its own extent.
		const own = (range: [string, string] | undefined) => (inPanel ? null : userRange(range));
		return {
			sample: data.sample,
			box: {
				x: own(ranges.x) ?? data.bounds.x,
				y: own(ranges.y) ?? data.bounds.y,
				z: own(ranges.z) ?? data.bounds.z,
			},
			names: data.axisNames,
			valueName: data.valueName || layer.analysis.fnName || '',
		};
	}
	const a = layer.analysis;
	if (!a.body) {
		throw new Error('This colour cube has no formula.');
	}
	const f = realFunction(a.body, a.vars, model.scope);
	const [vx, vy, vz] = a.vars;
	return {
		sample: (x, y, z) => f(x, y, z),
		box: {
			x: userRange(ranges.x) ?? [-5, 5],
			y: userRange(ranges.y) ?? [-5, 5],
			z: userRange(ranges.z) ?? [-5, 5],
		},
		names: [vx ?? 'x', vy ?? 'y', vz ?? 'z'],
		valueName: a.fnName ?? '',
	};
}

/** Fitted colour range: the 0.5–99.5 % quantiles, so a few spikes don't wash out the rest. */
function valueRange(values: number[]): Range {
	const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (finite.length === 0) {
		return [0, 1];
	}
	const q = (p: number) => finite[Math.min(finite.length - 1, Math.max(0, Math.round((finite.length - 1) * p)))];
	const lo = q(0.005);
	const hi = q(0.995);
	return hi - lo > 1e-12 ? [lo, hi] : [lo - 1, hi + 1];
}

/** Greek names and simple subscripts read better as math in labels. */
function mathName(name: string): string {
	const trimmed = name.trim();
	if (!trimmed || trimmed.includes('$')) {
		return trimmed;
	}
	return /^[A-Za-z]+(_\w+)?$/.test(trimmed) ? `$${trimmed.replace(/_(\w{2,})/, '_{$1}')}$` : trimmed;
}

export function renderFieldCube(spec: GraphSpec, model: PlotModel, theme: GraphThemeColors, options: RenderOptions = {}): string {
	const layer = model.layers.find(l => l.analysis.kind === 'field3d');
	if (!layer) {
		throw new Error('Nothing to draw.');
	}
	const source = fieldSource(spec, model, layer, Boolean(options.panelScale));
	const t = plotTheme(theme);
	const ids = options.idPrefix ?? 'mg';
	const size = ensureGraphSize(spec);
	const [W0, H0] = PRESET_SIZE[size.preset] ?? PRESET_SIZE.large;
	const panel = options.panelScale ?? { w: 1, h: 1 };
	const W = Math.round(W0 * panel.w);
	const H = Math.round(H0 * Math.max(panel.h, Math.min(panel.w, 0.8)));
	const hasTitle = Boolean(spec.title?.trim()) && !options.hideTitle;
	const top = hasTitle ? 34 : 8;
	const fontSize = resolveLabelFontSize(spec);
	const tickFont = Math.max(10, fontSize * 0.78);
	const bar = spec.style?.colorbar ?? {};
	const colorbarW = Math.round(Math.max(70, 96 * Math.min(1, panel.w + 0.25)));

	const { x: X, y: Y, z: Z } = source.box;
	const rotation = resolveGraphRotation(spec);
	const basis = viewBasis(rotation);
	const plotW = W - colorbarW;
	const plotH = H - top - 10;
	const radius = Math.sqrt(2 + Z_HALF * Z_HALF);
	const fit: ScreenFit = { cx: plotW / 2 + 6, cy: top + plotH / 2, scale: Math.min(plotW * 0.8, plotH * 0.92) / (2 * radius) };
	const P = (p: Vec3) => projectNormalized(p, basis, fit);
	const world = (p: Vec3): Vec3 => [
		X[0] + ((p[0] + 1) / 2) * (X[1] - X[0]),
		Y[0] + ((p[1] + 1) / 2) * (Y[1] - Y[0]),
		Z[0] + ((p[2] / Z_HALF + 1) / 2) * (Z[1] - Z[0]),
	];

	// The three faces turned towards the camera.
	const sx = basis.toward[0] >= 0 ? 1 : -1;
	const sy = basis.toward[1] >= 0 ? 1 : -1;
	const sz = basis.toward[2] >= 0 ? Z_HALF : -Z_HALF;
	const bottom = -sz;
	// Each face: origin corner and the two edge vectors spanning it (normalised coordinates).
	const faces: Array<{ o: Vec3; u: Vec3; v: Vec3 }> = [
		{ o: [sx, -1, Z_HALF], u: [0, 2, 0], v: [0, 0, -2 * Z_HALF] },
		{ o: [-1, sy, Z_HALF], u: [2, 0, 0], v: [0, 0, -2 * Z_HALF] },
		{ o: [-1, -1, sz], u: [2, 0, 0], v: [0, 2, 0] },
	];
	const res = layer.fieldData ? 160 : 128;
	const sampled = faces.map(face => {
		const values = new Float64Array(res * res);
		for (let j = 0; j < res; j++) {
			const fv = (j + 0.5) / res;
			for (let i = 0; i < res; i++) {
				const fu = (i + 0.5) / res;
				const p: Vec3 = [
					face.o[0] + face.u[0] * fu + face.v[0] * fv,
					face.o[1] + face.u[1] * fu + face.v[1] * fv,
					face.o[2] + face.u[2] * fu + face.v[2] * fv,
				];
				const w = world(p);
				let value: number;
				try {
					value = source.sample(w[0], w[1], w[2]);
				} catch {
					value = Number.NaN;
				}
				values[j * res + i] = value;
			}
		}
		return values;
	});

	const fitted = valueRange(sampled.flatMap(values => Array.from(values)));
	const cmin = parseNumber(bar.min) ?? fitted[0];
	const cmax = parseNumber(bar.max) ?? fitted[1];
	const [lo, hi] = cmin < cmax ? [cmin, cmax] : cmin > cmax ? [cmax, cmin] : [cmin - 1, cmin + 1];
	const cmap = bar.colormap ?? 'jet';
	const blank = t.isDark ? [60, 60, 60] : [235, 235, 235];

	const faceSvg = faces.map((face, index) => {
		const values = sampled[index];
		const rgba = new Uint8ClampedArray(res * res * 4);
		for (let k = 0; k < values.length; k++) {
			const value = values[k];
			const rgb = Number.isFinite(value) ? colormapRgb(cmap, (value - lo) / (hi - lo)) : blank;
			rgba[k * 4] = rgb[0];
			rgba[k * 4 + 1] = rgb[1];
			rgba[k * 4 + 2] = rgb[2];
			rgba[k * 4 + 3] = 255;
		}
		const o = P(face.o);
		const a = P([face.o[0] + face.u[0], face.o[1] + face.u[1], face.o[2] + face.u[2]]);
		const b = P([face.o[0] + face.v[0], face.o[1] + face.v[1], face.o[2] + face.v[2]]);
		const matrix = [a.x - o.x, a.y - o.y, b.x - o.x, b.y - o.y, o.x, o.y].map(f2).join(' ');
		return `<image href="${rgbaToDataUrl(res, res, rgba)}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" transform="matrix(${matrix})"/>`;
	}).join('');

	// Outline of the visible faces.
	const edgeW = Math.max(0.8, resolveAxisLineWidth(spec) * 0.75);
	const outline = faces.map(face => {
		const corners: Vec3[] = [
			face.o,
			[face.o[0] + face.u[0], face.o[1] + face.u[1], face.o[2] + face.u[2]],
			[face.o[0] + face.u[0] + face.v[0], face.o[1] + face.u[1] + face.v[1], face.o[2] + face.u[2] + face.v[2]],
			[face.o[0] + face.v[0], face.o[1] + face.v[1], face.o[2] + face.v[2]],
		];
		return corners.map((c, i) => {
			const s = P(c);
			return `${i === 0 ? 'M' : 'L'}${f2(s.x)},${f2(s.y)}`;
		}).join('') + 'Z';
	}).join('');

	/* ── Ticks and axis names on the front edges ─────────────────────── */
	const front: string[] = [];
	const centre = P([0, 0, 0]);
	const outward = (p: Vec3) => {
		const s = P(p);
		const dx = s.x - centre.x;
		const dy = s.y - centre.y;
		const len = Math.hypot(dx, dy) || 1;
		return { s, ux: dx / len, uy: dy / len };
	};
	const tickMarks: string[] = [];
	const tickAt = (p: Vec3, text: string) => {
		const { s, ux, uy } = outward(p);
		tickMarks.push(`M${f2(s.x)},${f2(s.y)}L${f2(s.x + ux * 4)},${f2(s.y + uy * 4)}`);
		const x = s.x + ux * 15;
		const y = s.y + uy * 15;
		const anchor = Math.abs(ux) < 0.35 ? 'middle' : ux > 0 ? 'start' : 'end';
		front.push(`<text x="${f2(x)}" y="${f2(y)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="${f2(tickFont)}" font-family="${TICK_FONT}" fill="${t.text}">${esc(text)}</text>`);
	};
	// Beside other panels the axis labels belong to them; a data cube names its axes from the file.
	const labels = options.panelScale && layer.fieldData ? {} : spec.labels ?? {};
	const nameOf = (raw: string | undefined, stock: string, fallback: string) => {
		const value = raw?.trim() ?? '';
		return !value || value === stock ? mathName(fallback) : value;
	};
	const xName = nameOf(labels.x, 'x', source.names[0]);
	const yName = nameOf(labels.y, 'y', source.names[1]);
	const zName = nameOf(labels.z, 'z', source.names[2]);
	const axisName = (p: Vec3, label: string, extra: number) => {
		const { s, ux, uy } = outward(p);
		return `<text class="mathgraph-axis-label" x="${f2(s.x + ux * extra)}" y="${f2(s.y + uy * extra)}" text-anchor="middle" dominant-baseline="middle" font-size="${fontSize}" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(label, fontSize)}</text>`;
	};

	const xStep = niceStep(X[1] - X[0], 4);
	const yStep = niceStep(Y[1] - Y[0], 4);
	const zStep = niceStep(Z[1] - Z[0], 4);
	const nx = (x: number) => ((x - X[0]) / (X[1] - X[0])) * 2 - 1;
	const ny = (y: number) => ((y - Y[0]) / (Y[1] - Y[0])) * 2 - 1;
	const nz = (z: number) => (((z - Z[0]) / (Z[1] - Z[0])) * 2 - 1) * Z_HALF;
	// z on the visible vertical edge furthest left.
	const verticals: Array<[number, number]> = [[sx, -sy], [-sx, sy]];
	const zEdge = verticals.reduce((best, v) => (P([v[0], v[1], 0]).x < P([best[0], best[1], 0]).x ? v : best));
	// x runs along the bottom edge of the y-face, y along the bottom edge of the x-face.
	// Corner ticks are left out: the near corner is shared, the far one meets the z labels.
	const atCorner = (a: number, b: number, edgeA: number, edgeB: number) => Math.abs(a - edgeA) < 0.08 && b === edgeB;
	for (const x of ticksFor(X[0], X[1], xStep)) {
		if (Math.abs(nx(x) - sx) > 0.08 && !atCorner(nx(x), sy, zEdge[0], zEdge[1])) {
			tickAt([nx(x), sy, bottom], formatTick(x, xStep));
		}
	}
	for (const y of ticksFor(Y[0], Y[1], yStep)) {
		if (Math.abs(ny(y) - sy) > 0.08 && !atCorner(ny(y), sx, zEdge[1], zEdge[0])) {
			tickAt([sx, ny(y), bottom], formatTick(y, yStep));
		}
	}
	front.push(axisName([0, sy, bottom], xName, 40));
	front.push(axisName([sx, 0, bottom], yName, 40));

	let zLabelX = Infinity;
	for (const z of ticksFor(Z[0], Z[1], zStep)) {
		const s = P([zEdge[0], zEdge[1], nz(z)]);
		tickMarks.push(`M${f2(s.x)},${f2(s.y)}L${f2(s.x - 4)},${f2(s.y)}`);
		const text = formatTick(z, zStep);
		front.push(`<text x="${f2(s.x - 7)}" y="${f2(s.y)}" text-anchor="end" dominant-baseline="middle" font-size="${f2(tickFont)}" font-family="${TICK_FONT}" fill="${t.text}">${esc(text)}</text>`);
		zLabelX = Math.min(zLabelX, s.x - 7 - text.length * tickFont * 0.55);
	}
	{
		const mid = P([zEdge[0], zEdge[1], 0]);
		const x = (Number.isFinite(zLabelX) ? zLabelX : mid.x) - fontSize * 0.9;
		front.push(`<text class="mathgraph-axis-label" x="${f2(x)}" y="${f2(mid.y)}" text-anchor="middle" dominant-baseline="middle" font-size="${fontSize}" font-family="${MATH_FONT}" fill="${t.text}" transform="rotate(-90 ${f2(x)} ${f2(mid.y)})">${labelToSvgMarkup(zName, fontSize)}</text>`);
	}

	/* ── Colour bar ──────────────────────────────────────────────────── */
	const barX = plotW + 6;
	const barW = 14;
	const barTop = top + plotH * 0.14;
	const barH = plotH * 0.66;
	const stops = Array.from({ length: 17 }, (_, i) => {
		const u = i / 16;
		return `<stop offset="${f2(u)}" stop-color="${rgbString(colormapRgb(cmap, u))}"/>`;
	}).join('');
	const cStep = niceStep(hi - lo, 5);
	const barParts: string[] = [
		`<rect x="${f2(barX)}" y="${f2(barTop)}" width="${barW}" height="${f2(barH)}" fill="url(#${ids}-cbar)" stroke="${t.axis}" stroke-width="0.8"/>`,
	];
	let widest = 0;
	for (const v of ticksFor(lo, hi, cStep)) {
		const y = barTop + barH * (1 - (v - lo) / (hi - lo));
		const text = formatTick(v, cStep).replace(/^-/, '−');
		widest = Math.max(widest, text.length * tickFont * 0.55);
		barParts.push(`<path d="M${f2(barX + barW - 3)},${f2(y)}H${f2(barX + barW)}M${f2(barX)},${f2(y)}H${f2(barX + 3)}" stroke="${t.axis}" stroke-width="0.8"/>`);
		barParts.push(`<text x="${f2(barX + barW + 5)}" y="${f2(y)}" dominant-baseline="middle" font-size="${f2(tickFont)}" font-family="${TICK_FONT}" fill="${t.text}">${esc(text)}</text>`);
	}
	const barLabel = bar.label?.trim() || mathName(source.valueName);
	if (barLabel) {
		const x = barX + barW + 5 + widest + fontSize * 0.85;
		const y = barTop + barH / 2;
		barParts.push(`<text class="mathgraph-axis-label" x="${f2(x)}" y="${f2(y)}" text-anchor="middle" dominant-baseline="middle" font-size="${fontSize}" font-family="${MATH_FONT}" fill="${t.text}" transform="rotate(-90 ${f2(x)} ${f2(y)})">${labelToSvgMarkup(barLabel, fontSize)}</text>`);
	}

	const title = hasTitle
		? `<text x="${W / 2}" y="22" text-anchor="middle" font-size="${fontSize + 1}" font-weight="600" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(spec.title?.trim() ?? '', fontSize + 1)}</text>`
		: '';
	// Same calibration as other 3D graphs, so dragging rotates the cube.
	const calibration = [X[0], X[1], Y[0], Y[1], Z[0], Z[1], rotation.azimuth, rotation.elevation, fit.cx, fit.cy, fit.scale, Z_HALF]
		.map(v => Number.parseFloat(v.toPrecision(10))).join(',');

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-mg-3d="${calibration}">`,
		`<defs>${options.skipFonts ? '' : svgFontStyle()}<linearGradient id="${ids}-cbar" x1="0" y1="1" x2="0" y2="0">${stops}</linearGradient></defs>`,
		title,
		faceSvg,
		`<path d="${outline}" fill="none" stroke="${t.axis}" stroke-width="${f2(edgeW)}" stroke-linejoin="round"/>`,
		`<path d="${tickMarks.join('')}" stroke="${t.axis}" stroke-width="0.8" fill="none"/>`,
		front.join(''),
		barParts.join(''),
		'</svg>',
	].join('');
}
