/* ── Preview scenarios ───────────────────────────────────────────────────────
   Each scenario mounts a *real* plugin view into a bare container. Nothing here
   re-implements the UI — it only supplies the state and services Obsidian would
   normally provide.
   ───────────────────────────────────────────────────────────────────────── */

import { renderFastSvg } from '../plot/FastSvgRenderer';
import { svgDataUrl } from '../render/svgPostProcess';
import { isHTMLElement } from '../ui/domUtils';
import { GraphBuilderPanel } from '../ui/graphBuilderPanel';
import { resolveGraphThemeColors } from '../ui/graphThemeColors';
import {
	clampElevationDeg,
	normalizeAzimuthDeg,
	resolveGraphRotation,
	type GraphSpec,
} from '../spec/graphSpec';
import { clampDisplayScale, ensureGraphSize } from '../spec/graphSize';
import {
	applyRenderedGraphDisplayScale,
	appendGraphError,
	renderGraphView,
} from '../ui/graphView';
import { attachComputedCoordinates } from '../spec/graphPointResolution';
import { renderMathGraphSettings } from '../obsidian/settings';
import { decorateMathGraphRoot, mathgraphUiClassName } from '../ui/uiStyle';
import { isFastSvg3dGraph } from '../plot/fastSvgRouter';
import { logPreviewEvent } from './previewEvents';
import {
	createMockBuilderHost,
	dampedOscillationSpec,
	dataSpec,
	emptySpec,
	largeDataSpec,
	largePointSetSpec,
	longTextSpec,
	MOCK_TIKZ_SOURCE,
	mockErrorResult,
	mockSettings,
	parametricSpec,
	rationalSpec,
	renderMockResult,
	surfaceSpec,
	axisLabelSpec,
	inequalitySpec,
	implicitSpec,
	polarSpec,
	complexDomainSpec,
	complexCurveSpec,
	slopeFieldSpec,
	multiExpressionSpec,
	piecewiseSpec,
	stackedPanelsSpec,
	sideBySideSpec,
	cubicSurfaceSpec,
	torusSpec,
	complexSurfaceSpec,
	odeSolutionSpec,
	wideSineSpec,
	complexPairSpec,
	fieldCubeSpec,
	dataCubeSpec,
	oscillatorSpec,
	heatSurfaceSpec,
	heatSnapshotsSpec,
} from './mocks';
import { createMockSettingsHost } from './previewSettingsHost';

export type Cleanup = () => void;

export interface Scenario {
	id: string;
	label: string;
	/** Shown above the surface — used to flag what a browser cannot reproduce. */
	note?: string;
	mount(container: HTMLElement): Cleanup | void;
}

export interface Surface {
	id: string;
	label: string;
	/** Frame width that matches where this UI appears in Obsidian. */
	defaultViewport: string;
	/** Shown next to the width presets when they don't tell the whole story. */
	widthNote?: string;
	scenarios: Scenario[];
}

/* ── Graph builder ───────────────────────────────────────────────────────── */

function mountBuilder(
	container: HTMLElement,
	mode: 'insert' | 'edit',
	spec?: GraphSpec,
): Cleanup {
	// Mirrors Obsidian's `.modal-container > .modal > .modal-content` nesting so
	// the plugin's modal CSS applies exactly as it does in the app.
	const overlay = container.createDiv({ cls: 'obsidian-modal-container modal-container mathgraph-modal-container' });
	const modal = overlay.createDiv({ cls: 'modal mathgraph-modal-container mathgraph-builder-modal' });
	const content = modal.createDiv({ cls: 'modal-content' });

	const panel = new GraphBuilderPanel(content, createMockBuilderHost({ mode }), { mode, spec });
	panel.render();

	return () => panel.destroy();
}

const builderSurface: Surface = {
	id: 'builder',
	label: 'Graph builder (modal)',
	defaultViewport: 'desktop',
	// styles.css sizes the modal with `min(1100px, 95vw)`, i.e. against the
	// window — resize the browser to test its responsive breakpoints.
	widthNote: 'modal sizes to the browser window (95vw) — resize the window to test breakpoints',
	scenarios: [
		{
			id: 'default',
			label: 'Default — insert',
			mount: container => mountBuilder(container, 'insert', dampedOscillationSpec()),
		},
		{
			id: 'empty',
			label: 'Empty — new graph',
			note: 'Every field blank, exactly as the modal opens from the ribbon icon.',
			mount: container => mountBuilder(container, 'insert', emptySpec()),
		},
		{
			id: 'edit',
			label: 'Edit — 3D surface',
			note: 'Edit mode. Saving logs the block replacement instead of writing to a note.',
			mount: container => mountBuilder(container, 'edit', surfaceSpec()),
		},
		{
			id: 'inequality',
			label: 'Inequalities — multiple rows',
			mount: container => mountBuilder(container, 'edit', inequalitySpec()),
		},
		{
			id: 'piecewise',
			label: 'Piecewise + restricted domain',
			mount: container => mountBuilder(container, 'edit', piecewiseSpec()),
		},
		{
			id: 'multi',
			label: 'Multiple expressions + sliders',
			mount: container => mountBuilder(container, 'edit', multiExpressionSpec()),
		},
		{
			id: 'ode',
			label: 'ODE — equation + solution',
			mount: container => mountBuilder(container, 'edit', odeSolutionSpec()),
		},
		{
			id: 'pde',
			label: 'PDE — heat equation',
			mount: container => mountBuilder(container, 'edit', heatSurfaceSpec()),
		},
		{
			id: 'stacked',
			label: 'Stacked panels (placement)',
			mount: container => mountBuilder(container, 'edit', stackedPanelsSpec()),
		},
		{
			id: 'data-cube',
			label: 'Colour cube — data file',
			mount: container => mountBuilder(container, 'edit', dataCubeSpec()),
		},
		{
			id: 'complex-pair',
			label: 'Complex — 2D beside 3D',
			mount: container => mountBuilder(container, 'edit', complexPairSpec()),
		},
		{
			id: 'parametric',
			label: 'Populated — parametric 2D',
			mount: container => mountBuilder(container, 'edit', parametricSpec()),
		},
		{
			id: 'long-text',
			label: 'Long text — overflow',
			note: 'Long title, labels, legend and point label — checks wrapping and truncation.',
			mount: container => mountBuilder(container, 'edit', longTextSpec()),
		},
		{
			id: 'large-dataset',
			label: 'Large dataset — 36 points, 10 parameters',
			mount: container => mountBuilder(container, 'edit', largePointSetSpec()),
		},
	],
};

/* ── Rendered graph (reading view) ───────────────────────────────────────── */

function readingViewHost(container: HTMLElement): HTMLElement {
	const page = container.createDiv({ cls: 'obsidian-reading-view markdown-preview-view' });
	const el = page.createDiv({ cls: 'mathgraph-processor-root' });
	el.addClass('mathgraph-root');
	decorateMathGraphRoot(el);
	return el;
}

function mountRenderedGraph(container: HTMLElement, spec: GraphSpec): void {
	const el = readingViewHost(container);
	const result = renderMockResult(spec);
	let liveSvgText = result.svgText ?? '';

	const refreshFastPreview = () => {
		try {
			const svgText = renderFastSvg(spec, resolveGraphThemeColors());
			const img = el.querySelector('.mathgraph-image');
			if (img instanceof HTMLImageElement) {
				img.src = svgDataUrl(svgText);
			}
			liveSvgText = svgText;
		} catch (err) {
			logPreviewEvent('error', `live render failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	};

	const rotationState = resolveGraphRotation(spec);
	let liveAzimuth = rotationState.azimuth;
	let liveElevation = rotationState.elevation;

	renderGraphView(el, spec, result, MOCK_TIKZ_SOURCE, {
		getExportSvgText: () => liveSvgText || (result.svgText ?? ''),
		debugSource: mockSettings.debugMode ? MOCK_TIKZ_SOURCE : undefined,
		onEdit: () => logPreviewEvent('obsidian-only', 'Preview: would open the graph builder modal'),
		onRefresh: () => {
			logPreviewEvent('action', 'refresh — re-rendering with the fast SVG renderer');
			el.empty();
			el.addClass('mathgraph-processor-root');
			decorateMathGraphRoot(el);
			el.createDiv({ cls: 'mathgraph-loading', text: 'Drawing graph…' });
			window.setTimeout(() => mountRenderedGraph(container, spec), 350);
		},
		onDisplayScaleChange: newScale => {
			const size = ensureGraphSize(spec);
			size.displayScale = clampDisplayScale(newScale);
			spec.size = size;
			const block = el.querySelector('.mathgraph-rendered-container');
			if (isHTMLElement(block)) {
				applyRenderedGraphDisplayScale(block, spec, result.svgText);
			}
			logPreviewEvent('obsidian-only', `Preview: would save display scale ${Math.round(size.displayScale * 100)}% to the note`);
		},
		onRotateView: isFastSvg3dGraph(spec)
			? (azimuthDelta, elevationDelta, phase) => {
				liveAzimuth += azimuthDelta;
				if (liveAzimuth > 180) {
					liveAzimuth -= 360;
				} else if (liveAzimuth < -180) {
					liveAzimuth += 360;
				}
				liveElevation = Math.min(90, Math.max(0, liveElevation + elevationDelta));
				spec.rotation = {
					azimuth: normalizeAzimuthDeg(liveAzimuth),
					elevation: clampElevationDeg(liveElevation),
				};
				if (phase === 'preview') {
					refreshFastPreview();
					return;
				}
				logPreviewEvent('obsidian-only', `Preview: would save rotation ${spec.rotation.azimuth}°/${spec.rotation.elevation}° to the note`);
			}
			: undefined,
		onMovePoint: (spec.points?.length ?? 0) > 0
			? (pointIndex, x, y, phase) => {
				const points = spec.points ?? [];
				const point = points[pointIndex];
				if (!point) {
					return;
				}
				const format = (value: number) => String(Number.parseFloat(value.toFixed(3)));
				point.x = format(x);
				if (isFastSvg3dGraph(spec)) {
					point.y = format(y);
				} else if (point.y?.trim()) {
					point.y = format(y);
				}
				spec.points = attachComputedCoordinates(spec, points);
				if (phase === 'preview') {
					refreshFastPreview();
					return;
				}
				logPreviewEvent('obsidian-only', `Preview: would save point ${pointIndex + 1} at (${point.x}, ${point.y ?? 'auto'})`);
			}
			: undefined,
	});
}

const readingSurface: Surface = {
	id: 'reading',
	label: 'Rendered graph (reading view)',
	defaultViewport: 'desktop',
	scenarios: [
		{
			id: 'default',
			label: 'Default — 2D function with points',
			note: 'Rendered by the plugin\'s own fast SVG renderer. Drag a point marker to move it.',
			mount: container => mountRenderedGraph(container, dampedOscillationSpec()),
		},
		{
			id: 'stacked',
			label: 'TikZ look — stacked panels (below)',
			mount: container => mountRenderedGraph(container, stackedPanelsSpec()),
		},
		{
			id: 'side-by-side',
			label: 'Panels side by side (right)',
			mount: container => mountRenderedGraph(container, sideBySideSpec()),
		},
		{
			id: 'asymptotes',
			label: 'Edge case — asymptotes',
			mount: container => mountRenderedGraph(container, rationalSpec()),
		},
		{
			id: 'surface3d',
			label: '3D surface — drag to rotate',
			note: 'Drag the plot to rotate; release logs the save that Obsidian would perform.',
			mount: container => mountRenderedGraph(container, surfaceSpec()),
		},
		{
			id: 'field-cube',
			label: 'Colour cube — E(x, y, z) formula',
			mount: container => mountRenderedGraph(container, fieldCubeSpec()),
		},
		{
			id: 'data-cube',
			label: 'Colour cube — 3D data file (CSV)',
			mount: container => mountRenderedGraph(container, dataCubeSpec()),
		},
		{
			id: 'cubic-surface',
			label: '3D — implicit cubic x³+y³+z³=1',
			mount: container => mountRenderedGraph(container, cubicSurfaceSpec()),
		},
		{
			id: 'torus',
			label: '3D — implicit torus (solid)',
			mount: container => mountRenderedGraph(container, torusSpec()),
		},
		{
			id: 'complex-surface',
			label: '3D — complex |f(z)| coloured by arg',
			mount: container => mountRenderedGraph(container, complexSurfaceSpec()),
		},
		{
			id: 'parametric',
			label: 'Parametric 2D',
			mount: container => mountRenderedGraph(container, parametricSpec()),
		},
		{
			id: 'data',
			label: 'Data plot',
			mount: container => mountRenderedGraph(container, dataSpec()),
		},
		{
			id: 'axis-labels',
			label: 'Issue — y = x axis labels',
			mount: container => mountRenderedGraph(container, axisLabelSpec()),
		},
		{
			id: 'inequality',
			label: 'Inequalities — shaded region',
			mount: container => mountRenderedGraph(container, inequalitySpec()),
		},
		{
			id: 'implicit',
			label: 'Implicit curves',
			mount: container => mountRenderedGraph(container, implicitSpec()),
		},
		{
			id: 'polar',
			label: 'Polar rose',
			mount: container => mountRenderedGraph(container, polarSpec()),
		},
		{
			id: 'complex-domain',
			label: 'Complex — domain colouring',
			mount: container => mountRenderedGraph(container, complexDomainSpec()),
		},
		{
			id: 'complex-curve',
			label: 'Complex — Re/Im of f(x)',
			mount: container => mountRenderedGraph(container, complexCurveSpec()),
		},
		{
			id: 'wide-sine',
			label: 'Function — tall y-range, kept wide',
			mount: container => mountRenderedGraph(container, wideSineSpec()),
		},
		{
			id: 'ode-solution',
			label: "ODE — y' = x − y, solution + direction field",
			mount: container => mountRenderedGraph(container, odeSolutionSpec()),
		},
		{
			id: 'ode-oscillator',
			label: 'ODE — oscillator ẍ + ω²x = 0',
			mount: container => mountRenderedGraph(container, oscillatorSpec()),
		},
		{
			id: 'pde-surface',
			label: 'PDE — heat equation, surface u(x, t)',
			mount: container => mountRenderedGraph(container, heatSurfaceSpec()),
		},
		{
			id: 'pde-snapshots',
			label: 'PDE — heat equation, time snapshots',
			mount: container => mountRenderedGraph(container, heatSnapshotsSpec()),
		},
		{
			id: 'slope-field',
			label: 'ODE — slope field',
			mount: container => mountRenderedGraph(container, slopeFieldSpec()),
		},
		{
			id: 'piecewise',
			label: 'Piecewise + restricted domain',
			mount: container => mountRenderedGraph(container, piecewiseSpec()),
		},
		{
			id: 'multi',
			label: 'Multiple expressions + parameters',
			mount: container => mountRenderedGraph(container, multiExpressionSpec()),
		},
		{
			id: 'large-dataset',
			label: 'Large dataset — 600 samples',
			mount: container => mountRenderedGraph(container, largeDataSpec()),
		},
		{
			id: 'long-text',
			label: 'Long text — title, labels, legend',
			mount: container => mountRenderedGraph(container, longTextSpec()),
		},
		{
			id: 'loading',
			label: 'Loading',
			note: 'The placeholder the code-block processor shows while TikZJax compiles.',
			mount: container => {
				const el = readingViewHost(container);
				el.createDiv({ cls: 'mathgraph-loading', text: 'Drawing graph…' });
				const second = el.createDiv({ cls: 'mathgraph-loading', text: 'High-quality rendering…' });
				second.style.marginTop = '8px';
			},
		},
		{
			id: 'error',
			label: 'Error — LaTeX failure with code frame',
			note: 'Uses the plugin\'s real error box, including the details disclosure and code frame.',
			mount: container => {
				const el = readingViewHost(container);
				const spec = dampedOscillationSpec();
				renderGraphView(el, spec, mockErrorResult(), MOCK_TIKZ_SOURCE, {
					debugSource: MOCK_TIKZ_SOURCE,
					onRefresh: () => logPreviewEvent('action', 'retry pressed'),
				});
			},
		},
		{
			id: 'error-actions',
			label: 'Error — with primary and danger actions',
			mount: container => {
				const el = readingViewHost(container);
				el.addClass(mathgraphUiClassName());
				appendGraphError(el, 'Graph block is empty.', {
					details: 'The code block contained no JSON body.',
					actions: [
						{ label: 'Open builder', onClick: () => logPreviewEvent('action', 'open builder'), primary: true },
						{ label: 'Remove block', onClick: () => logPreviewEvent('action', 'remove block'), danger: true },
					],
					onRetry: () => logPreviewEvent('action', 'retry pressed'),
				});
			},
		},
	],
};

/* ── Settings tab ────────────────────────────────────────────────────────── */

function mountSettings(container: HTMLElement, settingsPatch: Partial<typeof mockSettings>): Cleanup {
	Object.assign(mockSettings, settingsPatch);
	const pane = container.createDiv({ cls: 'obsidian-settings-view' });
	renderMathGraphSettings(pane, createMockSettingsHost());
	return () => pane.remove();
}

const settingsSurface: Surface = {
	id: 'settings',
	label: 'Settings tab',
	defaultViewport: 'narrow',
	scenarios: [
		{
			id: 'default',
			label: 'Default — collapsed sections',
			note: 'Rendered through a mock of Obsidian\'s Setting API — layout is approximate.',
			mount: container => mountSettings(container, {
				useLocalLuaLatexFallback: false,
				enableOctaveEngine: false,
			}),
		},
		{
			id: 'expanded',
			label: 'All options revealed',
			note: 'Octave and LuaLaTeX rows expanded. "Detect"/"Test" report that they need the desktop app.',
			mount: container => mountSettings(container, {
				useLocalLuaLatexFallback: true,
				enableOctaveEngine: true,
				octavePath: '/opt/homebrew/bin/octave-cli',
				lualatexPath: '',
			}),
		},
		{
			id: 'long-text',
			label: 'Long paths',
			mount: container => mountSettings(container, {
				useLocalLuaLatexFallback: true,
				enableOctaveEngine: true,
				octavePath: '/Users/example/Library/Application Support/obsidian/vendor/octave/9.2.0/bin/octave-cli',
				lualatexPath: '/usr/local/texlive/2024/bin/universal-darwin/lualatex',
			}),
		},
	],
};

export const surfaces: Surface[] = [builderSurface, readingSurface, settingsSurface];
