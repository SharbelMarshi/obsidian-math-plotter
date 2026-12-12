import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { graphSpecToTikz } from '../src/tikz/graphJsonConverter';
import { defaultGraphSpec, type GraphSpec, type GraphType } from '../src/spec/graphSpec';
import { resolveGraphThemeColors } from '../src/ui/graphThemeColors';
import { wrapLatexSource } from '../src/tikz/tikzSource';

const withExpressions = (type: GraphType, fields: Partial<GraphSpec>): GraphSpec => {
	const spec = defaultGraphSpec(type);
	return { ...spec, ...fields, ranges: { ...spec.ranges, ...fields.ranges } };
};

const cases = [
	{ name: 'function2d', spec: withExpressions('function2d', { function: 'sin(x)', expression: 'sin(x)', ranges: { x: ['-5', '5'] } }) },
	{ name: 'pde', spec: withExpressions('pde', { solution: 'sin(x)*cos(y)', ranges: { x: ['0', '3'], y: ['0', '3'] } }) },
	{ name: 'parametric2d', spec: withExpressions('parametric2d', { xExpression: 'cos(t)', yExpression: 'sin(t)', ranges: { t: ['0', '6.28'] } }) },
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathgraph-test-'));
const lualatex = '/Library/TeX/texbin/lualatex';

for (const testCase of cases) {
	const tikz = graphSpecToTikz(testCase.spec);
	const tex = wrapLatexSource(tikz, resolveGraphThemeColors());
	const texPath = path.join(tmpDir, `${testCase.name}.tex`);
	fs.writeFileSync(texPath, tex, 'utf8');
	console.log(`\n=== ${testCase.name} ===`);
	console.log(tikz.split('\n').slice(0, 10).join('\n'));
	try {
		execFileSync(lualatex, [
			'-interaction=nonstopmode',
			'-halt-on-error',
			`-output-directory=${tmpDir}`,
			texPath,
		], { stdio: 'pipe' });
		console.log('OK');
	} catch (err: unknown) {
		const execErr = err as { stdout?: Buffer; stderr?: Buffer };
		const out = [execErr.stdout?.toString(), execErr.stderr?.toString()].filter(Boolean).join('\n');
		console.error('FAILED');
		console.error(out.slice(-2000));
		process.exitCode = 1;
	}
}

console.log(`\nArtifacts in ${tmpDir}`);
