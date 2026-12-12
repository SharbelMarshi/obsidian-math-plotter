import { isComplex3dView, type GraphSpec } from '../spec/graphSpec';

/**
 * Graph types the built-in SVG renderer draws. The expression engine handles
 * every kind of input, so only an empty data graph falls back to TikZ.
 */
export function shouldUseFastSvg(spec: GraphSpec): boolean {
	if (spec.type === 'data') {
		return Boolean(spec.function?.trim()) || (spec.data?.length ?? spec.points?.length ?? 0) > 0;
	}
	return true;
}

export function isFastSvg3dGraph(spec: GraphSpec): boolean {
	if (spec.type === 'surface3d' || spec.type === 'parametric3d') {
		return true;
	}
	return (spec.type === 'pde' && (spec.view ?? '3d') === '3d') || isComplex3dView(spec);
}
