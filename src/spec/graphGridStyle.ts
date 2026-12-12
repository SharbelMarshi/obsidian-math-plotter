import type { GraphSpec } from './graphSpec';

/** Whether the graph builder should expose a grid on/off control (every 2D view). */
export function graphSupportsGridToggle(spec: GraphSpec): boolean {
	switch (spec.type) {
		case 'surface3d':
		case 'parametric3d':
			return false;
		case 'pde':
			return spec.view === '2d';
		case 'complex':
			return (spec.style?.complexView ?? 'domain') === 'domain';
		default:
			return true;
	}
}

/** TikZ-style figures have no background grid unless asked for (missing style.grid = off). */
export function gridEnabledForGraph(spec: GraphSpec): boolean {
	if (!graphSupportsGridToggle(spec)) {
		return false;
	}
	return spec.style?.grid === true;
}

export function gridAxisOption(spec: GraphSpec): string {
	if (!graphSupportsGridToggle(spec)) {
		return 'grid=none';
	}
	return gridEnabledForGraph(spec) ? 'grid=both' : 'grid=none';
}

/** Apply per-graph grid preference to generated axis options. */
export function applyGridStyleToTikz(tikz: string, spec: GraphSpec): string {
	if (!graphSupportsGridToggle(spec)) {
		return tikz;
	}

	const desired = gridAxisOption(spec);
	if (/\bgrid=(?:both|major|none)\b/.test(tikz)) {
		return tikz.replace(/\bgrid=(?:both|major|none)\b/g, desired);
	}

	return tikz.replace(
		/\\begin\{axis\}\[([^\]]*)\]/g,
		(_match, inner: string) => `\\begin{axis}[${desired},${inner}]`,
	);
}
