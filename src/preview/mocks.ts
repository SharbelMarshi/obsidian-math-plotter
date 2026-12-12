/* ── Mock data and mock services for the browser preview ─────────────────────
   Nothing here ships in the Obsidian bundle. Specs are real `GraphSpec`
   objects, so the preview renders them through the plugin's own fast SVG
   renderer rather than through screenshots or fixtures.
   ───────────────────────────────────────────────────────────────────────── */

import { renderFastSvg } from '../plot/FastSvgRenderer';
import { registerFieldData } from '../plot/fieldData';
import { svgDataUrl } from '../render/svgPostProcess';
import type { RenderImageResult } from '../render/types';
import type { GraphBuilderHost } from '../ui/graphBuilderPanel';
import { resolveGraphThemeColors } from '../ui/graphThemeColors';
import { defaultGraphSpec, type GraphSpec } from '../spec/graphSpec';
import { DEFAULT_SETTINGS, type MathGraphSettings } from '../obsidian/settings';
import { logPreviewEvent } from './previewEvents';

/** Settings object the preview hands to views. Mutable so toggles feel real. */
export const mockSettings: MathGraphSettings = {
	...DEFAULT_SETTINGS,
	debugMode: true,
};

function spec(partial: Partial<GraphSpec> & { type: GraphSpec['type'] }): GraphSpec {
	return { ...defaultGraphSpec(partial.type, mockSettings), ...partial };
}

/* ── Specs covering the main graph types ─────────────────────────────────── */

export const dampedOscillationSpec = (): GraphSpec => spec({
	type: 'function2d',
	title: 'Damped oscillation',
	function: 'exp(-0.25x)*sin(3x)',
	ranges: { x: ['-1', '10'], y: ['-1.2', '1.2'] },
	labels: { x: 't (s)', y: 'amplitude' },
	samples: 400,
	parameters: { a: '0.25', omega: '3' },
	points: [
		{ x: '0', y: '0', label: 'start', showValue: true },
		{ x: '2.6', y: '0.35', label: 'first peak' },
		{ x: '7.4', y: '-0.1', label: 'settling' },
	],
	style: { color: 'auto', width: '1.6', grid: true },
});

export const rationalSpec = (): GraphSpec => spec({
	type: 'function2d',
	title: 'Asymptotes',
	function: '1/(x^2-1)',
	ranges: { x: ['-4', '4'], y: ['-6', '6'] },
	samples: 600,
	style: { color: 'auto', grid: true },
});

export const surfaceSpec = (): GraphSpec => spec({
	type: 'surface3d',
	title: 'Ripple surface',
	function: 'sin(sqrt(x^2+y^2))',
	ranges: { x: ['-6', '6'], y: ['-6', '6'], z: ['-1.2', '1.2'] },
	labels: { x: 'x', y: 'y', z: 'z' },
	samples: 45,
	samplesY: 45,
	rotation: { azimuth: 52, elevation: 26 },
	style: { surfaceStyle: 'colored', colormap: 'heat', grid: false },
});

export const parametricSpec = (): GraphSpec => spec({
	type: 'parametric2d',
	title: 'Lissajous curve',
	parameter: 't',
	xExpression: 'sin(3t)',
	yExpression: 'sin(4t)',
	ranges: { t: ['0', '6.2832'], x: ['-1.2', '1.2'], y: ['-1.2', '1.2'] },
	samples: 800,
	style: { color: 'auto', width: '1.4', grid: true },
});

export const dataSpec = (): GraphSpec => spec({
	type: 'data',
	title: 'Measured decay',
	data: [
		{ x: '0', y: '10.0' },
		{ x: '1', y: '7.4' },
		{ x: '2', y: '5.6' },
		{ x: '3', y: '4.1' },
		{ x: '4', y: '3.0' },
		{ x: '5', y: '2.3' },
		{ x: '6', y: '1.7' },
		{ x: '7', y: '1.2' },
	],
	ranges: { x: ['0', '7'], y: ['0', '11'] },
	labels: { x: 'sample', y: 'counts' },
	style: { color: 'auto', grid: true },
});

/** Large dataset — exercises tick density, label crowding and render cost. */
export const largeDataSpec = (): GraphSpec => {
	const data = Array.from({ length: 600 }, (_, i) => {
		const x = i / 20;
		const y = Math.sin(x) * Math.exp(-x / 12) + Math.sin(x * 7) * 0.06;
		return { x: x.toFixed(3), y: y.toFixed(5) };
	});
	return spec({
		type: 'data',
		title: 'Large dataset — 600 samples',
		data,
		ranges: { x: ['0', '30'], y: ['-1.1', '1.1'] },
		labels: { x: 'time (s)', y: 'signal' },
		style: { color: 'auto', width: '1', grid: true },
	});
};

/** Long text everywhere — titles, labels, legends, point labels, parameters. */
export const longTextSpec = (): GraphSpec => spec({
	type: 'function2d',
	title: 'Normalised spectral response of the reference oscillator measured across the full sweep range (2024-11 calibration run)',
	function: 'exp(-0.25x)*sin(3x) + 0.15*cos(11x) - 0.05*sin(23x)',
	equation: 'f(x) = e^{-0.25x}\\sin(3x) + 0.15\\cos(11x) - 0.05\\sin(23x)',
	ranges: { x: ['-1', '10'], y: ['-1.4', '1.4'] },
	labels: {
		x: 'elapsed time since trigger event (seconds, monotonic clock)',
		y: 'normalised amplitude relative to reference channel',
	},
	samples: 500,
	parameters: {
		dampingCoefficientAlpha: '0.25',
		angularFrequencyOmega: '3',
		harmonicCorrectionFactor: '0.15',
	},
	points: [
		{
			x: '2.6',
			y: '0.35',
			label: 'first local maximum after the trigger settling window',
			showValue: true,
		},
	],
	style: { color: 'auto', legend: 'reference oscillator, channel A (calibrated)', grid: true },
});

/** Freshly opened builder — every field blank. */
export const emptySpec = (): GraphSpec => defaultGraphSpec('function2d', mockSettings);

/* ── Render results ──────────────────────────────────────────────────────── */

export function renderMockResult(graphSpec: GraphSpec): RenderImageResult {
	try {
		const svgText = renderFastSvg(graphSpec, resolveGraphThemeColors());
		return { ok: true, svgText, dataUrl: svgDataUrl(svgText) };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		logPreviewEvent('error', `fast SVG render failed: ${message}`);
		return { ok: false, error: message };
	}
}

export const MOCK_TIKZ_SOURCE = [
	'\\begin{tikzpicture}',
	'  \\begin{axis}[xmin=-1, xmax=10, ymin=-1.2, ymax=1.2, grid=both]',
	'    \\addplot[domain=-1:10, samples=400] {exp(-0.25*x)*sin(3*x)};',
	'  \\end{axis}',
	'\\end{tikzpicture}',
].join('\n');

export function mockErrorResult(): RenderImageResult {
	return {
		ok: false,
		error: 'Undefined control sequence \\addplott.',
		rawLog: [
			'! Undefined control sequence.',
			'l.3     \\addplott',
			'                 [domain=-1:10, samples=400] {exp(-0.25*x)*sin(3*x)};',
			'The control sequence at the end of the top line of your error message',
			'was never \\def\'ed.',
		].join('\n'),
	};
}

/* ── Mock services ───────────────────────────────────────────────────────── */

/**
 * Browser stand-in for the vault-backed builder host. Persisting a graph writes
 * to the preview event console instead of a note.
 */
export function createMockBuilderHost(options: {
	mode: 'insert' | 'edit';
	onSubmit?: (spec: GraphSpec) => void;
	onClose?: () => void;
}): GraphBuilderHost {
	return {
		settings: mockSettings,
		submit: async (graphSpec: GraphSpec) => {
			logPreviewEvent(
				'obsidian-only',
				options.mode === 'edit'
					? 'Preview: would replace the graph block in the active note'
					: 'Preview: would insert a graph block at the cursor',
			);
			logPreviewEvent('action', `spec: ${JSON.stringify(graphSpec).slice(0, 220)}…`);
			options.onSubmit?.(graphSpec);
		},
		close: () => {
			logPreviewEvent('action', 'builder closed');
			options.onClose?.();
		},
	};
}

/** Many points and parameters — stress-tests the builder's repeating rows. */
export const largePointSetSpec = (): GraphSpec => spec({
	type: 'function2d',
	title: 'Sampling grid — 36 markers',
	function: 'sin(x)*cos(x/3)',
	ranges: { x: ['-10', '10'], y: ['-1.2', '1.2'] },
	samples: 500,
	parameters: Object.fromEntries(
		Array.from({ length: 10 }, (_, i) => [`k${i + 1}`, String((i + 1) / 4)]),
	),
	points: Array.from({ length: 36 }, (_, i) => {
		const x = -10 + i * (20 / 35);
		return {
			x: x.toFixed(2),
			label: i % 4 === 0 ? `marker ${i + 1}` : undefined,
			showValue: i % 6 === 0,
		};
	}),
	style: { color: 'auto', grid: true },
});

/* ── Specs for the auto-detected expression kinds ────────────────────────── */

export const axisLabelSpec = (): GraphSpec => spec({ type: 'function2d', function: 'y = x' });

export const inequalitySpec = (): GraphSpec => spec({
	type: 'inequality',
	title: 'Feasible region',
	function: 'y \\le 4 - x^2',
	expressions: [{ function: 'y > x - 2' }, { function: 'x + y < 3' }],
});

export const implicitSpec = (): GraphSpec => spec({
	type: 'implicit2d',
	function: 'x^2 + y^2 = 9',
	expressions: [{ function: 'x^2/16 + y^2/4 = 1' }, { function: 'y^2 = x^3 - x' }],
});

export const polarSpec = (): GraphSpec => spec({
	type: 'polar',
	function: 'r = 1 + 2\\cos(3\\theta)',
});

export const complexDomainSpec = (): GraphSpec => spec({
	type: 'complex',
	title: 'Domain colouring',
	function: '(z^2 - 1)/(z^2 + 1)',
	ranges: { x: ['-2.5', '2.5'], y: ['-2', '2'] },
});

export const complexCurveSpec = (): GraphSpec => spec({
	type: 'function2d',
	function: 'f(x) = \\sqrt{x} + i\\sin(x)',
	ranges: { x: ['-4', '6'] },
});

export const slopeFieldSpec = (): GraphSpec => spec({
	type: 'ode',
	function: "y' = x - y",
	ranges: { x: ['-4', '4'], y: ['-4', '4'] },
	points: [{ x: '0', y: '2' }, { x: '-3', y: '-1', label: 'IC' }],
});

export const multiExpressionSpec = (): GraphSpec => spec({
	type: 'function2d',
	title: 'Family of parabolas',
	function: 'a x^2 + b',
	parameters: { a: '0.5', b: '-1' },
	expressions: [{ function: '\\frac{1}{x}' }, { function: '|x| - 2' }, { function: '(1, 1), (2, 0.5), (-1, -1)' }],
});

export const piecewiseSpec = (): GraphSpec => spec({
	type: 'function2d',
	title: 'Clipper transfer curve',
	function: '\\boxed{V_{out}=\\begin{cases}4.5 & V_{in}\\leq4.5\\\\[5pt]\\dfrac{V_{in}+9}{3} & 4.5<V_{in}<9\\\\[7pt]6 & V_{in}\\geq9\\end{cases}}',
	expressions: [{ function: 'y = 0.5x + 2 \\{0 \\le x \\le 6\\}' }],
});

/** The half-wave rectifier figure from a TikZ reference: four panels stacked below each other. */
export const stackedPanelsSpec = (): GraphSpec => spec({
	type: 'function2d',
	function: 'v_{in} = 10\\sin(x)',
	expressions: [
		{ function: 'i_{in} = \\min(10\\sin(x), 0)', placement: 'below' },
		{ function: 'v_D = -\\max(10\\sin(x), 0)', placement: 'below' },
		{ function: 'v_{out} = \\max(10\\sin(x), 0)', placement: 'below' },
	],
	ranges: { x: ['0', '4pi'], y: ['-14', '16'] },
	labels: { x: '$\\omega t$', y: '' },
	style: { color: '#1a3fd6', width: 'very thick', guides: { x: 'pi, 2pi, 3pi, 4pi', y: '10, -10' } },
});

/** Side-by-side panels: a function left of its derivative. */
export const sideBySideSpec = (): GraphSpec => spec({
	type: 'function2d',
	function: 'f(x) = x^3 - 3x',
	expressions: [{ function: 'g(x) = 3x^2 - 3', placement: 'right' }],
	ranges: { x: ['-2.5', '2.5'] },
});

/** Implicit cubic surface x³ + y³ + z³ = 1. */
export const cubicSurfaceSpec = (): GraphSpec => spec({ type: 'surface3d', function: 'x^3 + y^3 + z^3 = 1' });

/** Colour cube from a formula: E(x, y, z). */
export const fieldCubeSpec = (): GraphSpec => spec({
	type: 'surface3d',
	function: 'E(x,y,z) = \\sin(x)\\cos(y) + \\frac{z}{5}',
	ranges: { x: ['-5', '5'], y: ['-5', '5'], z: ['-5', '5'] },
});

export { DEMO_FIELD_PATH, demoFieldCsv } from './demoField';
import { DEMO_FIELD_PATH, demoFieldCsv } from './demoField';

/** Colour cube from a data file, like a MATLAB slice of measured fields. */
export const dataCubeSpec = (): GraphSpec => {
	registerFieldData(DEMO_FIELD_PATH, demoFieldCsv());
	return spec({
		type: 'surface3d',
		function: '',
		fieldData: DEMO_FIELD_PATH,
		labels: { x: '$x$ (cm)', y: '$y$ (cm)', z: '$z$ (cm)' },
		style: { colorbar: { label: '$E\\,(cm^2/s^2)$', min: '0', max: '3' } },
	});
};

/** Implicit torus. */
export const torusSpec = (): GraphSpec => spec({
	type: 'surface3d',
	function: '(x^2 + y^2 + z^2 + 3)^2 = 16(x^2 + y^2)',
	style: { surfaceStyle: 'solid', colormap: 'heat', color: '#3d6fd8' },
});

/** |f(z)| landscape of a rational function, coloured by arg f(z). */
export const complexSurfaceSpec = (): GraphSpec => spec({
	type: 'complex',
	function: 'f(z) = \\frac{z^2 - 1}{z^2 + 1}',
	style: { complexView: 'modulus' },
	ranges: { x: ['-2', '2'], y: ['-2', '2'], z: ['0', '4'] },
});

/** ODE: equation + explicit solution with a free constant, direction field on. */
export const odeSolutionSpec = (): GraphSpec => spec({
	type: 'ode',
	equation: "y' = x - y",
	function: 'y = x - 1 + C e^{-x}',
	parameters: { C: '2' },
	ranges: { x: ['-3', '4'], y: ['-3', '4'] },
	style: { slopeField: true },
});

/** Two complex functions side by side; each row picks 2D colouring or a 3D surface. */
export const complexPairSpec = (): GraphSpec => spec({
	type: 'complex',
	function: 'z^2 + 4',
	expressions: [{ function: '\\frac{z^2+\\sinh(2z)}{z^2+4}', placement: 'right' }],
});

/** A wide function plot with tall y-range — must not be squeezed into a square. */
export const wideSineSpec = (): GraphSpec => spec({
	type: 'function2d',
	function: '10\\sin(\\omega t)',
	parameters: { omega: '1' },
	ranges: { x: ['0', '10'], y: ['-12', '15'] },
	style: { guides: { x: '2pi' } },
});

/** Second-order ODE: harmonic oscillator. */
export const oscillatorSpec = (): GraphSpec => spec({
	type: 'ode',
	equation: '\\ddot{x} + \\omega^2 x = 0',
	function: 'x(t) = \\cos(\\omega t)',
	parameters: { omega: '2' },
	ranges: { x: ['0', '2pi'] },
});

/** Heat equation u_t = k u_xx with its decaying sine solution, as a surface over (x, t). */
export const heatSurfaceSpec = (): GraphSpec => spec({
	type: 'pde',
	view: '3d',
	equation: 'u_t = k\\,u_{xx}',
	function: 'u(x,t) = e^{-k t}\\sin(x)',
	parameters: { k: '0.5' },
	ranges: { x: ['0', '2pi'], t: ['0', '4'] },
});

/** The same solution drawn as time snapshots. */
export const heatSnapshotsSpec = (): GraphSpec => ({ ...heatSurfaceSpec(), view: '2d', pdeTimes: '0, 0.5, 1, 2, 4' });
