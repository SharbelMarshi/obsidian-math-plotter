import { graphUses3dPoints, resolveGraphPointCoordinates } from '../spec/graphPointResolution';
import { parseBoundToNumber } from '../spec/graphRangeValidation';
import type { GraphSpec } from '../spec/graphSpec';

export { graphUses3dPoints } from '../spec/graphPointResolution';

const MARK_OPTS = 'only marks, mark=*, mark size=2pt';

export function escapeLatexText(text: string): string {
	return text
		.replace(/\\/g, '\\textbackslash{}')
		.replace(/([#%&_{}])/g, '\\$1')
		.replace(/\$/g, '\\$')
		.replace(/\^/g, '\\textasciicircum{}')
		.replace(/~/g, '\\textasciitilde{}');
}

function buildPointLabelNode(
	coords: { x: string; y: string; z?: string },
	label: string,
	is3d: boolean,
): string {
	const escaped = escapeLatexText(label);
	if (is3d && coords.z !== undefined) {
		return `\\node[anchor=south west] at (axis cs:${coords.x},${coords.y},${coords.z}) {${escaped}};`;
	}
	return `\\node[anchor=south west] at (axis cs:${coords.x},${coords.y}) {${escaped}};`;
}

export function buildGraphPointsTikz(spec: GraphSpec): string {
	const points = spec.points ?? [];
	if (points.length === 0) {
		return '';
	}

	const is3d = graphUses3dPoints(spec);
	const lines: string[] = [];

	for (const point of points) {
		const coords = resolveGraphPointCoordinates(spec, point);
		if (!coords) {
			continue;
		}

		if (is3d && coords.z !== undefined) {
			lines.push(`\\addplot3[${MARK_OPTS}] coordinates {(${coords.x},${coords.y},${coords.z})};`);
		} else if (!is3d) {
			lines.push(`\\addplot[${MARK_OPTS}] coordinates {(${coords.x},${coords.y})};`);
		}

		if (point.label?.trim()) {
			lines.push(buildPointLabelNode(coords, point.label.trim(), is3d));
		}

		if (point.showValue) {
			const valueText = formatPointValueText(coords, is3d);
			if (valueText) {
				const at = is3d && coords.z !== undefined
					? `${coords.x},${coords.y},${coords.z}`
					: `${coords.x},${coords.y}`;
				lines.push(`\\node[anchor=north, font=\\small] at (axis cs:${at}) {${valueText}};`);
			}
		}
	}

	return lines.join('\n');
}

function formatCoordText(value: string): string | null {
	const numeric = parseBoundToNumber(value);
	if (numeric === null) {
		return null;
	}
	return String(Number.parseFloat(numeric.toFixed(3)));
}

function formatPointValueText(coords: { x: string; y: string; z?: string }, is3d: boolean): string | null {
	const x = formatCoordText(coords.x);
	const y = formatCoordText(coords.y);
	if (x === null || y === null) {
		return null;
	}
	if (is3d && coords.z !== undefined) {
		const z = formatCoordText(coords.z);
		if (z === null) {
			return null;
		}
		return `(${x}, ${y}, ${z})`;
	}
	return `(${x}, ${y})`;
}

export function appendGraphPointsToTikz(tikz: string, spec: GraphSpec): string {
	const pointsTikz = buildGraphPointsTikz(spec);
	if (!pointsTikz) {
		return tikz;
	}

	const marker = '\\end{axis}';
	const index = tikz.lastIndexOf(marker);
	if (index === -1) {
		return `${tikz}\n${pointsTikz}`;
	}

	return `${tikz.slice(0, index)}${pointsTikz}\n${tikz.slice(index)}`;
}

/** @deprecated Point validation is non-blocking; use summarizeGraphPointWarnings in the modal. */
export function validateGraphPoints(_spec: GraphSpec): string | null {
	return null;
}
