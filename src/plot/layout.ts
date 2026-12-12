/* ── Panel layouts ───────────────────────────────────────────────────────────
   Expressions normally share one set of axes. An expression can instead be
   placed in a new panel below, right or left of the previous expression's
   panel — like stacking several `scope`s with `yshift` in TikZ. Panels form a
   grid; each is drawn by the ordinary 2D/3D renderer and composed into a
   single SVG (so export, zoom and the note embed keep working unchanged).
   ───────────────────────────────────────────────────────────────────────── */

import { labelToSvgMarkup } from '../math/latex';
import type { GraphSpec } from '../spec/graphSpec';
import { assignPanels, type PanelCell } from './panelGrid';
import { resolveLabelFontSize } from '../spec/renderStyleConfig';
import type { GraphThemeColors } from '../ui/graphThemeColors';
import { buildPlotModel, specExpressionSources } from './model';
import { render2DGraph, type RenderOptions } from './render2d';
import { render3DGraph } from './render3d';
import { svgFontStyle } from './svgFonts';
import { MATH_FONT, f2, plotTheme } from './svgUtil';

export { assignPanels, type PanelCell } from './panelGrid';

/** Panels for a spec, in expression order. */
export function specPanels(spec: GraphSpec): PanelCell[] {
	return assignPanels(specExpressionSources(spec).map(entry => entry.placement));
}

/** Whether the spec uses more than one panel. */
export function hasPanelLayout(spec: GraphSpec): boolean {
	return specPanels(spec).length > 1;
}

interface RenderedPanel {
	cell: PanelCell;
	svg: string;
	width: number;
	height: number;
	/** Left edge of the 2D plot area, used to line up stacked panels. */
	plotLeft: number | null;
}

function panelScale(rows: number, cols: number): { w: number; h: number } {
	const w = cols === 1 ? 1 : Math.max(0.42, 1.1 / cols);
	const rowFactor = rows === 1 ? 1 : Math.max(0.34, 0.9 / rows);
	const h = Math.min(cols === 1 ? 1 : w, rowFactor);
	return { w, h };
}

/** Draw a multi-panel spec. Throws only when no panel can be drawn at all. */
export function renderPanelLayout(spec: GraphSpec, theme: GraphThemeColors, options: RenderOptions, cells: PanelCell[]): string {
	const rows = Math.max(...cells.map(c => c.row)) + 1;
	const cols = Math.max(...cells.map(c => c.col)) + 1;
	const scale = panelScale(rows, cols);
	const rendered: RenderedPanel[] = [];
	let firstError: string | null = null;

	cells.forEach((cell, index) => {
		const model = buildPlotModel(spec, cell.indices);
		if (model.layers.length === 0) {
			firstError = firstError ?? model.errors[0]?.message ?? null;
			return;
		}
		const panelOptions: RenderOptions = {
			...options,
			idPrefix: `mgp${index}`,
			panelScale: scale,
			hideTitle: true,
			hidePoints: index > 0,
			skipFonts: true,
		};
		const svg = model.dim === 3
			? render3DGraph(spec, model, theme, panelOptions)
			: render2DGraph(spec, model, theme, panelOptions);
		const size = /<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(svg);
		const plot = /data-mg-plot="([\d.\-]+),/.exec(svg);
		rendered.push({
			cell,
			svg,
			width: size ? Number.parseFloat(size[1]) : 400,
			height: size ? Number.parseFloat(size[2]) : 300,
			plotLeft: plot ? Number.parseFloat(plot[1]) : null,
		});
	});
	if (rendered.length === 0) {
		throw new Error(firstError ?? 'Nothing to draw.');
	}

	// Line up plot areas within a column (TikZ scopes share the x origin).
	const columnLeft = new Map<number, number>();
	for (const panel of rendered) {
		if (panel.plotLeft !== null) {
			columnLeft.set(panel.cell.col, Math.max(columnLeft.get(panel.cell.col) ?? 0, panel.plotLeft));
		}
	}
	const shiftOf = (panel: RenderedPanel) => (panel.plotLeft === null ? 0 : (columnLeft.get(panel.cell.col) ?? panel.plotLeft) - panel.plotLeft);
	const colWidth = new Array<number>(cols).fill(0);
	const rowHeight = new Array<number>(rows).fill(0);
	for (const panel of rendered) {
		colWidth[panel.cell.col] = Math.max(colWidth[panel.cell.col], panel.width + shiftOf(panel));
		rowHeight[panel.cell.row] = Math.max(rowHeight[panel.cell.row], panel.height);
	}

	const t = plotTheme(theme);
	const fontSize = resolveLabelFontSize(spec);
	const title = spec.title?.trim() ?? '';
	const titleH = title ? fontSize + 16 : 0;
	const gapX = cols > 1 ? 10 : 0;
	const gapY = rows > 1 ? 4 : 0;
	const width = Math.ceil(colWidth.reduce((a, b) => a + b, 0) + gapX * (cols - 1));
	const height = Math.ceil(titleH + rowHeight.reduce((a, b) => a + b, 0) + gapY * (rows - 1));
	const colX = (col: number) => colWidth.slice(0, col).reduce((a, b) => a + b, 0) + gapX * col;
	const rowY = (row: number) => titleH + rowHeight.slice(0, row).reduce((a, b) => a + b, 0) + gapY * row;

	const body = rendered.map(panel => {
		const inner = panel.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
		const x = colX(panel.cell.col) + shiftOf(panel);
		const y = rowY(panel.cell.row);
		return `<g transform="translate(${f2(x)},${f2(y)})">${inner}</g>`;
	}).join('');
	const titleSvg = title
		? `<text x="${f2(width / 2)}" y="${f2(fontSize + 6)}" text-anchor="middle" font-size="${fontSize + 1}" font-family="${MATH_FONT}" fill="${t.text}">${labelToSvgMarkup(title, fontSize + 1)}</text>`
		: '';

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-mg-panels="${rendered.length}"><defs>${svgFontStyle()}</defs>${titleSvg}${body}</svg>`;
}
