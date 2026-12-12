import { resolveLatexGraphDimensions } from '../spec/graphSize';
import { formatLatexLabel } from '../tikz/mathLabelText';
import type { GraphSpec } from '../spec/graphSpec';
import { gridAxisOption } from '../spec/graphGridStyle';
import { pgfplots3dAxisOptions, pgfplotsThemeAxisStyleOptions } from '../tikz/pgfplots3dAxisStyle';
import { pgfplotsTextSafeTickOptions } from '../tikz/pgfplotsTickStyle';
import { buildSampled2dPlotOptions, buildSampled3dPlotOptions } from '../spec/graphPlotStyle';
import type { OctavePipelineResult } from './octavePipeline';
import type { OctaveUseCase } from './octaveRouter';
import type { JsSamplingUseCase } from '../sampler/samplingRouter';
import { csvColumnsForUseCase } from './octaveCsvValidation';

export type SampledPlotUseCase = OctaveUseCase | JsSamplingUseCase;

export interface SampledPlotData {
	csvFilename: string;
	useCase: SampledPlotUseCase;
}

function joinOptions(options: string[]): string {
	return options.filter(Boolean).join(', ');
}

/** Emit an axis limit only when the user actually provided a value — `zmin=` breaks pgfplots. */
function limitOption(name: string, value: string | undefined): string {
	const trimmed = value?.trim() ?? '';
	return trimmed ? `${name}=${trimmed}` : '';
}

function axisOptions(spec: GraphSpec, view3d: boolean): string {
	if (view3d) {
		const opts = pgfplots3dAxisOptions(spec);
		const zRange = spec.ranges?.z;
		if (zRange) {
			return joinOptions([opts, limitOption('zmin', zRange[0]), limitOption('zmax', zRange[1])]);
		}
		return opts;
	}

	const labels = spec.labels ?? {};
	const { width, height } = resolveLatexGraphDimensions(spec);
	const xRange = spec.ranges?.x;
	const yRange = spec.ranges?.y;

	const parts = [
		gridAxisOption(spec),
		'axis lines=middle',
		'axis background/.style={fill=none}',
		pgfplotsThemeAxisStyleOptions(spec),
		pgfplotsTextSafeTickOptions(),
		`width=${width}`,
		`height=${height}`,
		labels.x ? `xlabel={${formatLatexLabel(labels.x)}}` : '',
		labels.y ? `ylabel={${formatLatexLabel(labels.y)}}` : '',
		spec.title?.trim() ? `title={${formatLatexLabel(spec.title)}}` : '',
	];

	if (xRange) {
		parts.push(limitOption('xmin', xRange[0]), limitOption('xmax', xRange[1]));
	}
	if (yRange) {
		parts.push(limitOption('ymin', yRange[0]), limitOption('ymax', yRange[1]));
	}

	return joinOptions(parts);
}

function plotStyleOptions(spec: GraphSpec, is3d: boolean): string {
	if (is3d) {
		return buildSampled3dPlotOptions(spec);
	}
	return buildSampled2dPlotOptions(spec);
}

export interface OctavePlotTableCommand {
	addplotLine: string;
	colSepComma: boolean;
	meshRows?: number;
}

function tableColumnBindings(useCase: SampledPlotUseCase): string {
	const columns = csvColumnsForUseCase(useCase);
	if (columns.length === 3) {
		return 'col sep=comma, x=x, y=y, z=z';
	}
	if (useCase === 'pde2d') {
		return 'col sep=comma, x=x, y=u';
	}
	return 'col sep=comma, x=x, y=y';
}

export function buildOctavePlotTableCommand(
	spec: GraphSpec,
	useCase: SampledPlotUseCase,
	tableFile: string,
): OctavePlotTableCommand {
	const is3d = useCase === 'surface3d' || useCase === 'pde3d' || useCase === 'largeSurface';
	const styleOpts = plotStyleOptions(spec, is3d);
	const tableOpts = tableColumnBindings(useCase);

	if (is3d) {
		const meshRows = spec.samplesY ?? spec.samples ?? 35;
		const surfOpts = joinOptions([
			'mesh',
			`mesh/rows=${meshRows}`,
			styleOpts,
		]);
		return {
			addplotLine: `\\addplot3[${surfOpts}] table[${tableOpts}] {${tableFile}};`,
			colSepComma: true,
			meshRows,
		};
	}

	const plotOpts = joinOptions([styleOpts]);
	return {
		addplotLine: `\\addplot[${plotOpts}] table[${tableOpts}] {${tableFile}};`,
		colSepComma: true,
	};
}

export function buildTikzFromOctaveData(
	spec: GraphSpec,
	data: SampledPlotData,
): string {
	const useCase = data.useCase;
	const is3d = useCase === 'surface3d' || useCase === 'pde3d' || useCase === 'largeSurface';
	const axisOpts = axisOptions(spec, is3d);
	const tableFile = data.csvFilename;
	const plot = buildOctavePlotTableCommand(spec, useCase, tableFile);

	return [
		'\\begin{tikzpicture}',
		`\\begin{axis}[${axisOpts}]`,
		spec.equation
			? `% ${spec.equation.replace(/%/g, '')}`
			: '',
		plot.addplotLine,
		'\\end{axis}',
		'\\end{tikzpicture}',
	].filter(Boolean).join('\n');
}

export function isOctave3dCase(useCase: OctaveUseCase): boolean {
	return useCase === 'surface3d' || useCase === 'pde3d' || useCase === 'largeSurface';
}

export function formatOctaveRenderDebugDetails(debug: OctavePipelineResult['debug']): string {
	if (!debug) {
		return '';
	}

	return [
		`Octave script path: ${debug.scriptPath}`,
		'',
		'CSV preview (first 10 lines):',
		debug.csvPreview || '(empty)',
		'',
		'PGFPlots table command:',
		debug.plotTableCommand,
		`col sep=comma: ${debug.colSepComma ? 'yes' : 'no'}`,
	].join('\n');
}
