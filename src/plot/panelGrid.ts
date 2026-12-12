/* ── Panel grid assignment (no renderer dependencies) ─────────────────────── */

import type { ExpressionPlacement } from '../spec/graphSpec';

export interface PanelCell {
	row: number;
	col: number;
	/** Indices into specExpressionSources(spec). */
	indices: number[];
}

/**
 * Turn per-expression placements into a grid of panels. Each expression is
 * placed relative to the panel of the expression before it; occupied cells
 * push the new panel further in the same direction.
 */
export function assignPanels(placements: Array<ExpressionPlacement | undefined>): PanelCell[] {
	const panels: PanelCell[] = [];
	const occupied = new Map<string, PanelCell>();
	const key = (row: number, col: number) => `${row},${col}`;
	let current: PanelCell | null = null;
	placements.forEach((placement, index) => {
		if (!current) {
			current = { row: 0, col: 0, indices: [index] };
			panels.push(current);
			occupied.set(key(0, 0), current);
			return;
		}
		const where = placement ?? 'same';
		if (where === 'same') {
			current.indices.push(index);
			return;
		}
		const [dr, dc] = where === 'below' ? [1, 0] : where === 'right' ? [0, 1] : [0, -1];
		let row = current.row + dr;
		let col = current.col + dc;
		while (occupied.has(key(row, col))) {
			row += dr;
			col += dc;
		}
		const cell: PanelCell = { row, col, indices: [index] };
		panels.push(cell);
		occupied.set(key(row, col), cell);
		current = cell;
	});
	// Normalise so the grid starts at (0, 0) — "left" may produce negative columns.
	const minRow = Math.min(0, ...panels.map(p => p.row));
	const minCol = Math.min(0, ...panels.map(p => p.col));
	for (const panel of panels) {
		panel.row -= minRow;
		panel.col -= minCol;
	}
	return panels;
}

/** Panel number of each expression index. */
export function panelOfIndex(cells: PanelCell[]): Map<number, number> {
	const out = new Map<number, number>();
	cells.forEach((cell, panel) => cell.indices.forEach(index => out.set(index, panel)));
	return out;
}
