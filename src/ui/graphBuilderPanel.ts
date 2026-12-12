import { renderFastSvg } from '../plot/FastSvgRenderer';
import { svgDataUrl } from '../render/svgPostProcess';
import { describeAnalysis, isExprError, prettySymbol, type ExprAnalysis, type ExprKind, type ExprResult } from '../math/analyze';
import { labelToLatex, toLatex } from '../math/latex';
import { parseMath, type Node } from '../math/parser';
import {
	defaultGraphSpec,
	getUserFunction,
	hydrateGraphSpec,
	isComplexSurfaceView,
	setUserFunction,
	type ColorbarStyle,
	type ComplexView,
	type ExpressionPlacement,
	type GraphExpressionEntry,
	type GraphStyle,
	type GraphPoint,
	type GraphSpec,
	type GraphType,
} from '../spec/graphSpec';
import { graphUses3dPoints } from '../tikz/graphPointsTikz';
import {
	analyzeGraphPoint,
	attachComputedCoordinates,
	graphSupportsAutoComputeY,
	graphSupportsAutoComputeZ,
	summarizeGraphPointWarnings,
} from '../spec/graphPointResolution';
import {
	applyPresetToGraphSize,
	clampDisplayScale,
	DISPLAY_SCALE_STEP,
	ensureGraphSize,
	formatDisplayScaleLabel,
	GRAPH_SIZE_PRESET_LABELS,
	validateGraphSize,
	type GraphSizePreset,
} from '../spec/graphSize';
import { surfaceZRangeClipWarning } from '../spec/graphRangeValidation';
import { gridEnabledForGraph } from '../spec/graphGridStyle';
import { hydrateGraphStyle, resolveSurfaceStyle, type ColormapName, type SurfaceStyle } from '../spec/graphPlotStyle';
import { ensureFieldData, specFieldDataPaths } from '../plot/fieldData';
import {
	clampAxisLineWidth,
	clampLabelFontSize,
	resolveAxisLineWidth,
	resolveLabelFontSize,
} from '../spec/renderStyleConfig';
import { isObsidianDarkTheme, resolveGraphThemeColors } from './graphThemeColors';
import { analyzeForSpec, parameterValue, parseNumber, pdeTimeRange, resolvePdeSolution } from '../plot/model';
import { assignPanels } from '../plot/panelGrid';
import { checkSolution, isDiffEqError, parseDifferentialEquation, type DiffEqKind } from '../math/diffeq';
import { freeSymbols, normalizePrimes } from '../math/parser';
import { paletteColor } from '../plot/svgUtil';
import type { MathGraphSettings } from '../obsidian/settings';
import { createMathInput, type MathInput } from './mathInput';
import { canPickVaultFile, pickVaultFile, renderMathInto, showNotice } from './uiBridge';
import { mathgraphUiClassName } from './uiStyle';
import { clampElevationDeg, normalizeAzimuthDeg, resolveGraphRotation } from '../spec/graphSpec';

/**
 * Everything the builder form needs from its surrounding runtime. Obsidian
 * supplies a vault-backed implementation; the browser preview supplies a mock.
 */
export interface GraphBuilderHost {
	/** Current plugin settings — drives spec defaults. */
	readonly settings: MathGraphSettings;
	/** Persist the finished spec (insert into a note, replace an existing block, …). */
	submit(spec: GraphSpec): Promise<void>;
	/** Dismiss the surface hosting this panel. */
	close(): void;
}

export interface GraphBuilderPanelOptions {
	mode: 'insert' | 'edit';
	spec?: GraphSpec;
}

interface ExpressionRow {
	source: string;
	color?: string;
	/** Where this expression goes relative to the previous one (rows after the first). */
	placement?: ExpressionPlacement;
	/** Complex f(z): domain colouring or a 3D surface. */
	complexView?: ComplexView;
	/** Vault data file drawn as a colour cube (the formula, if any, only names it). */
	fieldData?: string;
	result: ExprResult | null;
	el?: {
		wrap: HTMLElement;
		input: MathInput;
		swatch: HTMLInputElement;
		note: HTMLElement;
		badge: HTMLElement;
		domain: HTMLButtonElement;
		placement: HTMLSelectElement;
		complexView: HTMLSelectElement;
		data: HTMLElement;
	};
}

const PLACEMENT_CHOICES: Array<[ExpressionPlacement, string, string]> = [
	['same', '⊕ Same axes', 'Draw on the same axes as the expression above'],
	['below', '↓ Below', 'New graph below the previous one'],
	['right', '→ Right', 'New graph to the right of the previous one'],
	['left', '← Left', 'New graph to the left of the previous one'],
];

const COMPLEX_VIEW_CHOICES: Array<[ComplexView, string, string]> = [
	['domain', '2D colour plot', 'Domain colouring: hue = argument, brightness = modulus'],
	['modulus', '3D surface of |f|', 'Height = |f(z)|, colour = argument'],
	['re', '3D surface of Re f', 'Height = Re f(z), colour = argument'],
	['im', '3D surface of Im f', 'Height = Im f(z), colour = argument'],
];

type BuilderMode = 'plot' | DiffEqKind;

const EXAMPLES: Array<[string, string]> = [
	['sin(x)', 'Function'],
	['a x^2 + b x', 'With sliders'],
	['x^2 + y^2 = 9', 'Implicit'],
	['y < \\sin(x) + 1', 'Inequality'],
	['r = 1 + \\cos(\\theta)', 'Polar'],
	['(\\cos(3t), \\sin(2t))', 'Parametric'],
	['z = \\sin(x)\\cos(y)', '3D surface'],
	['x^3 + y^3 + z^3 = 1', 'Implicit 3D'],
	['E(x,y,z) = \\sin(x)\\cos(y) + \\frac{z}{5}', 'Colour cube'],
	['(z^2 - 1)/(z^2 + 1)', 'Complex'],
	["y' = x - y", 'ODE'],
];

const PREVIEW_DEBOUNCE_MS = 140;

/** Map a detected expression kind to the stored graph type. */
export function graphTypeForKind(kind: ExprKind, previous: GraphType): GraphType {
	// ODE / PDE modes stay put while the solution is something they can draw.
	if (previous === 'ode' && ['explicit', 'complexCurve', 'slopefield', 'implicit', 'explicitX', 'points'].includes(kind)) {
		return 'ode';
	}
	if (previous === 'pde' && ['explicit', 'surface', 'complexCurve', 'points'].includes(kind)) {
		return 'pde';
	}
	switch (kind) {
		case 'explicit':
		case 'complexCurve':
			return previous === 'ode' ? 'ode' : 'function2d';
		case 'explicitX':
		case 'implicit':
			return 'implicit2d';
		case 'inequality':
			return 'inequality';
		case 'polar':
			return 'polar';
		case 'parametric2d':
			return 'parametric2d';
		case 'parametric3d':
			return 'parametric3d';
		case 'points':
			return 'data';
		case 'surface':
			return previous === 'pde' ? 'pde' : 'surface3d';
		case 'complexDomain':
			return 'complex';
		case 'slopefield':
			return 'ode';
		case 'implicit3d':
			return 'surface3d';
		case 'complexSurface':
			return 'complex';
		case 'field3d':
			return previous === 'pde' ? 'pde' : 'surface3d';
	}
}

const THREE_D_TYPES: GraphType[] = ['surface3d', 'parametric3d', 'pde'];

/**
 * Derive the stored graph type from the detected kind of the primary
 * expression, and mirror it into the legacy fields (parametric components,
 * data rows) so the TikZ path and older plugin versions still understand it.
 */
export function applyPrimaryAnalysis(spec: GraphSpec, analysis: ExprAnalysis | null): void {
	const previousType = spec.type;
	if (analysis) {
		spec.type = graphTypeForKind(analysis.kind, previousType);
	}
	if (analysis?.components && (analysis.kind === 'parametric2d' || analysis.kind === 'parametric3d')) {
		spec.parameter = analysis.vars[0];
		const [x, y, z] = analysis.components.map(component => toPlain(component));
		spec.xExpression = x;
		spec.yExpression = y;
		spec.zExpression = z ?? '';
	}
	if (analysis?.kind === 'points') {
		spec.data = (analysis.pointList ?? []).map(row => ({ x: toPlain(row[0]), y: toPlain(row[1]) }));
	} else if (spec.type !== 'data') {
		delete spec.data;
	}
	if (previousType !== spec.type) {
		// 2D specs carry a placeholder "wireframe" surface style; drop it when
		// switching into 3D so surfaces get the coloured default.
		const was3d = THREE_D_TYPES.includes(previousType);
		const is3d = THREE_D_TYPES.includes(spec.type);
		if (was3d !== is3d && spec.style) {
			delete spec.style.surfaceStyle;
			delete spec.style.colormap;
		}
		hydrateGraphStyle(spec);
	}
}

/**
 * The graph builder GUI, free of Obsidian runtime dependencies so it can be
 * mounted into an Obsidian modal or into the standalone browser preview.
 */
/** y', y'', \\prime, \\doubleprime, dy/dx, ∂, u_t-style partials: a derivative, not a solution. */
function looksLikeDerivative(source: string): boolean {
	const text = normalizePrimes(source);
	return /(?<![A-Za-z\\])[A-Za-z]'/.test(text)
		|| /\\partial|\\dot|\\ddot|\\nabla/.test(text)
		|| /\\frac\s*\{\s*d\s*(?:\^\s*\{?\s*\d+\s*\}?)?\s*[A-Za-z]\s*\}\s*\{\s*d/.test(text)
		|| /(?<![A-Za-z\\])d\s*[A-Za-z]\s*\/\s*d\s*[A-Za-z]/.test(text);
}

export class GraphBuilderPanel {
	private spec: GraphSpec;
	private readonly options: GraphBuilderPanelOptions;
	private shellEl!: HTMLElement;
	private formEl!: HTMLElement;
	private exprListEl!: HTMLElement;
	private paramsEl!: HTMLElement;
	private windowEl!: HTMLElement;
	private pointsEl!: HTMLElement;
	private appearanceEl!: HTMLElement;
	private previewImg!: HTMLImageElement;
	private previewStatus!: HTMLElement;
	private previewFrame!: HTMLElement;
	private rows: ExpressionRow[] = [];
	private modeEl!: HTMLElement;
	private equationStatusEl: HTMLElement | null = null;
	private equationInput: MathInput | null = null;
	private paramSignature = '';
	private layoutSignature = '';
	private previewTimer: number | null = null;
	private pointWarningsEl: HTMLElement | null = null;

	constructor(
		private readonly containerEl: HTMLElement,
		private readonly host: GraphBuilderHost,
		options: GraphBuilderPanelOptions,
	) {
		this.options = options;
		this.spec = options.spec
			? hydrateGraphSpec(structuredClone(options.spec), this.host.settings)
			: defaultGraphSpec('function2d', this.host.settings);
		this.spec.parameters = { ...(this.spec.parameters ?? {}) };
		this.rows = this.initialRows();
	}

	/** Current working spec — useful for preview tooling and tests. */
	getSpec(): GraphSpec {
		return this.spec;
	}

	private initialRows(): ExpressionRow[] {
		const rows: ExpressionRow[] = [];
		let primary = getUserFunction(this.spec);
		if (!primary && (this.spec.type === 'parametric2d' || this.spec.type === 'parametric3d') && this.spec.xExpression && this.spec.yExpression) {
			const parts = [this.spec.xExpression, this.spec.yExpression];
			if (this.spec.type === 'parametric3d' && this.spec.zExpression) {
				parts.push(this.spec.zExpression);
			}
			primary = `(${parts.join(', ')})`;
		}
		if (!primary && this.spec.type === 'data' && (this.spec.data?.length ?? 0) > 0) {
			primary = (this.spec.data ?? []).map(row => `(${row.x}, ${row.y})`).join(', ');
		}
		const color = this.spec.style?.color && this.spec.style.color !== 'auto' ? this.spec.style.color : undefined;
		rows.push({ source: primary, color, complexView: this.spec.style?.complexView, fieldData: this.spec.fieldData, result: null });
		for (const entry of this.spec.expressions ?? []) {
			rows.push({
				source: entry.function ?? '',
				color: entry.color,
				placement: entry.placement,
				complexView: entry.complexView,
				fieldData: entry.fieldData,
				result: null,
			});
		}
		return rows;
	}

	render(): void {
		this.containerEl.empty();
		this.shellEl = this.containerEl.createDiv({
			cls: `mathgraph-modal-shell mathgraph-modal mg-builder ${mathgraphUiClassName()}`,
		});

		const header = this.shellEl.createDiv({ cls: 'mathgraph-modal-header' });
		const textWrap = header.createDiv({ cls: 'mathgraph-modal-header-text' });
		textWrap.createDiv({ cls: 'mathgraph-modal-title', text: this.options.mode === 'edit' ? 'Edit graph' : 'New graph' });

		const body = this.shellEl.createDiv({ cls: 'mg-builder-body' });
		this.formEl = body.createDiv({ cls: 'mg-builder-form mathgraph-modal-body-scroll' });
		const previewCol = body.createDiv({ cls: 'mg-builder-preview' });
		this.renderPreviewColumn(previewCol);
		this.renderFooter();

		this.renderExpressionsSection();
		this.paramsEl = this.formEl.createDiv({ cls: 'mg-section mg-params-section' });
		this.renderTitleField();
		this.windowEl = this.collapsible('Window', false);
		this.pointsEl = this.collapsible('Points', (this.spec.points?.length ?? 0) > 0);
		this.appearanceEl = this.collapsible('Appearance', false);
		const sizeEl = this.collapsible('Size', false);
		this.renderSizeSection(sizeEl);

		this.analyzeAll();
		// The mode section was drawn before the rows were analysed; redraw it with the solution known.
		this.renderModeSection();
		this.refreshDependentSections(true);
		this.schedulePreview(0);
		window.setTimeout(() => {
			// Heights measured before the modal was laid out are wrong — re-measure once visible.
			this.rows[0]?.el?.input.focus();
		}, 30);
	}

	destroy(): void {
		if (this.previewTimer !== null) {
			window.clearTimeout(this.previewTimer);
		}
		this.containerEl.empty();
	}

	/* ── Layout helpers ────────────────────────────────────────────────── */

	private collapsible(title: string, open: boolean): HTMLElement {
		const details = this.formEl.createEl('details', { cls: 'mg-section mg-collapsible' });
		details.open = open;
		const summary = details.createEl('summary', { cls: 'mg-collapsible-summary' });
		summary.createSpan({ cls: 'mg-collapsible-title', text: title });
		return details.createDiv({ cls: 'mg-collapsible-body' });
	}

	private field(parent: HTMLElement, label: string, cls = ''): HTMLElement {
		const row = parent.createDiv({ cls: `mg-field ${cls}`.trim() });
		row.createEl('label', { cls: 'mg-field-label', text: label });
		return row;
	}

	private textInput(parent: HTMLElement, value: string, placeholder: string, onInput: (value: string) => void, cls = ''): HTMLInputElement {
		const input = parent.createEl('input', { type: 'text', cls: `mathgraph-input mg-input ${cls}`.trim(), value });
		input.placeholder = placeholder;
		input.addEventListener('input', () => onInput(input.value));
		return input;
	}

	private toggle(parent: HTMLElement, label: string, checked: boolean, onChange: (value: boolean) => void): void {
		const wrap = parent.createEl('label', { cls: 'mg-toggle' });
		const box = wrap.createEl('input', { type: 'checkbox' });
		box.checked = checked;
		wrap.createSpan({ cls: 'mg-toggle-track' });
		wrap.createSpan({ cls: 'mg-toggle-label', text: label });
		box.addEventListener('change', () => onChange(box.checked));
	}

	private select(parent: HTMLElement, value: string, choices: Array<[string, string]>, onChange: (value: string) => void): HTMLSelectElement {
		const sel = parent.createEl('select', { cls: 'mathgraph-select mg-select' });
		for (const [v, label] of choices) {
			sel.createEl('option', { value: v, text: label });
		}
		sel.value = value;
		sel.addEventListener('change', () => onChange(sel.value));
		return sel;
	}

	private stepper(parent: HTMLElement, label: string, initial: number, step: number, apply: (next: number) => number): void {
		const group = this.field(parent, label);
		const stepper = group.createDiv({ cls: 'mathgraph-stepper' });
		const format = (value: number) => String(Number.parseFloat(value.toFixed(2)));
		const minus = stepper.createEl('button', { type: 'button', cls: 'mathgraph-stepper-btn', text: '−', attr: { 'aria-label': `Decrease ${label}` } });
		const input = stepper.createEl('input', { type: 'text', cls: 'mathgraph-input mathgraph-stepper-value', value: format(initial) });
		const plus = stepper.createEl('button', { type: 'button', cls: 'mathgraph-stepper-btn', text: '+', attr: { 'aria-label': `Increase ${label}` } });
		const current = () => {
			const parsed = Number.parseFloat(input.value);
			return Number.isFinite(parsed) ? parsed : initial;
		};
		const set = (next: number) => {
			input.value = format(apply(next));
			this.schedulePreview();
		};
		minus.addEventListener('click', () => set(current() - step));
		plus.addEventListener('click', () => set(current() + step));
		input.addEventListener('change', () => set(current()));
	}

	/* ── Footer ────────────────────────────────────────────────────────── */

	private renderFooter(): void {
		const footer = this.shellEl.createDiv({ cls: 'mathgraph-modal-footer' });
		footer.createEl('button', {
			type: 'button',
			text: 'Cancel',
			cls: 'mathgraph-button mathgraph-button-secondary',
		}).addEventListener('click', () => this.host.close());
		footer.createEl('button', {
			type: 'button',
			text: this.options.mode === 'edit' ? 'Save graph' : 'Insert graph',
			cls: 'mathgraph-button mathgraph-button-primary mod-cta',
		}).addEventListener('click', () => void this.submit());
	}

	/* ── Data files ────────────────────────────────────────────────────── */

	private async pickDataFile(target?: ExpressionRow): Promise<void> {
		const path = await pickVaultFile(['csv', 'tsv', 'txt', 'dat'], 'Pick a data table (columns x, y, z, value)…');
		if (!path) {
			return;
		}
		if (target) {
			target.fieldData = path;
		} else {
			this.addDataFile(path);
		}
		this.afterDataChange();
	}

	/**
	 * Each data file is its own colour cube. The first one takes the first panel (an
	 * expression already there moves to its right); later ones go to the right of the
	 * previous expression, which the row's placement menu can change.
	 */
	private addDataFile(path: string): void {
		if (!this.rows.some(row => row.fieldData)) {
			const first = this.rows[0];
			const firstKind = first?.result && !isExprError(first.result) ? first.result.kind : null;
			if (first?.source.trim() && firstKind !== 'field3d') {
				this.setPlacement(first, 'right');
				this.addRow(0);
			}
			this.rows[0].fieldData = path;
			if (!THREE_D_TYPES.includes(this.spec.type)) {
				this.spec.type = 'surface3d';
			}
			return;
		}
		let row = this.rows.find(candidate => !candidate.source.trim() && !candidate.fieldData);
		if (!row) {
			this.addRow(this.rows.length);
			row = this.rows[this.rows.length - 1];
		}
		row.fieldData = path;
		if (this.rows.indexOf(row) > 0 && (row.placement ?? 'same') === 'same') {
			this.setPlacement(row, 'right');
		}
	}

	private removeDataFile(row: ExpressionRow): void {
		row.fieldData = undefined;
		if (!row.source.trim()) {
			const index = this.rows.indexOf(row);
			if (index > 0) {
				this.removeRow(row);
			} else if (this.rows.length > 1) {
				// Undo what the first data file did: the next expression becomes the main one again.
				this.rows[1].placement = undefined;
				this.removeRow(row);
			}
		}
		this.afterDataChange();
	}

	private setPlacement(row: ExpressionRow, placement: ExpressionPlacement): void {
		row.placement = placement;
		if (row.el) {
			row.el.placement.value = placement;
		}
	}

	private afterDataChange(): void {
		this.rows.forEach(row => this.renderRowData(row));
		this.analyzeAll();
		this.refreshDependentSections(true);
		this.schedulePreview(0);
	}

	/** "Data file · path · Change… · ×" inside a row that draws a data file. */
	private renderRowData(row: ExpressionRow): void {
		const el = row.el?.data;
		if (!el) {
			return;
		}
		el.empty();
		const path = row.fieldData?.trim();
		el.toggleClass('is-hidden', !path);
		row.el?.wrap.toggleClass('has-data', Boolean(path));
		if (!path) {
			return;
		}
		el.createSpan({ cls: 'mg-data-chip-label', text: 'Data file' });
		// The file name matters most; the folder (often long, maybe right-to-left) is on hover.
		const name = path.split('/').pop() || path;
		el.createSpan({ cls: 'mg-data-chip-path', text: name, attr: { title: path, dir: 'auto' } });
		if (canPickVaultFile()) {
			el.createEl('button', { type: 'button', cls: 'mg-data-chip-button', text: 'Change…' })
				.addEventListener('click', () => void this.pickDataFile(row));
		}
		el.createEl('button', { type: 'button', cls: 'mg-icon-button', text: '×', attr: { 'aria-label': 'Remove data file', title: 'Remove data file' } })
			.addEventListener('click', () => this.removeDataFile(row));
	}

	/* ── Expressions ───────────────────────────────────────────────────── */

	private renderExpressionsSection(): void {
		this.modeEl = this.formEl.createDiv({ cls: 'mg-section mg-mode-section' });
		this.renderModeSection();
		const section = this.formEl.createDiv({ cls: 'mg-section mg-expr-section' });
		this.exprListEl = section.createDiv({ cls: 'mg-expr-list' });
		this.rows.forEach((row, index) => this.mountRow(row, index));

		const actions = section.createDiv({ cls: 'mg-expr-actions' });
		actions.createEl('button', {
			type: 'button',
			cls: 'mg-ghost-button',
			text: '+ Add expression',
		}).addEventListener('click', () => this.addRow(this.rows.length));
		if (canPickVaultFile()) {
			actions.createEl('button', {
				type: 'button',
				cls: 'mg-ghost-button',
				text: '+ Data file…',
				attr: { title: 'Plot a table from your vault (CSV: x, y, z, value) as a colour cube' },
			}).addEventListener('click', () => void this.pickDataFile());
		}

		const examples = section.createDiv({ cls: 'mg-examples' });
		examples.createSpan({ cls: 'mg-examples-label', text: 'Try' });
		for (const [source, label] of EXAMPLES) {
			const chip = examples.createEl('button', { type: 'button', cls: 'mg-example-chip', attr: { title: source } });
			chip.setText(label);
			chip.addEventListener('click', () => {
				const target = this.rows.find(row => !row.source.trim());
				if (target?.el) {
					target.el.input.setLatex(source);
					this.onRowInput(target);
					target.el.input.focus();
				} else {
					this.addRow(this.rows.length, source);
				}
			});
		}
	}

	private rowColor(index: number): string {
		return this.rows[index]?.color ?? paletteColor(index, isObsidianDarkTheme(this.containerEl.ownerDocument));
	}

	private mountRow(row: ExpressionRow, index: number, before?: HTMLElement): void {
		const wrap = createDivBefore(this.exprListEl, before, 'mg-expr-row');
		const line = wrap.createDiv({ cls: 'mg-expr-line' });
		const swatch = line.createEl('input', { type: 'color', cls: 'mg-expr-swatch', attr: { title: 'Line colour', 'aria-label': 'Line colour' } });
		swatch.value = toHexColor(this.rowColor(index));
		const fieldWrap = line.createDiv({ cls: 'mg-expr-field' });
		const domain = line.createEl('button', {
			type: 'button',
			cls: 'mg-icon-button mg-domain-button',
			text: '{ }',
			attr: { 'aria-label': 'Restrict domain', title: 'Restrict this expression to a range, e.g. {0 ≤ x ≤ 5}' },
		});
		const placement = line.createEl('select', {
			cls: 'mathgraph-select mg-placement-select',
			attr: { 'aria-label': 'Placement', title: 'Same axes, or a new graph below / beside the previous one' },
		});
		for (const [value, label, title] of PLACEMENT_CHOICES) {
			placement.createEl('option', { value, text: label, attr: { title } });
		}
		placement.value = row.placement ?? 'same';
		placement.addEventListener('change', () => {
			row.placement = placement.value as ExpressionPlacement;
			this.analyzeAll();
			this.refreshDependentSections();
			this.schedulePreview();
		});
		const remove = line.createEl('button', { type: 'button', cls: 'mg-icon-button', text: '×', attr: { 'aria-label': 'Remove expression', title: 'Remove' } });
		const data = wrap.createDiv({ cls: 'mg-data-chip mg-row-data is-hidden' });
		const meta = wrap.createDiv({ cls: 'mg-expr-meta' });
		const note = meta.createDiv({ cls: 'mg-expr-note' });
		const complexView = meta.createEl('select', {
			cls: 'mathgraph-select mg-complex-view-select is-hidden',
			attr: { 'aria-label': 'Complex function view', title: 'Draw this complex function as a 2D colour plot or a 3D surface' },
		});
		for (const [value, label, title] of COMPLEX_VIEW_CHOICES) {
			complexView.createEl('option', { value, text: label, attr: { title } });
		}
		complexView.value = row.complexView ?? 'domain';
		complexView.addEventListener('change', () => {
			row.complexView = complexView.value as ComplexView;
			this.analyzeAll();
			this.refreshDependentSections(true);
			this.schedulePreview(0);
		});
		const badge = meta.createDiv({ cls: 'mg-kind-badge' });
		const input = createMathInput(fieldWrap, {
			value: row.source,
			placeholder: index === 0 ? '\\text{Type an equation, e.g. } y=x^2' : '',
			ariaLabel: `Expression ${index + 1}`,
			onInput: () => this.onRowInput(row),
			onEnter: () => this.addRow(this.rows.indexOf(row) + 1),
			onBackspaceEmpty: () => {
				if (this.rows.length <= 1) {
					return;
				}
				const at = this.rows.indexOf(row);
				this.removeRow(row);
				this.rows[Math.max(0, at - 1)]?.el?.input.focus();
			},
		});
		row.el = { wrap, input, swatch, note, badge, domain, placement, complexView, data };
		this.renderRowData(row);
		placement.toggleClass('is-hidden', index === 0);
		domain.addEventListener('click', () => {
			const result = row.result && !isExprError(row.result) ? row.result : null;
			const v = result ? domainVariable(result) : 'x';
			input.appendLatex(`\\left\\lbrace\\placeholder{}\\le ${safeLatex(v)}\\le\\placeholder{}\\right\\rbrace`);
		});

		swatch.addEventListener('input', () => {
			row.color = swatch.value;
			this.syncSpecFromRows();
			this.schedulePreview();
		});
		remove.addEventListener('click', () => {
			if (this.rows.length === 1) {
				input.setLatex('');
				this.onRowInput(row);
				return;
			}
			this.removeRow(row);
		});
	}

	private addRow(index: number, source = ''): void {
		const row: ExpressionRow = { source, result: null };
		this.rows.splice(index, 0, row);
		const before = this.rows[index + 1]?.el?.wrap;
		this.mountRow(row, index, before);
		this.refreshRowColors();
		this.onRowInput(row);
		row.el?.input.focus();
	}

	private removeRow(row: ExpressionRow): void {
		const index = this.rows.indexOf(row);
		if (index < 0) {
			return;
		}
		this.rows.splice(index, 1);
		row.el?.wrap.remove();
		this.refreshRowColors();
		this.analyzeAll();
		this.refreshDependentSections();
		this.schedulePreview();
	}

	private refreshRowColors(): void {
		this.rows.forEach((row, index) => {
			if (row.el && !row.color) {
				row.el.swatch.value = toHexColor(this.rowColor(index));
			}
			row.el?.input.el.setAttr('aria-label', `Expression ${index + 1}`);
			row.el?.placement.toggleClass('is-hidden', index === 0);
		});
	}

	private onRowInput(row: ExpressionRow): void {
		row.source = row.el ? row.el.input.getLatex() : row.source;
		this.analyzeAll();
		this.refreshDependentSections();
		this.updateEquationStatus();
		this.schedulePreview();
	}

	/** Analyse every row, update its typeset preview and badge, and sync the spec. */
	private analyzeAll(): void {
		// 2D and 3D can't share axes, but may sit in different panels.
		const panelOfRow = new Map<number, number>();
		assignPanels(this.rows.map((row, index) => (index === 0 ? undefined : row.placement)))
			.forEach((cell, panel) => cell.indices.forEach(i => panelOfRow.set(i, panel)));
		const panelDims = new Map<number, number>();
		// A colour cube fills its box, so it can't share a panel with anything.
		const panelUsed = new Set<number>();
		const panelCube = new Set<number>();
		const claimCube = (index: number, isCube: boolean): boolean => {
			const panel = panelOfRow.get(index) ?? 0;
			if ((isCube && panelUsed.has(panel)) || panelCube.has(panel)) {
				return false;
			}
			panelUsed.add(panel);
			if (isCube) {
				panelCube.add(panel);
			}
			return true;
		};
		const cubeClash = 'A colour cube needs its own graph. Choose “Below” or “Right” for this row.';
		const diffEqMode = this.mode() !== 'plot';
		this.rows.forEach((row, index) => {
			const source = row.source.trim();
			row.result = source ? analyzeForSpec(this.spec, source) : null;
			if (diffEqMode && source && looksLikeDerivative(source)) {
				// A derivative here means the equation was typed into the solution row.
				row.result = { ok: false, input: source, error: 'This is the equation — type it in the Equation box above. Here, type its solution, e.g. y = cos(x).' };
			}
			const el = row.el;
			if (!el) {
				return;
			}
			el.wrap.removeClass('is-error', 'is-empty');
			el.complexView.addClass('is-hidden');
			if (!row.result && row.fieldData) {
				// Data without a formula: a colour cube, named after the file.
				const panel = panelOfRow.get(index) ?? 0;
				if (!claimCube(index, true) || (panelDims.has(panel) && panelDims.get(panel) !== 3)) {
					el.wrap.addClass('is-error');
					el.note.setText(cubeClash);
					el.badge.setText('');
					return;
				}
				panelDims.set(panel, 3);
				el.note.empty();
				el.domain.addClass('is-hidden');
				el.badge.setText('Colour cube from data');
				el.badge.setAttr('data-kind', 'field3d');
				return;
			}
			if (!row.result) {
				el.wrap.addClass('is-empty');
				el.note.empty();
				el.badge.setText('');
				return;
			}
			if (isExprError(row.result)) {
				el.wrap.addClass('is-error');
				el.note.setText(row.result.error);
				el.badge.setText('');
				return;
			}
			const analysis = row.result;
			const panel = panelOfRow.get(index) ?? 0;
			const panelDim = panelDims.get(panel);
			el.complexView.toggleClass('is-hidden', analysis.kind !== 'complexDomain');
			const dim = this.effectiveDim(analysis, row);
			if (panelDim === undefined) {
				panelDims.set(panel, dim);
			} else if (dim !== panelDim) {
				el.wrap.addClass('is-error');
				el.note.setText(`Can't mix 2D and 3D on one set of axes — this is a ${dim === 3 ? '3D graph' : '2D graph'}. Choose “Below” or “Right” to give it its own graph.`);
				el.badge.setText('');
				return;
			}
			if (!claimCube(index, analysis.kind === 'field3d' || Boolean(row.fieldData))) {
				el.wrap.addClass('is-error');
				el.note.setText(cubeClash);
				el.badge.setText('');
				return;
			}
			el.note.empty();
			el.domain.toggleClass('is-hidden', !DOMAIN_KINDS.has(analysis.kind) || hasRestriction(analysis.body ?? analysis.ast));
			el.badge.setText(describeAnalysis(analysis));
			el.badge.setAttr('data-kind', analysis.kind);
			void index;
		});
		this.syncSpecFromRows();
	}

	private primaryAnalysis(): ExprAnalysis | null {
		const result = this.rows[0]?.result;
		return result && !isExprError(result) ? result : null;
	}

	/** Write rows back into the spec (function, expressions, type, legacy mirrors). */
	private syncSpecFromRows(): void {
		const primary = this.rows[0];
		setUserFunction(this.spec, primary?.source ?? '');
		this.spec.style = this.spec.style ?? {};
		this.spec.style.color = primary?.color ?? 'auto';
		if (isComplexSurfaceView(primary?.complexView)) {
			this.spec.style.complexView = primary.complexView;
		} else {
			delete this.spec.style.complexView;
		}
		if (primary?.fieldData) {
			this.spec.fieldData = primary.fieldData;
		} else {
			delete this.spec.fieldData;
		}
		this.spec.expressions = this.rows.slice(1)
			.filter(row => row.source.trim() || row.fieldData)
			.map(row => {
				const entry: GraphExpressionEntry = { function: row.source.trim() };
				if (row.fieldData) {
					entry.fieldData = row.fieldData;
				}
				if (row.color) {
					entry.color = row.color;
				}
				if (row.placement && row.placement !== 'same') {
					entry.placement = row.placement;
				}
				if (isComplexSurfaceView(row.complexView)) {
					entry.complexView = row.complexView;
				}
				return entry;
			});
		applyPrimaryAnalysis(this.spec, this.primaryAnalysis());
	}

	/* ── Parameters (sliders) ──────────────────────────────────────────── */

	private detectedParams(): string[] {
		const out: string[] = [];
		const add = (name: string) => {
			if (!out.includes(name)) {
				out.push(name);
			}
		};
		for (const row of this.rows) {
			if (row.result && !isExprError(row.result)) {
				// t of a PDE solution u(x, t) is an axis, not a slider.
				const timeAxis = this.spec.type === 'pde' && resolvePdeSolution(row.result) !== null;
				row.result.params.filter(name => !(timeAxis && name === 't')).forEach(add);
			}
		}
		const eq = this.parsedEquation();
		if (eq) {
			eq.params.forEach(add);
		}
		return out;
	}

	/** Dimension the row is drawn in (PDE and complex views can turn 2D input into 3D and back). */
	private effectiveDim(analysis: ExprAnalysis, row?: ExpressionRow): number {
		if (this.spec.type === 'pde' && resolvePdeSolution(analysis)) {
			return (this.spec.view ?? '3d') === '3d' ? 3 : 2;
		}
		if (analysis.kind === 'complexDomain') {
			return isComplexSurfaceView(row?.complexView) ? 3 : 2;
		}
		return analysis.dim;
	}

	/* ── ODE / PDE mode ────────────────────────────────────────────────── */

	private mode(): BuilderMode {
		return this.spec.type === 'ode' ? 'ode' : this.spec.type === 'pde' ? 'pde' : 'plot';
	}

	private parsedEquation() {
		const mode = this.mode();
		if (mode === 'plot' || !this.spec.equation?.trim()) {
			return null;
		}
		const eq = parseDifferentialEquation(this.spec.equation, mode);
		return isDiffEqError(eq) ? null : eq;
	}

	private setMode(mode: BuilderMode): void {
		if (mode === this.mode()) {
			return;
		}
		if (mode === 'plot') {
			this.spec.type = 'function2d';
			this.spec.equation = '';
			delete this.spec.view;
		} else {
			this.spec.type = mode;
			this.spec.view = mode === 'ode' ? '2d' : (this.spec.view ?? '3d');
		}
		this.analyzeAll();
		if (mode === 'plot') {
			applyPrimaryAnalysis(this.spec, this.primaryAnalysis());
		}
		this.renderModeSection();
		this.refreshDependentSections(true);
		this.schedulePreview(0);
		if (mode !== 'plot') {
			// The equation comes first; a just-created field may miss the first click.
			this.equationInput?.focus();
		}
	}

	private renderModeSection(): void {
		const el = this.modeEl;
		el.empty();
		const mode = this.mode();
		const tabs = el.createDiv({ cls: 'mg-mode-tabs', attr: { role: 'tablist' } });
		const choices: Array<[BuilderMode, string, string]> = [
			['plot', 'Plot', 'Functions, curves, regions, surfaces'],
			['ode', 'ODE', 'Ordinary differential equation + its solution'],
			['pde', 'PDE', 'Partial differential equation + its solution'],
		];
		for (const [value, label, title] of choices) {
			const tab = tabs.createEl('button', { type: 'button', cls: `mg-mode-tab${value === mode ? ' is-active' : ''}`, text: label, attr: { title, role: 'tab', 'aria-selected': String(value === mode) } });
			tab.addEventListener('click', () => this.setMode(value));
		}
		this.equationStatusEl = null;
		this.equationInput = null;
		if (mode === 'plot') {
			return;
		}

		const field = el.createDiv({ cls: 'mg-equation-field' });
		field.createDiv({ cls: 'mg-field-label', text: 'Equation' });
		const input = createMathInput(field.createDiv({ cls: 'mg-expr-field' }), {
			value: this.spec.equation ?? '',
			placeholder: mode === 'ode' ? "y''+y=0" : 'u_t=k\\,u_{xx}',
			ariaLabel: 'Differential equation',
			onInput: latex => {
				this.spec.equation = latex;
				this.refreshDependentSections();
				this.updateEquationStatus();
				this.renderModeOptions(options);
				this.schedulePreview();
			},
		});
		this.equationInput = input;
		this.equationStatusEl = el.createDiv({ cls: 'mg-diffeq-status' });
		const hint = el.createDiv({ cls: 'mg-diffeq-hint' });
		hint.setText('Type the solution below:');
		const options = el.createDiv({ cls: 'mg-diffeq-options' });
		this.renderModeOptions(options);
		this.updateEquationStatus();
	}

	private renderModeOptions(el: HTMLElement): void {
		el.empty();
		const mode = this.mode();
		if (mode === 'pde') {
			const primary = this.primaryAnalysis();
			const timeSolution = primary ? resolvePdeSolution(primary) : null;
			const grid = el.createDiv({ cls: 'mg-grid-2' });
			const view = this.field(grid, 'Show');
			this.select(view, this.spec.view ?? '3d', [
				['3d', timeSolution ? 'Surface u(x, t)' : '3D surface'],
				['2d', timeSolution ? 'Snapshots in time (2D)' : '2D slice'],
			], value => {
				this.spec.view = value as '2d' | '3d';
				this.analyzeAll();
				this.refreshDependentSections(true);
				this.renderModeOptions(el);
				this.schedulePreview(0);
			});
			if ((this.spec.view ?? '3d') === '2d' && timeSolution) {
				const times = this.field(grid, 'At times t =');
				this.textInput(times, this.spec.pdeTimes ?? '', 'auto: 5 evenly spaced', value => {
					this.spec.pdeTimes = value;
					this.schedulePreview();
				});
			}
		} else if (mode === 'ode') {
			const eq = this.parsedEquation();
			if (eq?.slope) {
				const toggles = el.createDiv({ cls: 'mg-toggle-row' });
				this.toggle(toggles, 'Direction field', Boolean(this.spec.style?.slopeField), value => {
					this.spec.style = this.spec.style ?? {};
					this.spec.style.slopeField = value;
					this.schedulePreview();
				});
			}
		}
	}

	/** Check the solution against the equation and say so under the equation field. */
	private updateEquationStatus(): void {
		const el = this.equationStatusEl;
		if (!el) {
			return;
		}
		el.empty();
		el.className = 'mg-diffeq-status';
		const mode = this.mode();
		if (mode === 'plot' || !this.spec.equation?.trim()) {
			return;
		}
		const eq = parseDifferentialEquation(this.spec.equation, mode);
		if (isDiffEqError(eq)) {
			el.addClass('is-error');
			el.setText(eq.error);
			return;
		}
		const primary = this.primaryAnalysis();
		const body = primary?.body;
		if (!primary || !body) {
			el.setText(primary ? 'This kind of solution can’t be checked automatically.' : 'Now type the solution below.');
			return;
		}
		const scope: Record<string, number> = {};
		for (const name of [...this.detectedParams(), ...primary.params]) {
			scope[name] = parameterValue(this.spec, name);
		}
		const range = (key: 'x' | 'y', fallback: [number, number]): [number, number] => {
			const r = this.spec.ranges?.[key];
			const a = parseNumber(r?.[0]);
			const b = parseNumber(r?.[1]);
			return a !== null && b !== null && a < b ? [a, b] : fallback;
		};
		const xVar = primary.vars[0] ?? 'x';
		const result = checkSolution(eq, { body, vars: primary.vars, symbols: freeSymbols(body) }, scope, name => {
			if (name === 't' && mode === 'pde') {
				const [a, b] = pdeTimeRange(this.spec).map(v => parseNumber(v) ?? 0);
				return a < b ? [a, b] : [0, 2];
			}
			if (name === xVar || name === eq.independents[0]) {
				return range('x', [-3, 3]);
			}
			if (name === 'y') {
				return range('y', [-3, 3]);
			}
			return [-2, 2];
		});
		el.addClass(result.status === 'ok' ? 'is-ok' : result.status === 'fail' ? 'is-error' : 'is-unknown');
		el.setText(`${result.status === 'ok' ? '✓ ' : result.status === 'fail' ? '✗ ' : ''}${result.message}`);
	}

	private refreshDependentSections(force = false): void {
		const params = this.detectedParams();
		const paramSignature = params.join(',');
		if (force || paramSignature !== this.paramSignature) {
			this.paramSignature = paramSignature;
			this.renderParamsSection(params);
		}
		const analysis = this.primaryAnalysis();
		const layoutSignature = [
			graphUses3dPoints(this.spec) ? '3d' : '2d',
			this.spec.type,
			analysis?.vars.join('') ?? '',
			analysis?.dependent ?? '',
		].join('|');
		if (force || layoutSignature !== this.layoutSignature) {
			this.layoutSignature = layoutSignature;
			this.renderWindowSection();
			this.renderPointsSection();
			this.renderAppearanceSection();
		}
	}

	private renderParamsSection(params: string[]): void {
		const el = this.paramsEl;
		el.empty();
		el.toggleClass('is-hidden', params.length === 0);
		if (params.length === 0) {
			return;
		}
		const head = el.createDiv({ cls: 'mg-section-head' });
		head.createSpan({ cls: 'mg-section-title', text: 'Parameters' });
		this.spec.parameters = this.spec.parameters ?? {};
		this.spec.sliders = this.spec.sliders ?? {};
		for (const name of params) {
			if (this.spec.parameters[name] === undefined || this.spec.parameters[name] === '') {
				this.spec.parameters[name] = '1';
			}
			const value = parseNumber(this.spec.parameters[name]) ?? 1;
			const stored = this.spec.sliders[name];
			let min = stored?.min ?? Math.min(-10, Math.floor(value));
			let max = stored?.max ?? Math.max(10, Math.ceil(value));
			const row = el.createDiv({ cls: 'mg-param-row' });
			const label = row.createDiv({ cls: 'mg-param-name' });
			renderMathInto(label, `${safeLatex(name)} =`, `${prettySymbol(name)} =`);
			const valueInput = row.createEl('input', { type: 'text', cls: 'mathgraph-input mg-param-value', value: this.spec.parameters[name] });
			const minInput = row.createEl('input', { type: 'text', cls: 'mathgraph-input mg-param-bound', value: String(min), attr: { 'aria-label': `${name} minimum` } });
			const slider = row.createEl('input', { type: 'range', cls: 'mg-param-slider', attr: { 'aria-label': `${name} slider` } });
			const maxInput = row.createEl('input', { type: 'text', cls: 'mathgraph-input mg-param-bound', value: String(max), attr: { 'aria-label': `${name} maximum` } });
			const applyBounds = () => {
				slider.min = String(min);
				slider.max = String(max);
				slider.step = String(niceSliderStep(min, max));
			};
			applyBounds();
			slider.value = String(value);
			const saveBounds = () => {
				this.spec.sliders = this.spec.sliders ?? {};
				this.spec.sliders[name] = { min, max };
			};
			slider.addEventListener('input', () => {
				valueInput.value = trimNumber(Number.parseFloat(slider.value));
				this.spec.parameters![name] = valueInput.value;
				this.schedulePreview(0);
			});
			valueInput.addEventListener('input', () => {
				this.spec.parameters![name] = valueInput.value.trim();
				const parsed = parseNumber(valueInput.value);
				if (parsed !== null) {
					if (parsed < min || parsed > max) {
						min = Math.min(min, Math.floor(parsed));
						max = Math.max(max, Math.ceil(parsed));
						minInput.value = String(min);
						maxInput.value = String(max);
						applyBounds();
						saveBounds();
					}
					slider.value = String(parsed);
				}
				this.schedulePreview();
			});
			const onBound = () => {
				const lo = parseNumber(minInput.value);
				const hi = parseNumber(maxInput.value);
				if (lo !== null && hi !== null && lo < hi) {
					min = lo;
					max = hi;
					applyBounds();
					saveBounds();
				}
			};
			minInput.addEventListener('change', onBound);
			maxInput.addEventListener('change', onBound);
		}
	}

	/* ── Title ─────────────────────────────────────────────────────────── */

	private renderTitleField(): void {
		const section = this.formEl.createDiv({ cls: 'mg-section mg-title-section' });
		const field = this.field(section, 'Title');
		this.textInput(field, this.spec.title ?? '', '', value => {
			this.spec.title = value;
			this.schedulePreview();
		});
	}

	/* ── Window ────────────────────────────────────────────────────────── */

	private renderWindowSection(): void {
		const el = this.windowEl;
		el.empty();
		const analysis = this.primaryAnalysis();
		const is3d = graphUses3dPoints(this.spec);
		const kind = analysis?.kind;
		const usesT = kind === 'polar' || kind === 'parametric2d' || kind === 'parametric3d';
		const grid = el.createDiv({ cls: 'mg-range-grid' });
		const range = (key: 'x' | 'y' | 'z' | 't', label: string, placeholder: [string, string]) => {
			const row = grid.createDiv({ cls: 'mg-range-row' });
			const name = row.createDiv({ cls: 'mg-range-name' });
			renderMathInto(name, label, label.replace(/\\/g, ''));
			const current = this.spec.ranges?.[key] ?? ['', ''];
			const set = (i: 0 | 1, value: string) => {
				this.spec.ranges = this.spec.ranges ?? {};
				const next: [string, string] = [...(this.spec.ranges[key] ?? ['', ''])] as [string, string];
				next[i] = value;
				this.spec.ranges[key] = next;
				this.schedulePreview();
			};
			this.textInput(row, current[0], placeholder[0], value => set(0, value), 'mg-range-input');
			row.createSpan({ cls: 'mg-range-sep', text: 'to' });
			this.textInput(row, current[1], placeholder[1], value => set(1, value), 'mg-range-input');
		};
		if (usesT) {
			const v = analysis?.vars[0] ?? 't';
			range('t', safeLatex(v), ['0', '2π']);
		}
		const pdeTime = this.spec.type === 'pde' && analysis ? resolvePdeSolution(analysis) : null;
		if (pdeTime) {
			// u(x, t): x and t are the inputs, u is the value axis (z in 3D, y in 2D).
			const u = safeLatex(pdeTime.dependent);
			range('x', safeLatex(pdeTime.spatial), ['auto', 'auto']);
			range('t', 't', ['0', '4']);
			range(is3d ? 'z' : 'y', u, ['auto', 'auto']);
		} else {
			// Name the axes after the expression's own variables (V_in / V_out, t / y …).
			const singleVar = (kind === 'explicit' || kind === 'complexCurve') ? analysis?.vars[0] : undefined;
			const xName = kind === 'complexDomain' ? '\\operatorname{Re}' : singleVar ? safeLatex(singleVar) : 'x';
			const yName = kind === 'complexDomain' ? '\\operatorname{Im}' : analysis?.dependent ? safeLatex(analysis.dependent) : 'y';
			range('x', xName, ['auto', 'auto']);
			range('y', yName, ['auto', 'auto']);
			if (is3d) {
				range('z', kind === 'complexDomain' ? '|f|' : 'z', ['auto', 'auto']);
			}
		}
		const samples = this.field(el, is3d ? 'Mesh resolution' : 'Minimum samples', 'mg-inline-field');
		this.textInput(samples, String(is3d ? (this.spec.samplesY ?? this.spec.samples ?? 44) : (this.spec.samples ?? '')), is3d ? '44' : 'auto', value => {
			const parsed = Number.parseInt(value, 10);
			if (is3d) {
				this.spec.samplesY = Number.isFinite(parsed) ? parsed : undefined;
				this.spec.samples = Number.isFinite(parsed) ? parsed : this.spec.samples;
			} else {
				this.spec.samples = Number.isFinite(parsed) ? parsed : undefined;
			}
			this.schedulePreview();
		}, 'mg-short-input');
	}

	/* ── Points ────────────────────────────────────────────────────────── */

	private renderPointsSection(): void {
		const el = this.pointsEl;
		el.empty();
		const is3d = graphUses3dPoints(this.spec);
		const autoY = graphSupportsAutoComputeY(this.spec);
		const autoZ = graphSupportsAutoComputeZ(this.spec);
		const list = el.createDiv({ cls: 'mg-point-list' });
		for (const point of this.spec.points ?? []) {
			this.addPointRow(list, point, is3d, autoY, autoZ);
		}
		el.createEl('button', { type: 'button', cls: 'mg-ghost-button', text: '+ Add point' })
			.addEventListener('click', () => {
				this.addPointRow(list, { x: '', y: '', label: '' }, is3d, autoY, autoZ);
				this.syncPoints(list, is3d);
			});
		this.pointWarningsEl = el.createDiv({ cls: 'mathgraph-point-warnings' });
		this.refreshPointWarnings(list, is3d);
	}

	private addPointRow(list: HTMLElement, point: GraphPoint, is3d: boolean, autoY: boolean, autoZ: boolean): void {
		const wrap = list.createDiv({ cls: 'mathgraph-point-row-wrap' });
		const row = wrap.createDiv({ cls: 'mg-point-row' });
		const sync = () => {
			this.syncPoints(list, is3d);
			this.refreshPointWarnings(list, is3d);
			this.schedulePreview();
		};
		const input = (value: string, placeholder: string, cls: string) => {
			const el = row.createEl('input', { type: 'text', cls: `mathgraph-input mg-input ${cls}`, value, attr: { placeholder } });
			el.addEventListener('input', sync);
		};
		input(point.x ?? '', 'x', 'mg-pt-x');
		input(point.y ?? '', autoY ? 'y = auto' : 'y', 'mg-pt-y');
		if (is3d) {
			input(point.z ?? '', autoZ ? 'z = auto' : 'z', 'mg-pt-z');
		}
		input(point.label ?? '', 'label', 'mg-pt-label');
		const coords = row.createEl('label', { cls: 'mg-pt-coords', attr: { title: 'Show coordinates on the graph' } });
		const box = coords.createEl('input', { type: 'checkbox', cls: 'mg-pt-show' });
		box.checked = Boolean(point.showValue);
		coords.createSpan({ text: '(x, y)' });
		box.addEventListener('change', sync);
		row.createEl('button', { type: 'button', cls: 'mg-icon-button', text: '×', attr: { 'aria-label': 'Remove point' } })
			.addEventListener('click', () => {
				wrap.remove();
				sync();
			});
		wrap.createDiv({ cls: 'mathgraph-point-status' });
	}

	private syncPoints(list: HTMLElement, is3d: boolean): void {
		const points: GraphPoint[] = [];
		const autoY = graphSupportsAutoComputeY(this.spec);
		const autoZ = graphSupportsAutoComputeZ(this.spec);
		list.querySelectorAll('.mg-point-row').forEach(row => {
			const get = (cls: string) => (row.querySelector(`.${cls}`) as HTMLInputElement | null)?.value.trim() ?? '';
			const x = get('mg-pt-x');
			const y = get('mg-pt-y');
			const z = is3d ? get('mg-pt-z') : undefined;
			const label = get('mg-pt-label');
			const showValue = (row.querySelector('.mg-pt-show') as HTMLInputElement | null)?.checked;
			if (!x || (!autoY && !y) || (is3d && !autoZ && !z) || (is3d && autoZ && !y)) {
				return;
			}
			const entry: GraphPoint = { x, y, label: label || undefined, showValue: showValue || undefined };
			if (is3d) {
				entry.z = z || undefined;
			}
			points.push(entry);
		});
		this.spec.points = attachComputedCoordinates(this.spec, points);
	}

	private refreshPointWarnings(list: HTMLElement, is3d: boolean): void {
		this.syncPoints(list, is3d);
		let index = 0;
		list.querySelectorAll('.mathgraph-point-row-wrap').forEach(wrap => {
			const status = wrap.querySelector('.mathgraph-point-status');
			const x = (wrap.querySelector('.mg-pt-x') as HTMLInputElement | null)?.value.trim();
			if (!(status instanceof HTMLElement)) {
				return;
			}
			status.empty();
			status.className = 'mathgraph-point-status';
			if (!x) {
				return;
			}
			const point = this.spec.points?.[index++];
			const analysis = point ? analyzeGraphPoint(this.spec, point) : null;
			if (analysis?.statusText) {
				status.setText(analysis.statusText);
				status.addClass(analysis.status === 'not-on-graph'
					? 'mathgraph-point-status-warning'
					: analysis.status === 'could-not-evaluate' ? 'mathgraph-point-status-error' : 'mathgraph-point-status-computed');
			}
		});
		if (this.pointWarningsEl) {
			this.pointWarningsEl.empty();
			const warning = summarizeGraphPointWarnings(this.spec);
			if (warning) {
				this.pointWarningsEl.createDiv({ cls: 'mathgraph-point-warning-banner', text: warning });
			}
		}
	}

	/* ── Appearance ────────────────────────────────────────────────────── */

	private renderAppearanceSection(): void {
		const el = this.appearanceEl;
		el.empty();
		hydrateGraphStyle(this.spec);
		const style = () => {
			this.spec.style = this.spec.style ?? {};
			return this.spec.style;
		};
		const is3d = graphUses3dPoints(this.spec);
		const toggles = el.createDiv({ cls: 'mg-toggle-row' });
		this.toggle(toggles, 'Show equations', this.spec.style?.showLegend !== false, value => {
			style().showLegend = value;
			this.schedulePreview();
		});
		if (!is3d) {
			this.toggle(toggles, 'Grid', gridEnabledForGraph(this.spec), value => {
				style().grid = value;
				this.schedulePreview();
			});
		}

		const grid = el.createDiv({ cls: 'mg-grid-2' });
		const isCube = this.rows.some(row => row.fieldData || (row.result && !isExprError(row.result) && row.result.kind === 'field3d'));
		if (isCube) {
			this.renderColourCubeFields(el, grid, style);
		} else if (is3d) {
			const surf = this.field(grid, 'Surface');
			this.select(surf, resolveSurfaceStyle(this.spec), [
				['colored', 'Colour map'], ['solid', 'Solid shaded'], ['wireframe', 'Wireframe'],
			], value => {
				style().surfaceStyle = value as SurfaceStyle;
				// Wireframes have their own colouring options.
				this.renderAppearanceSection();
				this.schedulePreview();
			});
			if (resolveSurfaceStyle(this.spec) === 'wireframe') {
				const wire = this.field(grid, 'Wire colour');
				this.select(wire, this.spec.style?.wireColoring ?? 'colormap', [
					['colormap', 'Colour map (by height)'], ['single', 'Line colour'],
				], value => {
					style().wireColoring = value as 'colormap' | 'single';
					this.schedulePreview();
				});
				this.toggle(toggles, 'See-through mesh', this.spec.style?.seeThrough === true, value => {
					style().seeThrough = value;
					this.schedulePreview();
				});
			}
			const cmap = this.field(grid, 'Colour map');
			this.select(cmap, this.spec.style?.colormap ?? 'heat', [
				['heat', 'Heat'], ['viridis', 'Viridis'], ['hot', 'Hot'], ['jet', 'Jet'],
			], value => {
				style().colormap = value as ColormapName;
				this.schedulePreview();
			});
		}
		if (is3d || isCube) {
			const rotation = resolveGraphRotation(this.spec);
			const az = this.field(grid, 'Azimuth °');
			this.textInput(az, String(rotation.azimuth), '45', value => {
				const parsed = Number.parseFloat(value);
				if (Number.isFinite(parsed)) {
					this.spec.rotation = { ...resolveGraphRotation(this.spec), azimuth: normalizeAzimuthDeg(parsed) };
					this.schedulePreview();
				}
			});
			const elv = this.field(grid, 'Elevation °');
			this.textInput(elv, String(rotation.elevation), '28', value => {
				const parsed = Number.parseFloat(value);
				if (Number.isFinite(parsed)) {
					this.spec.rotation = { ...resolveGraphRotation(this.spec), elevation: clampElevationDeg(parsed) };
					this.schedulePreview();
				}
			});
		} else {
			const width = this.field(grid, 'Line width');
			this.textInput(width, this.spec.style?.width ?? '', 'very thick', value => {
				style().width = value;
				this.schedulePreview();
			});
			// Dashed gray helper lines, like \draw[dashed,gray] in TikZ.
			const guides = el.createDiv({ cls: 'mg-grid-2' });
			const gx = this.field(guides, 'Dashed lines at x =');
			this.textInput(gx, this.spec.style?.guides?.x ?? '', 'e.g. π, 2π', value => {
				style().guides = { ...(style().guides ?? {}), x: value };
				this.schedulePreview();
			});
			const gy = this.field(guides, 'Dashed lines at y =');
			this.textInput(gy, this.spec.style?.guides?.y ?? '', 'e.g. -1, 1', value => {
				style().guides = { ...(style().guides ?? {}), y: value };
				this.schedulePreview();
			});
		}

		const steppers = el.createDiv({ cls: 'mg-grid-2' });
		this.stepper(steppers, 'Axis width', resolveAxisLineWidth(this.spec), 0.2, next => {
			style().axisWidth = clampAxisLineWidth(next);
			return style().axisWidth ?? next;
		});
		this.stepper(steppers, 'Label size', resolveLabelFontSize(this.spec), 1, next => {
			style().labelFontSize = clampLabelFontSize(next);
			return style().labelFontSize ?? next;
		});

		const labels = el.createDiv({ cls: 'mg-grid-3' });
		const axes: Array<'x' | 'y' | 'z'> = is3d ? ['x', 'y', 'z'] : ['x', 'y'];
		for (const axis of axes) {
			const field = this.field(labels, `${axis.toUpperCase()}-axis label`);
			this.textInput(field, this.spec.labels?.[axis] ?? '', axis, value => {
				this.spec.labels = this.spec.labels ?? {};
				this.spec.labels[axis] = value;
				this.schedulePreview();
			});
		}
	}

	/** Colour cube: data file, colour map, colour bar label and value range. */
	private renderColourCubeFields(el: HTMLElement, grid: HTMLElement, style: () => GraphStyle): void {
		const colorbar = () => {
			style().colorbar = style().colorbar ?? {};
			return style().colorbar as ColorbarStyle;
		};
		const cmap = this.field(grid, 'Colour map');
		this.select(cmap, this.spec.style?.colorbar?.colormap ?? 'jet', [
			['jet', 'Jet'], ['viridis', 'Viridis'], ['heat', 'Heat'], ['hot', 'Hot'],
		], value => {
			colorbar().colormap = value as ColormapName;
			this.schedulePreview();
		});
		const label = this.field(grid, 'Colour bar label');
		this.textInput(label, this.spec.style?.colorbar?.label ?? '', 'e.g. $E\\ (cm^2/s^2)$', value => {
			colorbar().label = value;
			this.schedulePreview();
		});
		const range = el.createDiv({ cls: 'mg-grid-2' });
		const lo = this.field(range, 'Colour range from');
		this.textInput(lo, this.spec.style?.colorbar?.min ?? '', 'auto', value => {
			colorbar().min = value;
			this.schedulePreview();
		});
		const hi = this.field(range, 'to');
		this.textInput(hi, this.spec.style?.colorbar?.max ?? '', 'auto', value => {
			colorbar().max = value;
			this.schedulePreview();
		});
		el.createDiv({
			cls: 'mg-diffeq-hint',
			text: 'Data files are CSV or whitespace tables with one row per sample: x, y, z, value (a header row is optional). A data file replaces the formula’s values.',
		});
	}

	/* ── Size ──────────────────────────────────────────────────────────── */

	private renderSizeSection(el: HTMLElement): void {
		el.empty();
		const size = ensureGraphSize(this.spec);
		const grid = el.createDiv({ cls: 'mg-grid-2' });
		const preset = this.field(grid, 'Figure size');
		this.select(preset, size.preset, Object.entries(GRAPH_SIZE_PRESET_LABELS) as Array<[string, string]>, value => {
			this.spec.size = applyPresetToGraphSize(value as GraphSizePreset, this.spec.size, this.spec);
			this.renderSizeSection(el);
			this.schedulePreview();
		});
		const aspect = this.field(grid, 'Shape');
		this.select(aspect, size.aspectMode ?? 'auto', [['auto', 'Fit ranges'], ['fixed', 'Fixed 16:10']], value => {
			this.spec.size = { ...ensureGraphSize(this.spec), aspectMode: value as 'auto' | 'fixed' };
			this.schedulePreview();
		});
		if (size.preset === 'custom') {
			const w = this.field(grid, 'Width');
			this.textInput(w, size.width ?? '', '15cm', value => {
				this.spec.size = { ...ensureGraphSize(this.spec), preset: 'custom', width: value.trim() };
				this.schedulePreview();
			});
			const h = this.field(grid, 'Height');
			this.textInput(h, size.height ?? '', '10cm', value => {
				this.spec.size = { ...ensureGraphSize(this.spec), preset: 'custom', height: value.trim() };
				this.schedulePreview();
			});
		}
		this.stepper(grid, 'Display zoom %', Math.round((size.displayScale ?? 1) * 100), DISPLAY_SCALE_STEP * 100, next => {
			const clamped = clampDisplayScale(next / 100);
			this.spec.size = { ...ensureGraphSize(this.spec), displayScale: clamped };
			return Math.round(clamped * 100);
		});
		void formatDisplayScaleLabel;
	}

	/* ── Live preview ──────────────────────────────────────────────────── */

	private renderPreviewColumn(col: HTMLElement): void {
		const card = col.createDiv({ cls: 'mg-preview-card' });
		this.previewFrame = card.createDiv({ cls: 'mg-preview-frame' });
		this.previewImg = this.previewFrame.createEl('img', { cls: 'mg-preview-image', attr: { alt: 'Graph preview', draggable: 'false' } });
		this.previewStatus = card.createDiv({ cls: 'mg-preview-status' });
		this.bindPreviewRotation();
	}

	/** Drag the 3D preview to orbit, exactly like the rendered graph in a note. */
	private bindPreviewRotation(): void {
		let dragging = false;
		let lastX = 0;
		let lastY = 0;
		this.previewImg.addEventListener('pointerdown', event => {
			if (!graphUses3dPoints(this.spec)) {
				return;
			}
			dragging = true;
			lastX = event.clientX;
			lastY = event.clientY;
			this.previewImg.setPointerCapture(event.pointerId);
			event.preventDefault();
		});
		this.previewImg.addEventListener('pointermove', event => {
			if (!dragging) {
				return;
			}
			const rotation = resolveGraphRotation(this.spec);
			this.spec.rotation = {
				azimuth: normalizeAzimuthDeg(rotation.azimuth - (event.clientX - lastX) * 0.5),
				elevation: clampElevationDeg(rotation.elevation + (event.clientY - lastY) * 0.35),
			};
			lastX = event.clientX;
			lastY = event.clientY;
			this.schedulePreview(0);
		});
		const end = () => {
			if (dragging) {
				dragging = false;
				this.renderAppearanceSection();
			}
		};
		this.previewImg.addEventListener('pointerup', end);
		this.previewImg.addEventListener('pointercancel', end);
	}

	private schedulePreview(delay = PREVIEW_DEBOUNCE_MS): void {
		if (this.previewTimer !== null) {
			window.clearTimeout(this.previewTimer);
		}
		this.previewTimer = window.setTimeout(() => {
			this.previewTimer = null;
			this.updatePreview();
		}, delay);
	}

	private updatePreview(): void {
		if (!this.previewImg) {
			return;
		}
		// Parameters and ranges feed the solution check too.
		this.updateEquationStatus();
		const analysis = this.primaryAnalysis();
		const anyValid = this.rows.some(row => (row.result && !isExprError(row.result)) || row.fieldData);
		// A colour cube's data file is (re)read when it is new or changed, then the preview redraws.
		if (specFieldDataPaths(this.spec).length > 0) {
			void ensureFieldData(this.spec).then(changed => {
				if (changed) {
					this.schedulePreview(0);
				}
			});
		}
		this.previewFrame.toggleClass('is-empty', !anyValid);
		this.previewStatus.empty();
		if (!anyValid) {
			this.previewImg.removeAttribute('src');
			const firstError = this.rows.find(row => row.result && isExprError(row.result))?.result;
			this.previewStatus.setText(firstError && isExprError(firstError) ? firstError.error : 'Your graph appears here as you type.');
			return;
		}
		try {
			const svg = renderFastSvg(this.spec, resolveGraphThemeColors(this.containerEl.ownerDocument), { legend: false });
			this.previewImg.src = svgDataUrl(svg);
			const is3d = graphUses3dPoints(this.spec);
			const info = analysis ? describeAnalysis(analysis) : 'Graph';
			this.previewStatus.setText(is3d ? `${info} · drag to rotate` : info);
		} catch (err) {
			this.previewStatus.setText(err instanceof Error ? err.message : 'Could not draw this graph.');
		}
	}

	/* ── Submit ────────────────────────────────────────────────────────── */

	private async submit(): Promise<void> {
		this.analyzeAll();
		const firstError = this.rows.findIndex(row => row.result && isExprError(row.result));
		if (!this.rows[0]?.source.trim() && !this.rows[0]?.fieldData) {
			showNotice('Type an expression to plot.');
			this.rows[0]?.el?.input.focus();
			return;
		}
		if (firstError >= 0) {
			const result = this.rows[firstError].result;
			showNotice(`Expression ${firstError + 1}: ${result && isExprError(result) ? result.error : 'invalid'}`);
			this.rows[firstError].el?.input.focus();
			return;
		}
		// Keep only parameters still in use.
		const used = new Set(this.detectedParams());
		const params: Record<string, string> = {};
		for (const [name, value] of Object.entries(this.spec.parameters ?? {})) {
			if (used.has(name)) {
				params[name] = value;
			}
		}
		this.spec.parameters = params;
		if (this.spec.sliders) {
			for (const name of Object.keys(this.spec.sliders)) {
				if (!used.has(name)) {
					delete this.spec.sliders[name];
				}
			}
		}

		const sizeError = validateGraphSize(ensureGraphSize(this.spec));
		if (sizeError) {
			showNotice(sizeError);
			return;
		}
		try {
			await this.host.submit(this.spec);
			const clipWarning = surfaceZRangeClipWarning(this.spec);
			if (clipWarning) {
				showNotice(clipWarning);
			}
			this.host.close();
		} catch (err) {
			showNotice(err instanceof Error ? err.message : 'Could not save graph.');
		}
	}
}

/* ── Small helpers ─────────────────────────────────────────────────────── */

/** Kinds where a trailing {a ≤ v ≤ b} restriction makes sense. */
const DOMAIN_KINDS = new Set<ExprKind>(['explicit', 'complexCurve', 'explicitX', 'polar', 'implicit', 'inequality']);

function domainVariable(analysis: ExprAnalysis): string {
	if (analysis.kind === 'implicit' || analysis.kind === 'inequality') {
		return 'x';
	}
	return analysis.vars[0] ?? 'x';
}

function hasRestriction(node: Node): boolean {
	return node.k === 'piece' && node.cases.length === 1;
}

function KIND_LABEL(analysis: ExprAnalysis): string {
	return analysis.dim === 3 ? '3D graph' : '2D graph';
}

function createDivBefore(parent: HTMLElement, before: HTMLElement | undefined, cls: string): HTMLElement {
	const el = parent.createDiv({ cls });
	if (before) {
		parent.insertBefore(el, before);
	}
	return el;
}

/** AST → calculator syntax (for legacy mirror fields). */
function toPlain(node: Parameters<typeof toLatex>[0]): string {
	switch (node.k) {
		case 'num': return String(node.v);
		case 'sym': return node.name;
		case 'neg': return `-(${toPlain(node.a)})`;
		case 'fact': return `factorial(${toPlain(node.a)})`;
		case 'bin': return `(${toPlain(node.a)})${node.op}(${toPlain(node.b)})`;
		case 'call': return `${node.fn}(${node.args.map(toPlain).join(', ')})`;
		case 'tuple': return `(${node.items.map(toPlain).join(', ')})`;
		default: return toLatex(node);
	}
}

function safeLatex(name: string): string {
	try {
		return toLatex(parseMath(name));
	} catch {
		return labelToLatex(name);
	}
}

function trimNumber(value: number): string {
	return String(Number.parseFloat(value.toPrecision(6)));
}

function niceSliderStep(min: number, max: number): number {
	const raw = (max - min) / 200;
	const mag = Math.pow(10, Math.floor(Math.log10(raw)));
	const n = raw / mag;
	return (n < 2 ? 1 : n < 5 ? 2 : 5) * mag;
}

function toHexColor(color: string): string {
	if (/^#[0-9a-f]{6}$/i.test(color)) {
		return color;
	}
	if (/^#[0-9a-f]{3}$/i.test(color)) {
		return `#${color.slice(1).split('').map(ch => ch + ch).join('')}`;
	}
	const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
	if (m) {
		return `#${[m[1], m[2], m[3]].map(v => Number(v).toString(16).padStart(2, '0')).join('')}`;
	}
	return '#2d70b3';
}
