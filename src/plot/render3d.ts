/* ── 3D renderer ─────────────────────────────────────────────────────────────
   Shaded surfaces with depth sorting (painter's algorithm), hidden-line
   wireframes, parametric space curves, a matplotlib-style axis box with tick
   labels on the front edges, and user points with drop lines.
   ───────────────────────────────────────────────────────────────────────── */

import { labelToSvgMarkup, toSvgMarkup } from '../math/latex';
import type { Node } from '../math/parser';
import { resolveGraphPointCoordinates } from '../spec/graphPointResolution';
import { resolveColormap, resolveSurfaceStyle } from '../spec/graphPlotStyle';
import { resolveGraphRotation, type GraphSpec } from '../spec/graphSpec';
import { ensureGraphSize } from '../spec/graphSize';
import type { GraphThemeColors } from '../ui/graphThemeColors';
import { resolveAxisLineWidth, resolveLabelFontSize } from '../spec/renderStyleConfig';
import { cAbs, cArg } from '../math/complex';
import { complexFunction, parseNumber, realFunction, type PlotModel } from './model';
import { fitImplicitBox, polygonizeImplicit, type Box3, type Fn3 } from './implicit3d';
import { svgFontStyle } from './svgFonts';
import { renderFieldCube } from './fieldCube';
import { dot, projectNormalized, viewBasis, type ScreenFit, type Vec3 } from './projection';
import { layerColor, renderLegend, type RenderOptions } from './render2d';
import {
	MATH_FONT,
	TICK_FONT,
	colormapRgb,
	esc,
	f1,
	f2,
	formatTick,
	hslToRgb,
	niceStep,
	parseColor,
	plotTheme,
	rgbString,
	ticksFor,
} from './svgUtil';

const Z_SCALE = 0.78;

const PRESET_SIZE: Record<string, [number, number]> = {
	small: [480, 360],
	medium: [580, 430],
	large: [680, 500],
	fullWidth: [800, 560],
};

function userRange(range: [string, string] | undefined): [number, number] | null {
	const a = parseNumber(range?.[0]);
	const b = parseNumber(range?.[1]);
	if (a === null || b === null || a === b) {
		return null;
	}
	return a < b ? [a, b] : [b, a];
}

interface Grid {
	n: number;
	m: number;
	xs: number[];
	ys: number[];
	z: Float64Array;
}

function robust(values: number[]): [number, number] | null {
	const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (finite.length === 0) {
		return null;
	}
	const q = (p: number) => finite[Math.min(finite.length - 1, Math.max(0, Math.round((finite.length - 1) * p)))];
	let lo = q(0.01);
	let hi = q(0.99);
	const band = hi - lo || 1;
	if (finite[0] >= lo - band * 0.5) {
		lo = finite[0];
	}
	if (finite[finite.length - 1] <= hi + band * 0.5) {
		hi = finite[finite.length - 1];
	}
	if (hi - lo < 1e-9) {
		return [lo - 1, hi + 1];
	}
	return [lo, hi];
}

export function render3DGraph(spec: GraphSpec, model: PlotModel, theme: GraphThemeColors, options: RenderOptions = {}): string {
	if (model.layers.some(layer => layer.analysis.kind === 'field3d')) {
		return renderFieldCube(spec, model, theme, options);
	}
	const t = plotTheme(theme);
	const size = ensureGraphSize(spec);
	const [W0, H0] = PRESET_SIZE[size.preset] ?? PRESET_SIZE.large;
	const panel = options.panelScale ?? { w: 1, h: 1 };
	const W = Math.round(W0 * panel.w);
	const H = Math.round(H0 * Math.max(panel.h, Math.min(panel.w, 0.75)));
	const hasTitle = Boolean(spec.title?.trim()) && !options.hideTitle;
	const top = hasTitle ? 34 : 6;

	const samples = Math.round(Math.min(72, Math.max(16, spec.samplesY ?? spec.samples ?? 44)));
	const xUser = userRange(spec.ranges?.x);
	const yUser = userRange(model.yRange ?? spec.ranges?.y);
	const zUser = userRange(spec.ranges?.z);
	const kinds = model.layers.map(layer => layer.analysis.kind);
	// Each complex surface carries its own view; axis names follow the first one.
	const complexView = model.layers.find(layer => layer.analysis.kind === 'complexSurface')?.complexView ?? 'modulus';

	// Implicit surfaces alone choose their own box (a sphere of radius 3 is framed around it).
	let implicitBox: Box3 | null = null;
	if (kinds.length > 0 && kinds.every(kind => kind === 'implicit3d')) {
		for (const layer of model.layers) {
			try {
				const F = realFunction(layer.analysis.implicitF as Node, ['x', 'y', 'z'], model.scope) as Fn3;
				const box = fitImplicitBox(F);
				implicitBox = implicitBox
					? {
						x: [Math.min(implicitBox.x[0], box.x[0]), Math.max(implicitBox.x[1], box.x[1])],
						y: [Math.min(implicitBox.y[0], box.y[0]), Math.max(implicitBox.y[1], box.y[1])],
						z: [Math.min(implicitBox.z[0], box.z[0]), Math.max(implicitBox.z[1], box.z[1])],
					}
					: box;
			} catch {
				// reported by the builder
			}
		}
	}
	const defaultPlane: [number, number] = kinds.length > 0 && kinds.every(kind => kind === 'complexSurface') ? [-2, 2] : [-5, 5];

	// Sample every layer first so ranges can be fitted.
	const surfaces: Array<{ grid: Grid; color: string; position: number }> = [];
	const curves: Array<{ pts: Vec3[]; color: string }> = [];
	const legend: Array<{ color: string; markup: string }> = [];
	const curveXs: number[] = [];
	const curveYs: number[] = [];
	const zValues: number[] = [];
	const xr: [number, number] = xUser ?? implicitBox?.x ?? defaultPlane;
	const yr: [number, number] = yUser ?? implicitBox?.y ?? defaultPlane;
	const complexSurfaces: Array<{ grid: Grid; hue: Float64Array }> = [];
	const implicitLayers: Array<{ F: Fn3; color: string }> = [];

	model.layers.forEach((layer, position) => {
		const a = layer.analysis;
		const color = layerColor(layer, position, t.isDark);
		legend.push({ color, markup: toSvgMarkup(a.ast, 14) });
		try {
			if (a.kind === 'surface' && a.body) {
				const f = realFunction(a.body, a.vars, model.scope);
				const xs = Array.from({ length: samples }, (_, i) => xr[0] + ((xr[1] - xr[0]) * i) / (samples - 1));
				const ys = Array.from({ length: samples }, (_, j) => yr[0] + ((yr[1] - yr[0]) * j) / (samples - 1));
				const z = new Float64Array(samples * samples);
				for (let j = 0; j < samples; j++) {
					for (let i = 0; i < samples; i++) {
						const v = f(xs[i], ys[j]);
						z[j * samples + i] = v;
						if (Number.isFinite(v)) {
							zValues.push(v);
						}
					}
				}
				surfaces.push({ grid: { n: samples, m: samples, xs, ys, z }, color, position });
			} else if (a.kind === 'complexSurface' && a.body) {
				// Height = |f| (or Re f / Im f) over the complex plane; colour = arg f.
				const f = complexFunction(a.body, a.vars, model.scope);
				const view = layer.complexView ?? 'modulus';
				const n = Math.round(Math.min(80, Math.max(24, (spec.samplesY ?? spec.samples ?? 56) * 1.25)));
				const xs = Array.from({ length: n }, (_, i) => xr[0] + ((xr[1] - xr[0]) * i) / (n - 1));
				const ys = Array.from({ length: n }, (_, j) => yr[0] + ((yr[1] - yr[0]) * j) / (n - 1));
				const z = new Float64Array(n * n);
				const hue = new Float64Array(n * n);
				for (let j = 0; j < n; j++) {
					for (let i = 0; i < n; i++) {
						const w = f({ re: xs[i], im: ys[j] });
						const h = view === 're' ? w.re : view === 'im' ? w.im : cAbs(w);
						z[j * n + i] = h;
						hue[j * n + i] = cArg(w);
						if (Number.isFinite(h)) {
							zValues.push(h);
						}
					}
				}
				complexSurfaces.push({ grid: { n, m: n, xs, ys, z }, hue });
			} else if (a.kind === 'implicit3d' && a.implicitF) {
				implicitLayers.push({ F: realFunction(a.implicitF, ['x', 'y', 'z'], model.scope) as Fn3, color });
			} else if (a.kind === 'parametric3d' && a.components) {
				const tr = userRange(spec.ranges?.t) ?? [0, 2 * Math.PI];
				const fx = realFunction(a.components[0], a.vars, model.scope);
				const fy = realFunction(a.components[1], a.vars, model.scope);
				const fz = realFunction(a.components[2], a.vars, model.scope);
				const count = Math.max(600, spec.samples ?? 0);
				const pts: Vec3[] = [];
				for (let i = 0; i <= count; i++) {
					const tv = tr[0] + ((tr[1] - tr[0]) * i) / count;
					const p: Vec3 = [fx(tv), fy(tv), fz(tv)];
					pts.push(p);
					if (p.every(Number.isFinite)) {
						curveXs.push(p[0]);
						curveYs.push(p[1]);
						zValues.push(p[2]);
					}
				}
				curves.push({ pts, color });
			}
		} catch {
			// skipped — the builder reports the error
		}
	});

	const pad = (r: [number, number]): [number, number] => {
		const s = (r[1] - r[0]) * 0.05 || 1;
		return [r[0] - s, r[1] + s];
	};
	const onlyCurves = surfaces.length === 0 && curves.length > 0;
	const X: [number, number] = xUser ?? (onlyCurves && curveXs.length ? pad([Math.min(...curveXs), Math.max(...curveXs)]) : xr);
	const Y: [number, number] = yUser ?? (onlyCurves && curveYs.length ? pad([Math.min(...curveYs), Math.max(...curveYs)]) : yr);
	let zAuto = robust(zValues);
	if (zAuto && complexView === 'modulus' && complexSurfaces.length > 0) {
		zAuto = [0, Math.max(zAuto[1], 1e-6)];
	}
	const Z: [number, number] = zUser ?? implicitBox?.z ?? (implicitLayers.length > 0 && !zAuto ? [-5, 5] : null) ?? zAuto ?? [-1, 1];

	const norm = (x: number, y: number, z: number): Vec3 => [
		((x - X[0]) / (X[1] - X[0])) * 2 - 1,
		((y - Y[0]) / (Y[1] - Y[0])) * 2 - 1,
		(((z - Z[0]) / (Z[1] - Z[0])) * 2 - 1) * Z_SCALE,
	];

	const rotation = resolveGraphRotation(spec);
	const basis = viewBasis(rotation);
	const radius = Math.sqrt(2 + Z_SCALE * Z_SCALE);
	const plotH = H - top - 8;
	const fit: ScreenFit = { cx: W / 2, cy: top + plotH / 2, scale: (Math.min(W * 0.86, plotH * 1.05) / (2 * radius)) };
	const P = (p: Vec3) => projectNormalized(p, basis, fit);

	/* ── Box panes, grid and edges ───────────────────────────────────── */
	const sxSide = basis.toward[0] >= 0 ? 1 : -1; // camera side in x
	const sySide = basis.toward[1] >= 0 ? 1 : -1;
	const floorZ = basis.toward[2] >= 0 ? -Z_SCALE : Z_SCALE;
	const xStep = niceStep(X[1] - X[0], 5);
	const yStep = niceStep(Y[1] - Y[0], 5);
	const zStep = niceStep(Z[1] - Z[0], 4);
	const xTicks = ticksFor(X[0], X[1], xStep);
	const yTicks = ticksFor(Y[0], Y[1], yStep);
	const zTicks = ticksFor(Z[0], Z[1], zStep);
	const nx = (x: number) => ((x - X[0]) / (X[1] - X[0])) * 2 - 1;
	const ny = (y: number) => ((y - Y[0]) / (Y[1] - Y[0])) * 2 - 1;
	const nz = (z: number) => ((((z - Z[0]) / (Z[1] - Z[0])) * 2) - 1) * Z_SCALE;

	const poly = (pts: Vec3[]) => pts.map((p, i) => {
		const s = P(p);
		return `${i === 0 ? 'M' : 'L'}${f2(s.x)},${f2(s.y)}`;
	}).join('') + 'Z';
	const seg = (a: Vec3, b: Vec3) => {
		const p = P(a);
		const q = P(b);
		return `M${f2(p.x)},${f2(p.y)}L${f2(q.x)},${f2(q.y)}`;
	};

	const back: string[] = [];
	const paneFill = t.isDark ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.025)';
	const backX = -sxSide;
	const backY = -sySide;
	back.push(`<path d="${poly([[-1, -1, floorZ], [1, -1, floorZ], [1, 1, floorZ], [-1, 1, floorZ]])}${poly([[backX, -1, -Z_SCALE], [backX, 1, -Z_SCALE], [backX, 1, Z_SCALE], [backX, -1, Z_SCALE]])}${poly([[-1, backY, -Z_SCALE], [1, backY, -Z_SCALE], [1, backY, Z_SCALE], [-1, backY, Z_SCALE]])}" fill="${paneFill}" stroke="none"/>`);
	const gridLines: string[] = [];
	for (const x of xTicks) {
		gridLines.push(seg([nx(x), -1, floorZ], [nx(x), 1, floorZ]), seg([nx(x), backY, -Z_SCALE], [nx(x), backY, Z_SCALE]));
	}
	for (const y of yTicks) {
		gridLines.push(seg([-1, ny(y), floorZ], [1, ny(y), floorZ]), seg([backX, ny(y), -Z_SCALE], [backX, ny(y), Z_SCALE]));
	}
	for (const z of zTicks) {
		gridLines.push(seg([backX, -1, nz(z)], [backX, 1, nz(z)]), seg([-1, backY, nz(z)], [1, backY, nz(z)]));
	}
	back.push(`<path d="${gridLines.join('')}" stroke="${t.gridMajor}" stroke-width="1" fill="none"/>`);
	const edgeW = resolveAxisLineWidth(spec) * 0.8;
	back.push(`<path d="${seg([backX, backY, -Z_SCALE], [backX, backY, Z_SCALE])}${seg([backX, backY, floorZ], [-backX, backY, floorZ])}${seg([backX, backY, floorZ], [backX, -backY, floorZ])}" stroke="${t.muted}" stroke-opacity="0.6" stroke-width="${edgeW}" fill="none"/>`);

	/* ── Surfaces ────────────────────────────────────────────────────── */
	const style = resolveSurfaceStyle(spec);
	const cmap = resolveColormap(spec);
	const light: Vec3 = (() => {
		const l: Vec3 = [
			basis.toward[0] * 0.6 + basis.up[0] * 0.6 - basis.right[0] * 0.3,
			basis.toward[1] * 0.6 + basis.up[1] * 0.6 - basis.right[1] * 0.3,
			basis.toward[2] * 0.6 + basis.up[2] * 0.6 - basis.right[2] * 0.3,
		];
		const len = Math.hypot(...l) || 1;
		return [l[0] / len, l[1] / len, l[2] / len];
	})();

	// Wireframes: lines coloured by height (like pgfplots `mesh`) or in the line colour,
	// with hidden lines removed (filled with the background) or see-through.
	const wireByHeight = spec.style?.wireColoring !== 'single';
	const wireFill = spec.style?.seeThrough ? 'none' : t.halo;
	const wireMap = cmap === 'heat' ? 'heatLines' : cmap;
	const wireStroke = (lineColor: string, z: number): string =>
		wireByHeight ? rgbString(colormapRgb(wireMap, (z - Z[0]) / (Z[1] - Z[0] || 1))) : lineColor;

	interface Quad { depth: number; d: string; fill: string; stroke: string; sw: number }
	const quads: Quad[] = [];
	for (const surface of surfaces) {
		const { grid, color } = surface;
		const base = parseColor(color) ?? [45, 112, 179];
		const zClampLo = Z[0] - (Z[1] - Z[0]) * 0.001;
		const zClampHi = Z[1] + (Z[1] - Z[0]) * 0.001;
		for (let j = 0; j < grid.m - 1; j++) {
			for (let i = 0; i < grid.n - 1; i++) {
				const idx = [j * grid.n + i, j * grid.n + i + 1, (j + 1) * grid.n + i + 1, (j + 1) * grid.n + i];
				const zs = idx.map(k => grid.z[k]);
				if (zs.some(z => !Number.isFinite(z))) {
					continue;
				}
				if (zs.every(z => z > zClampHi) || zs.every(z => z < zClampLo)) {
					continue;
				}
				const cz = zs.map(z => Math.min(zClampHi, Math.max(zClampLo, z)));
				const corners: Vec3[] = [
					norm(grid.xs[i], grid.ys[j], cz[0]),
					norm(grid.xs[i + 1], grid.ys[j], cz[1]),
					norm(grid.xs[i + 1], grid.ys[j + 1], cz[2]),
					norm(grid.xs[i], grid.ys[j + 1], cz[3]),
				];
				const proj = corners.map(P);
				const depth = (proj[0].depth + proj[1].depth + proj[2].depth + proj[3].depth) / 4;
				const d = `M${f2(proj[0].x)},${f2(proj[0].y)}L${f2(proj[1].x)},${f2(proj[1].y)}L${f2(proj[2].x)},${f2(proj[2].y)}L${f2(proj[3].x)},${f2(proj[3].y)}Z`;
				// Normal from the diagonals.
				const a: Vec3 = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
				const b: Vec3 = [corners[3][0] - corners[1][0], corners[3][1] - corners[1][1], corners[3][2] - corners[1][2]];
				const n: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
				const nl = Math.hypot(...n) || 1;
				const shade = 0.6 + 0.4 * Math.abs(dot(n, light) / nl);
				const avgZ = (cz[0] + cz[1] + cz[2] + cz[3]) / 4;
				if (style === 'wireframe') {
					quads.push({ depth, d, fill: wireFill, stroke: wireStroke(color, avgZ), sw: 0.9 });
				} else if (style === 'solid') {
					const fill = rgbString(base, shade * 1.05);
					quads.push({ depth, d, fill, stroke: fill, sw: 0.5 });
				} else {
					const rgb = colormapRgb(cmap, (avgZ - Z[0]) / (Z[1] - Z[0] || 1));
					const fill = rgbString(rgb, shade);
					quads.push({ depth, d, fill, stroke: rgbString(rgb, shade * 0.86), sw: 0.4 });
				}
			}
		}
	}
	const pushFace = (corners: Vec3[], color: (shade: number, height: number) => { fill: string; stroke: string; sw: number }) => {
		const proj = corners.map(P);
		let depth = 0;
		let d = '';
		proj.forEach((p, k) => {
			depth += p.depth;
			d += `${k === 0 ? 'M' : 'L'}${f1(p.x)},${f1(p.y)}`;
		});
		const a: Vec3 = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
		const last = corners[corners.length - 1];
		const b: Vec3 = [last[0] - corners[1][0], last[1] - corners[1][1], last[2] - corners[1][2]];
		const nrm: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
		const nl = Math.hypot(...nrm) || 1;
		const shade = 0.58 + 0.42 * Math.abs(dot(nrm, light) / nl);
		const height = corners.reduce((sum, c) => sum + c[2], 0) / corners.length;
		quads.push({ depth: depth / corners.length, d: `${d}Z`, ...color(shade, height) });
	};

	// Complex surfaces: hue follows arg f (red = positive real), shaded by the light.
	for (const { grid, hue } of complexSurfaces) {
		const zLo = Z[0] - (Z[1] - Z[0]) * 0.001;
		const zHi = Z[1] + (Z[1] - Z[0]) * 0.001;
		for (let j = 0; j < grid.m - 1; j++) {
			for (let i = 0; i < grid.n - 1; i++) {
				const idx = [j * grid.n + i, j * grid.n + i + 1, (j + 1) * grid.n + i + 1, (j + 1) * grid.n + i];
				const zs = idx.map(k => grid.z[k]);
				if (zs.some(v => !Number.isFinite(v)) || zs.every(v => v > zHi) || zs.every(v => v < zLo)) {
					continue;
				}
				const cz = zs.map(v => Math.min(zHi, Math.max(zLo, v)));
				const corners: Vec3[] = [
					norm(grid.xs[i], grid.ys[j], cz[0]),
					norm(grid.xs[i + 1], grid.ys[j], cz[1]),
					norm(grid.xs[i + 1], grid.ys[j + 1], cz[2]),
					norm(grid.xs[i], grid.ys[j + 1], cz[3]),
				];
				// Average the phase on the unit circle so the −π/π seam does not average to 0.
				let sx = 0;
				let sy = 0;
				for (const k of idx) {
					sx += Math.cos(hue[k]);
					sy += Math.sin(hue[k]);
				}
				const h = ((Math.atan2(sy, sx) / (2 * Math.PI)) + 1) % 1;
				const rgb = hslToRgb(h, 0.82, 0.52);
				pushFace(corners, shade => {
					const fill = rgbString(rgb, shade);
					return { fill, stroke: rgbString(rgb, shade * 0.82), sw: 0.35 };
				});
			}
		}
	}

	// Implicit surfaces F(x, y, z) = 0.
	if (implicitLayers.length > 0) {
		const n = Math.round(Math.min(30, Math.max(12, (spec.samplesY ?? 35) * 0.7)));
		for (const layer of implicitLayers) {
			const base = parseColor(layer.color) ?? [45, 112, 179];
			let faces: Vec3[][] = [];
			try {
				faces = polygonizeImplicit(layer.F, { x: X, y: Y, z: Z }, n);
			} catch {
				faces = [];
			}
			for (const face of faces) {
				const corners = face.map(p => norm(p[0], p[1], p[2]));
				pushFace(corners, (shade, height) => {
					if (style === 'wireframe') {
						return { fill: wireFill, stroke: wireStroke(layer.color, Z[0] + ((height / Z_SCALE + 1) / 2) * (Z[1] - Z[0])), sw: 0.6 };
					}
					if (style === 'solid') {
						const fill = rgbString(base, shade * 1.05);
						return { fill, stroke: fill, sw: 0.45 };
					}
					const rgb = colormapRgb(cmap, (height / Z_SCALE + 1) / 2);
					const fill = rgbString(rgb, shade);
					return { fill, stroke: fill, sw: 0.45 };
				});
			}
		}
	}

	quads.sort((p, q) => p.depth - q.depth);
	const surfaceSvg = `<g stroke-linejoin="round" stroke-width="0.45">${quads.map(q => `<path d="${q.d}" fill="${q.fill}" stroke="${q.stroke}"${q.sw === 0.45 ? '' : ` stroke-width="${q.sw}"`}/>`).join('')}</g>`;

	/* ── Space curves ────────────────────────────────────────────────── */
	const curveSvg = curves.map(curve => {
		const parts: string[] = [];
		let pen = false;
		for (const p of curve.pts) {
			if (!p.every(Number.isFinite)) {
				pen = false;
				continue;
			}
			const s = P(norm(p[0], p[1], p[2]));
			parts.push(`${pen ? 'L' : 'M'}${f2(s.x)},${f2(s.y)}`);
			pen = true;
		}
		return `<path d="${parts.join('')}" fill="none" stroke="${curve.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`;
	}).join('');

	/* ── Front edges, ticks and axis names ───────────────────────────── */
	const front: string[] = [];
	const centre = P([0, 0, 0]);
	const tickLabel = (p: Vec3, text: string, extra = 14) => {
		const s = P(p);
		const dx = s.x - centre.x;
		const dy = s.y - centre.y;
		const len = Math.hypot(dx, dy) || 1;
		const x = s.x + (dx / len) * extra;
		const y = s.y + (dy / len) * extra;
		const anchor = Math.abs(dx / len) < 0.35 ? 'middle' : dx > 0 ? 'start' : 'end';
		return `<text x="${f2(x)}" y="${f2(y)}" text-anchor="${anchor}" dominant-baseline="middle" font-size="11.5" font-family="${TICK_FONT}" fill="${t.muted}">${esc(text)}</text>`;
	};
	const fontSize = resolveLabelFontSize(spec);
	const axisName = (p: Vec3, label: string, extra: number) => {
		const s = P(p);
		const dx = s.x - centre.x;
		const dy = s.y - centre.y;
		const len = Math.hypot(dx, dy) || 1;
		const x = s.x + (dx / len) * extra;
		const y = s.y + (dy / len) * extra;
		return `<text class="mathgraph-axis-label" x="${f2(x)}" y="${f2(y)}" text-anchor="middle" dominant-baseline="middle" font-size="${fontSize}" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(label, fontSize)}</text>`;
	};
	const labels = spec.labels ?? {};
	const complexOnly = complexSurfaces.length > 0 && surfaces.length === 0;
	const defaults = model.axisNames ?? (complexOnly
		? { x: 'Re z', y: 'Im z', z: complexView === 're' ? 'Re f' : complexView === 'im' ? 'Im f' : '|f|' }
		: { x: 'x', y: 'y', z: 'z' });
	const axisLabel = (raw: string | undefined, stock: string, fallback: string) => {
		const value = raw?.trim() ?? '';
		// 'u(x,y,t)' was the stock PDE z label in older versions.
		return !value || value === stock || value.replace(/\s/g, '') === 'u(x,y,t)' ? fallback : value;
	};
	// x ticks run along the floor edge nearest the camera (y = sySide); y ticks along x = sxSide.
	const xEdgeY = sySide;
	const yEdgeX = sxSide;
	const lowZ = floorZ;
	front.push(`<path d="${seg([-1, xEdgeY, lowZ], [1, xEdgeY, lowZ])}${seg([yEdgeX, -1, lowZ], [yEdgeX, 1, lowZ])}" stroke="${t.axis}" stroke-width="${edgeW}" fill="none"/>`);
	// Skip the tick that would sit on the shared corner, where x and y labels collide.
	for (const x of xTicks) {
		if (Math.abs(nx(x) - yEdgeX) > 0.06) {
			front.push(tickLabel([nx(x), xEdgeY, lowZ], formatTick(x, xStep)));
		}
	}
	for (const y of yTicks) {
		if (Math.abs(ny(y) - xEdgeY) > 0.06) {
			front.push(tickLabel([yEdgeX, ny(y), lowZ], formatTick(y, yStep)));
		}
	}
	// z ticks on the vertical edge that appears furthest left.
	const verticals: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
	let zEdge = verticals[0];
	let best = Infinity;
	for (const v of verticals) {
		const s = P([v[0], v[1], 0]);
		if (v[0] === backX && v[1] === backY) {
			continue;
		}
		if (s.x < best) {
			best = s.x;
			zEdge = v;
		}
	}
	front.push(`<path d="${seg([zEdge[0], zEdge[1], -Z_SCALE], [zEdge[0], zEdge[1], Z_SCALE])}" stroke="${t.axis}" stroke-width="${edgeW}" fill="none"/>`);
	for (const z of zTicks) {
		const s = P([zEdge[0], zEdge[1], nz(z)]);
		front.push(`<text x="${f2(s.x - 8)}" y="${f2(s.y)}" text-anchor="end" dominant-baseline="middle" font-size="11.5" font-family="${TICK_FONT}" fill="${t.muted}">${esc(formatTick(z, zStep))}</text>`);
	}
	front.push(axisName([0, xEdgeY, lowZ], axisLabel(labels.x, 'x', defaults.x), 34));
	front.push(axisName([yEdgeX, 0, lowZ], axisLabel(labels.y, 'y', defaults.y), 34));
	{
		const s = P([zEdge[0], zEdge[1], Z_SCALE]);
		front.push(`<text class="mathgraph-axis-label" x="${f2(s.x)}" y="${f2(s.y - 14)}" text-anchor="middle" font-size="${fontSize}" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(axisLabel(labels.z, 'z', defaults.z ?? 'z'), fontSize)}</text>`);
	}

	/* ── User points ─────────────────────────────────────────────────── */
	const pointSvg: string[] = [];
	const accent = t.isDark ? '#ffd166' : '#d1495b';
	for (const point of options.hidePoints ? [] : spec.points ?? []) {
		const resolved = resolveGraphPointCoordinates(spec, point);
		if (!resolved) {
			continue;
		}
		const x = parseNumber(resolved.x.replace(/^\{|\}$/g, ''));
		const y = parseNumber(resolved.y.replace(/^\{|\}$/g, ''));
		const z = parseNumber((resolved.z ?? '0').replace(/^\{|\}$/g, ''));
		if (x === null || y === null || z === null) {
			continue;
		}
		const n = norm(x, y, z);
		const s = P(n);
		const foot = P([n[0], n[1], floorZ]);
		pointSvg.push(`<line x1="${f2(s.x)}" y1="${f2(s.y)}" x2="${f2(foot.x)}" y2="${f2(foot.y)}" stroke="${t.muted}" stroke-width="1" stroke-dasharray="3 3"/>`);
		pointSvg.push(`<circle cx="${f2(s.x)}" cy="${f2(s.y)}" r="5.5" fill="${point.color?.trim() || accent}" stroke="${t.halo}" stroke-width="2"/>`);
		const label = point.label?.trim();
		const coords = point.showValue ? `(${[x, y, z].map(v => String(Number.parseFloat(v.toFixed(3)))).join(', ')})` : '';
		if (label || coords) {
			pointSvg.push(`<text x="${f2(s.x + 9)}" y="${f2(s.y - 9)}" font-size="14" font-family="${MATH_FONT}" fill="${t.text}" stroke="${t.halo}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">${label ? labelToSvgMarkup(label, 14) : ''}${coords ? `<tspan fill="${t.muted}" font-size="12.5">${label ? ' ' : ''}${esc(coords)}</tspan>` : ''}</text>`);
		}
	}

	const title = hasTitle
		? `<text x="${W / 2}" y="22" text-anchor="middle" font-size="${fontSize + 1}" font-weight="600" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(spec.title?.trim() ?? '', fontSize + 1)}</text>`
		: '';

	// Calibration lets the graph view map pointer drags back to world coordinates.
	const calibration = [X[0], X[1], Y[0], Y[1], Z[0], Z[1], rotation.azimuth, rotation.elevation, fit.cx, fit.cy, fit.scale, Z_SCALE]
		.map(v => Number.parseFloat(v.toPrecision(10))).join(',');

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-mg-3d="${calibration}">`,
		options.skipFonts ? '' : `<defs>${svgFontStyle()}</defs>`,
		title,
		back.join(''),
		surfaceSvg,
		curveSvg,
		front.join(''),
		pointSvg.join(''),
		options.legend && spec.style?.showLegend !== false ? renderLegend(legend, 10, top + 6, t) : '',
		'</svg>',
	].join('');
}
