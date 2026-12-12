import { analyzeExpression, isExprError } from '../src/math/analyze';
import { texLabelToSvgMarkup } from '../src/math/latex';
import { renderFastSvg } from '../src/plot/FastSvgRenderer';
import { parseFieldData, registerFieldData } from '../src/plot/fieldData';
import { buildPlotModel } from '../src/plot/model';
import { defaultGraphSpec, hydrateGraphSpec, serializeGraphSpec, type GraphSpec } from '../src/spec/graphSpec';
import type { GraphThemeColors } from '../src/ui/graphThemeColors';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
	if (!ok) {
		failures++;
		console.error(`FAIL ${name} ${detail}`);
	}
}
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;
const theme = { isDark: false } as GraphThemeColors;
const make = (partial: Partial<GraphSpec>): GraphSpec => ({ ...defaultGraphSpec('surface3d'), ...partial });

// E(x, y, z) = … is a scalar field.
const field = analyzeExpression('E(x,y,z) = x y + z');
check('field3d kind', !isExprError(field) && field.kind === 'field3d' && field.dim === 3 && field.fnName === 'E');
check('four arguments rejected', isExprError(analyzeExpression('f(a,b,c,d) = a')));

// Gridded data: trilinear sampling reproduces a linear field exactly.
const rows = ['x,y,z,T'];
for (const z of [0, 1, 2]) {
	for (const y of [0, 2]) {
		for (const x of [0, 1, 3]) {
			rows.push(`${x},${y},${z},${x + 2 * y - z}`);
		}
	}
}
const grid = parseFieldData(rows.join('\n'));
check('grid header', grid.valueName === 'T' && grid.count === 18);
check('grid bounds', grid.bounds.x[1] === 3 && grid.bounds.z[1] === 2);
check('grid exact', near(grid.sample(3, 2, 1), 3 + 4 - 1));
check('grid trilinear', near(grid.sample(2, 1, 0.5), 2 + 2 - 0.5));
check('grid clamps outside', near(grid.sample(10, 0, 0), 3));

// Scattered data, whitespace separated, no header: nearest sample.
const scattered = parseFieldData('0 0 0 1\n5 5 5 2\n0 5 0 3\n# comment\n5 0 5 4\n');
check('scattered nearest', scattered.sample(0.4, 4.6, 0.2) === 3 && scattered.sample(4.9, 0.3, 4.8) === 4);
check('too few columns', (() => {
	try {
		parseFieldData('1,2,3\n4,5,6');
		return false;
	} catch {
		return true;
	}
})());

// Formula cube: three raster faces, colour bar, 3D calibration for dragging.
const cubeSvg = renderFastSvg(make({ function: 'E(x,y,z) = \\sin(x)\\cos(y) + z/5' }), theme);
check('cube faces', (cubeSvg.match(/<image /g) ?? []).length === 3);
check('cube colour bar', cubeSvg.includes('-cbar') && cubeSvg.includes('linearGradient'));
check('cube calibration', /data-mg-3d="[^"]+"/.test(cubeSvg));

// Data cube from a (registered) file, with a fixed colour range.
registerFieldData('test/field.csv', rows.join('\n'));
const dataSpec = make({ function: '', fieldData: 'test/field.csv', style: { colorbar: { min: '0', max: '5', label: '$T\\,(K)$' } } });
const dataModel = buildPlotModel(dataSpec);
check('data layer', dataModel.layers.length === 1 && dataModel.layers[0].fieldData === 'test/field.csv' && dataModel.dim === 3);
const dataSvg = renderFastSvg(dataSpec, theme);
check('data cube renders', dataSvg.includes('<image ') && dataSvg.includes('>5<'));
let missing = '';
try {
	renderFastSvg(make({ function: '', fieldData: 'test/not-loaded.csv' }), theme);
} catch (err) {
	missing = err instanceof Error ? err.message : '';
}
check('unloaded data file reported', missing.includes('Loading'), missing);

// A colour cube fills its box: other expressions go beside it, not on it.
const crowded = make({ function: 'E(x,y,z) = x', expressions: [{ function: 'z = x y' }] });
check('cube shares no axes', buildPlotModel(crowded).errors.length === 1);
const beside = make({ function: 'E(x,y,z) = x', expressions: [{ function: 'z = x y', placement: 'right' }] });
check('cube beside a surface', buildPlotModel(beside).errors.length === 0 && renderFastSvg(beside, theme).includes('data-mg-panels="2"'));

// Several data files: one cube per file, each in its own panel.
registerFieldData('test/second.csv', rows.join('\n').replace('x,y,z,T', 'x,y,z,P'));
const twoFiles = make({
	function: '',
	fieldData: 'test/field.csv',
	expressions: [{ function: '', fieldData: 'test/second.csv', placement: 'right' }],
});
const twoModel = buildPlotModel(twoFiles);
check('two data cubes', twoModel.errors.length === 0 && twoModel.layers.map(l => l.fieldData).join() === 'test/field.csv,test/second.csv');
const twoSvg = renderFastSvg(twoFiles, theme);
check('two data cubes render side by side', twoSvg.includes('data-mg-panels="2"') && (twoSvg.match(/<image /g) ?? []).length === 6);
check('second data file on same axes is refused', buildPlotModel({ ...twoFiles, expressions: [{ function: '', fieldData: 'test/second.csv' }] }).errors.length === 1);

// Saving keeps every data file, including rows with no formula.
const saved = JSON.parse(serializeGraphSpec(twoFiles)) as GraphSpec;
check('save keeps data-only rows', saved.fieldData === 'test/field.csv' && saved.expressions?.[0]?.fieldData === 'test/second.csv' && saved.expressions?.[0]?.placement === 'right');
check('saved two-file graph renders both cubes', (renderFastSvg(hydrateGraphSpec(saved), theme).match(/<image /g) ?? []).length === 6);

// TeX labels are typeset as written, not re-parsed as formulas.
const unit = texLabelToSvgMarkup('E\\,(cm^2/s^2)', 16);
check('tex label keeps units', unit.includes('>(<') && unit.includes('>/<') && !unit.includes(')/('), unit);
check('tex label upright text', texLabelToSvgMarkup('v_{\\mathrm{in}}\\ [V]', 16).includes('<tspan>in</tspan>'));

if (failures === 0) {
	console.log('All colour cube tests passed.');
} else {
	console.error(`${failures} failure(s)`);
	process.exit(1);
}
