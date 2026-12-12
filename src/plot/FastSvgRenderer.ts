import type { GraphSpec } from '../spec/graphSpec';
import type { GraphThemeColors } from '../ui/graphThemeColors';
import { resolveGraphThemeColors } from '../ui/graphThemeColors';
import { buildPlotModel } from './model';
import { render2DGraph, type RenderOptions } from './render2d';
import { render3DGraph } from './render3d';
import { renderPanelLayout, specPanels } from './layout';

export type { RenderOptions } from './render2d';

/**
 * Built-in SVG renderer. Every expression in the spec is analysed (variables,
 * parameters and graph kind are detected automatically) and drawn on one set
 * of 2D axes or in one 3D box.
 */
export function renderFastSvg(spec: GraphSpec, theme?: GraphThemeColors, options: RenderOptions = {}): string {
	const resolved = theme ?? resolveGraphThemeColors();
	const panels = specPanels(spec);
	if (panels.length > 1) {
		return renderPanelLayout(spec, resolved, options, panels);
	}
	const model = buildPlotModel(spec);
	if (model.layers.length === 0 && model.errors.length > 0) {
		throw new Error(model.errors[0].message);
	}
	return model.dim === 3
		? render3DGraph(spec, model, resolved, options)
		: render2DGraph(spec, model, resolved, options);
}

export class FastSvgRenderer {
	render(spec: GraphSpec, theme?: GraphThemeColors): string {
		return renderFastSvg(spec, theme);
	}
}
