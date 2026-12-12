import { Notice } from 'obsidian';
import type { MarkdownPostProcessorContext } from 'obsidian';
import type MathGraphStudioPlugin from '../main';
import { GraphBuilderModal } from './graphBuilderModal';
import { applyPrimaryAnalysis } from '../ui/graphBuilderPanel';
import {
	type GraphBlockLocation,
	replaceGraphBlockBody,
	removeGraphBlock,
} from './GraphBlockUpdater';
import { defaultGraphSpec, setUserFunction, type GraphSpec } from '../spec/graphSpec';
import { INLINE_SIZE_PRESET_LABELS, inlinePresetToGraphSize, type InlineSizePreset } from '../spec/graphSize';
import { describeAnalysis, isExprError } from '../math/analyze';
import { analyzeForSpec } from '../plot/model';
import { createMathInput } from '../ui/mathInput';

export interface InlineGraphBuilderOptions {
	plugin: MathGraphStudioPlugin;
	ctx: MarkdownPostProcessorContext;
	location: GraphBlockLocation;
}

/**
 * Compact builder shown for an empty `graph` block: a single expression field
 * whose kind (function, implicit curve, inequality, surface, …) is detected as
 * you type, plus optional title, size and ranges.
 */
export function renderInlineGraphBuilder(
	el: HTMLElement,
	options: InlineGraphBuilderOptions,
): void {
	el.empty();
	el.addClass('mathgraph-processor-root', 'mathgraph-inline-builder-wrapper');

	const card = el.createDiv({ cls: 'mathgraph-inline-builder' });
	card.createDiv({ cls: 'mathgraph-inline-builder-header', text: 'New graph' });

	const grid = card.createDiv({ cls: 'mathgraph-field-grid mathgraph-inline-builder-grid' });

	const exprRow = grid.createDiv({ cls: 'mathgraph-field mathgraph-field-wide' });
	exprRow.createEl('label', { text: 'Expression', cls: 'mathgraph-label' });
	const exprBox = exprRow.createDiv({ cls: 'mathgraph-inline-expr-box' });
	const exprInput = createMathInput(exprBox, {
		value: '',
		placeholder: '\\text{e.g. } y=\\sin x',
		ariaLabel: 'Expression',
		onInput: () => refreshDetected(),
		onEnter: () => void insertFromInline(),
	});
	const detectedKind = exprBox.createDiv({ cls: 'mg-kind-badge' });
	const detected = exprRow.createDiv({ cls: 'mathgraph-inline-detected' });
	const detectedMath = detected.createDiv({ cls: 'mathgraph-inline-detected-math' });

	const titleRow = grid.createDiv({ cls: 'mathgraph-field mathgraph-field-wide' });
	titleRow.createEl('label', { text: 'Title (optional)', cls: 'mathgraph-label' });
	const titleInput = titleRow.createEl('input', { type: 'text', cls: 'mathgraph-input' });

	const rangeGrid = grid.createDiv({ cls: 'mathgraph-inline-range-grid' });
	const xMinInput = createRangeInput(rangeGrid, 'x min');
	const xMaxInput = createRangeInput(rangeGrid, 'x max');
	const yMinInput = createRangeInput(rangeGrid, 'y min');
	const yMaxInput = createRangeInput(rangeGrid, 'y max');

	const sizeRow = grid.createDiv({ cls: 'mathgraph-field' });
	sizeRow.createEl('label', { text: 'Size', cls: 'mathgraph-label' });
	const sizeSelect = sizeRow.createEl('select', { cls: 'mathgraph-select' });
	for (const value of Object.keys(INLINE_SIZE_PRESET_LABELS) as InlineSizePreset[]) {
		sizeSelect.createEl('option', { text: INLINE_SIZE_PRESET_LABELS[value], value });
	}
	sizeSelect.value = 'large';

	const errorEl = card.createDiv({ cls: 'mathgraph-inline-error' });
	errorEl.hide();

	const buildSpec = (): GraphSpec => {
		const spec = defaultGraphSpec('function2d', options.plugin.settings);
		const source = exprInput.getLatex().trim();
		setUserFunction(spec, source);
		spec.title = titleInput.value.trim();
		spec.ranges = {
			...spec.ranges,
			x: [xMinInput.value.trim(), xMaxInput.value.trim()],
			y: [yMinInput.value.trim(), yMaxInput.value.trim()],
		};
		spec.size = inlinePresetToGraphSize(sizeSelect.value as InlineSizePreset);
		const result = source ? analyzeForSpec(spec, source) : null;
		applyPrimaryAnalysis(spec, result && !isExprError(result) ? result : null);
		if (result && !isExprError(result) && result.params.length > 0) {
			spec.parameters = Object.fromEntries(result.params.map(name => [name, '1']));
		}
		return spec;
	};

	function refreshDetected(): void {
		errorEl.hide();
		const source = exprInput.getLatex().trim();
		detectedMath.empty();
		detectedKind.setText('');
		detected.toggleClass('is-empty', true);
		if (!source) {
			return;
		}
		const result = analyzeForSpec(buildSpec(), source);
		if (isExprError(result)) {
			detected.toggleClass('is-empty', false);
			detectedMath.createSpan({ cls: 'mg-expr-error', text: result.error });
			return;
		}
		detectedKind.setText(describeAnalysis(result));
	}

	const actions = card.createDiv({ cls: 'mathgraph-inline-builder-actions' });
	const insertBtn = actions.createEl('button', {
		text: 'Insert graph',
		cls: 'mathgraph-button mathgraph-button-primary',
	});
	const moreBtn = actions.createEl('button', {
		text: 'More options',
		cls: 'mathgraph-button mathgraph-button-secondary',
	});
	const cancelBtn = actions.createEl('button', {
		text: 'Cancel',
		cls: 'mathgraph-button mathgraph-button-secondary',
	});

	insertBtn.addEventListener('click', () => {
		void insertFromInline();
	});

	moreBtn.addEventListener('click', () => {
		new GraphBuilderModal(options.plugin.app, options.plugin, {
			mode: 'edit',
			spec: buildSpec(),
			location: options.location,
		}).open();
	});

	cancelBtn.addEventListener('click', () => {
		void removeGraphBlock(options.plugin.app, options.location)
			.then(() => new Notice('Graph block removed.'))
			.catch(err => {
				new Notice(err instanceof Error ? err.message : 'Could not remove block.');
			});
	});

	async function insertFromInline(): Promise<void> {
		const source = exprInput.getLatex().trim();
		if (!source) {
			errorEl.setText('Type an expression to plot.');
			errorEl.show();
			exprInput.focus();
			return;
		}
		const spec = buildSpec();
		const result = analyzeForSpec(spec, source);
		if (isExprError(result)) {
			errorEl.setText(result.error);
			errorEl.show();
			return;
		}
		errorEl.hide();
		try {
			await replaceGraphBlockBody(options.plugin.app, options.location, spec);
			new Notice('Graph inserted.');
		} catch (err) {
			new Notice(err instanceof Error ? err.message : 'Could not insert graph.');
		}
	}
}

function createRangeInput(parent: HTMLElement, label: string): HTMLInputElement {
	const row = parent.createDiv({ cls: 'mathgraph-field' });
	row.createEl('label', { text: label, cls: 'mathgraph-label' });
	const input = row.createEl('input', { type: 'text', cls: 'mathgraph-input' });
	input.placeholder = 'auto';
	return input;
}
