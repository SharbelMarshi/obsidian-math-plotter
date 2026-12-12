import { assignPanels } from '../src/plot/panelGrid';
import { renderFastSvg } from '../src/plot/FastSvgRenderer';
import { buildPlotModel } from '../src/plot/model';
import { defaultGraphSpec, type GraphSpec } from '../src/spec/graphSpec';
import type { GraphThemeColors } from '../src/ui/graphThemeColors';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
	if (!ok) {
		failures++;
		console.error(`FAIL ${name} ${detail}`);
	}
}

const theme = { isDark: false } as GraphThemeColors;
const make = (partial: Partial<GraphSpec> & { type: GraphSpec['type'] }): GraphSpec => ({ ...defaultGraphSpec(partial.type), ...partial });
const cells = (placements: Array<'same' | 'below' | 'right' | 'left' | undefined>) =>
	assignPanels(placements).map(c => `${c.row},${c.col}:${c.indices.join('')}`).join(' ');

// Panel grid
check('all same axes', cells([undefined, 'same', 'same']) === '0,0:012');
check('stack below', cells([undefined, 'below', 'below']) === '0,0:0 1,0:1 2,0:2');
check('right then below', cells([undefined, 'right', 'below']) === '0,0:0 0,1:1 1,1:2');
check('left shifts grid', cells([undefined, 'left']) === '0,1:0 0,0:1');
check('occupied cell pushes on', cells([undefined, 'right', 'left']) === '0,1:0 0,2:1 0,0:2', cells([undefined, 'right', 'left']));
check('overlay joins current panel', cells([undefined, 'below', 'same']) === '0,0:0 1,0:12');

// Stacked 2D panels compose into one SVG with π ticks and guide lines.
const stacked = make({
	type: 'function2d',
	function: 'v_{in} = 10\\sin(x)',
	expressions: [{ function: 'v_{out} = \\max(10\\sin(x), 0)', placement: 'below' }],
	ranges: { x: ['0', '4pi'] },
	style: { guides: { x: 'pi, 2pi', y: '10' } },
});
const stackedSvg = renderFastSvg(stacked, theme);
check('panels attribute', stackedSvg.includes('data-mg-panels="2"'));
check('one root svg', (stackedSvg.match(/<svg/g) ?? []).length === 1);
check('pi tick labels', stackedSvg.includes('>π<') && stackedSvg.includes('2<tspan'));
check('dashed guides', stackedSvg.includes('stroke-dasharray="4 3"'));
check('unique clip ids', stackedSvg.includes('mgp0-plot-clip') && stackedSvg.includes('mgp1-plot-clip'));

// 2D and 3D may share a figure in separate panels, not on one set of axes.
const mixed = make({ type: 'function2d', function: 'sin(x)', expressions: [{ function: 'z = x y', placement: 'right' }] });
check('mixed dims in panels', renderFastSvg(mixed, theme).includes('data-mg-panels="2"'));
const clash = make({ type: 'function2d', function: 'sin(x)', expressions: [{ function: 'z = x y' }] });
check('mixed dims on one axes is an error', buildPlotModel(clash).errors.length === 1);

// Implicit 3D (cubic) and complex 3D surfaces.
const cubic = renderFastSvg(make({ type: 'surface3d', function: 'x^3 + y^3 + z^3 = 1' }), theme);
check('implicit cubic draws faces', (cubic.match(/<path/g) ?? []).length > 500);
const complex3d = renderFastSvg(make({ type: 'complex', function: '(z^2-1)/(z^2+1)', style: { complexView: 'modulus' } }), theme);
check('complex surface is 3D', complex3d.includes('data-mg-3d='));
check('complex surface axis names', complex3d.includes('|f|'));
const complex2d = renderFastSvg(make({ type: 'complex', function: '(z^2-1)/(z^2+1)' }), theme);
check('complex default stays 2D', complex2d.includes('data-mg-plot=') && !complex2d.includes('data-mg-3d='));

// Each complex expression picks its own view: 2D colour plot beside a 3D surface.
const complexPair = make({
	type: 'complex',
	function: 'z^2 + 4',
	expressions: [{ function: '\\frac{z^2+\\sinh(2z)}{z^2+4}', placement: 'right', complexView: 'modulus' }],
});
const leftModel = buildPlotModel(complexPair, [0]);
const rightModel = buildPlotModel(complexPair, [1]);
check('complex pair: left stays 2D', leftModel.dim === 2 && leftModel.layers[0].analysis.kind === 'complexDomain');
check('complex pair: right is a surface', rightModel.dim === 3 && rightModel.layers[0].analysis.kind === 'complexSurface' && rightModel.layers[0].complexView === 'modulus');
const complexPairSvg = renderFastSvg(complexPair, theme);
check('complex pair renders both panels', complexPairSvg.includes('data-mg-panels="2"') && complexPairSvg.includes('|f|') && complexPairSvg.includes('<image'), complexPairSvg.slice(0, 200));
const complexClash = make({ type: 'complex', function: 'z^2 + 4', expressions: [{ function: '1/z', complexView: 'modulus' }] });
check('complex 2D + 3D on one axes is an error', buildPlotModel(complexClash).errors.length === 1);

// PDE: u(x, t) as a surface over (x, t), or snapshots in time.
const heat = make({ type: 'pde', equation: 'u_t = k u_{xx}', function: 'u(x,t) = e^{-k t}\\sin(x)', parameters: { k: '0.5' } });
const heatModel = buildPlotModel(heat);
check('pde surface dims', heatModel.dim === 3 && heatModel.layers[0].analysis.vars.join() === 'x,t');
check('pde t is not a slider', !heatModel.params.includes('t'));
const snapshots = buildPlotModel({ ...heat, view: '2d', pdeTimes: '0, 1, 2' });
check('pde snapshots', snapshots.dim === 2 && snapshots.layers.length === 3 && snapshots.layers[1].label === '$t = 1$');

// ODE: direction field from the equation sits under the solution.
const ode = make({ type: 'ode', equation: "y' = x - y", function: 'y = x - 1 + C e^{-x}', parameters: { C: '2' }, style: { slopeField: true } });
const odeModel = buildPlotModel(ode);
check('ode direction field layer', odeModel.layers[0].analysis.kind === 'slopefield' && odeModel.layers[1].analysis.kind === 'explicit');
check('ode renders', renderFastSvg(ode, theme).includes('data-mg-plot='));

// Wireframes: coloured by height by default, or in the line colour; optionally see-through.
const wire = (style: GraphSpec['style']) => renderFastSvg(make({ type: 'pde', function: 'u(x,t) = e^{-t}\\sin(x)', style: { surfaceStyle: 'wireframe', ...style } }), theme);
const strokes = (svg: string) => new Set([...svg.matchAll(/<path d="M[^"]*Z" fill="[^"]*" stroke="(#[0-9a-f]{6})"/g)].map(m => m[1]));
check('wireframe coloured by height', strokes(wire({})).size > 10, String(strokes(wire({})).size));
check('wireframe single colour', strokes(wire({ wireColoring: 'single', color: '#000000' })).size === 1);
check('wireframe see-through', wire({ seeThrough: true }).includes('fill="none" stroke="#'));

// No grid unless asked for (TikZ look).
check('no grid by default', !renderFastSvg(make({ type: 'function2d', function: 'sin(x)' }), theme).includes('stroke-width="0.8"'));

if (failures === 0) {
	console.log('All plot feature tests passed.');
} else {
	console.error(`${failures} failure(s)`);
	process.exit(1);
}
