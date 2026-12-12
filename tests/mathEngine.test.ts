import { analyzeExpression, isExprError } from '../src/math/analyze';
import { compileReal, compileComplex } from '../src/math/compile';
import { parseMath } from '../src/math/parser';
import { toLatex } from '../src/math/latex';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
	if (!ok) { failures++; console.error(`FAIL ${name} ${detail}`); }
}
function ev(src: string, scope: Record<string, number> = {}) {
	return compileReal(parseMath(src))(scope);
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

// precedence & implicit multiplication
check('-x^2', near(ev('-x^2', { x: 3 }), -9));
check('2x', near(ev('2x', { x: 3 }), 6));
check('x(x+1)', near(ev('x(x+1)', { x: 3 }), 12));
check('sin^2', near(ev('sin^2(x)+cos^2(x)', { x: 0.7 }), 1));
check('sin x cos x', near(ev('sin x cos x', { x: 0.7 }), Math.sin(0.7) * Math.cos(0.7)));
check('2pi', near(ev('2pi'), 2 * Math.PI));
check('e^-x', near(ev('e^-x', { x: 2 }), Math.exp(-2)));
check('2^x^2', near(ev('2^x^2', { x: 2 }), 16));
check('frac', near(ev('\\frac{x^2}{2}', { x: 4 }), 8));
check('sqrt3', near(ev('\\sqrt[3]{-8}'), -2));
check('abs', near(ev('|x-3|', { x: 1 }), 2));
check('2|x|', near(ev('2|x|', { x: -1.5 }), 3));
check('sum', near(ev('\\sum_{n=1}^{4} n^2'), 30));
check('log_2', near(ev('log_2(8)'), 3));
check('\\log_{10}', near(ev('\\log_{10} 1000'), 3));
check('fact', near(ev('5!'), 120));
{
	const vout = analyzeExpression('V_{out}=\\begin{cases}4.5 & V_{in}\\leq4.5\\\\[5pt]\\dfrac{V_{in}+9}{3} & 4.5<V_{in}<9\\\\[7pt]6 & V_{in}\\geq9\\end{cases}');
	if (!isExprError(vout)) {
		const f = compileReal(vout.body!);
		check('piecewise low', near(f({ V_in: 2 }), 4.5));
		check('piecewise mid', near(f({ V_in: 6 }), 5));
		check('piecewise high', near(f({ V_in: 12 }), 6));
		check('piecewise dependent', vout.dependent === 'V_out', String(vout.dependent));
		check('piecewise latex', vout.latex.includes('\\begin{cases}'), vout.latex);
	} else {
		check('piecewise parse', false, vout.error);
	}
	const restricted = analyzeExpression('y = x^2 \\{0 < x < 2\\}');
	if (!isExprError(restricted)) {
		const g = compileReal(restricted.body!);
		check('restriction inside', near(g({ x: 1 }), 1));
		check('restriction outside', Number.isNaN(g({ x: 3 })));
	}
}
check('mleft', near(ev('\\mleft(x+1\\mright)^2', { x: 1 }), 4));
check('left bracket', near(ev('\\left[x+1\\right]\\cdot 2', { x: 1 }), 4));
check('left right', near(ev('\\left(x+1\\right)\\cdot 2', { x: 1 }), 4));
check('sin^{-1}', near(ev('\\sin^{-1}(1)'), Math.PI / 2));
check('unicode', near(ev('π·x²', { x: 2 }), 4 * Math.PI));
check('sinx', near(ev('sinx', { x: 1 }), Math.sin(1)));
check('xy', near(ev('xy', { x: 2, y: 3 }), 6));
check('subscript', near(ev('a_1 x', { a_1: 2, x: 3 }), 6));
check('cube root neg', near(ev('x^(1/3)', { x: -27 }), -3));
const z = compileComplex(parseMath('e^{i pi}'))({});
check('euler', near(z.re, -1) && Math.abs(z.im) < 1e-12, JSON.stringify(z));

// classification
const kinds: Array<[string, string, string[], string[]]> = [
	['sin(x)', 'explicit', ['x'], []],
	['y = a x^2 + b', 'explicit', ['x'], ['a', 'b']],
	['x^2 + y^2 = 9', 'implicit', ['x', 'y'], []],
	['y < x^2', 'inequality', ['x', 'y'], []],
	['0 < y < x', 'inequality', ['x', 'y'], []],
	['x^2+y^2 \\le 4', 'inequality', ['x', 'y'], []],
	['r = 1 + \\cos\\theta', 'polar', ['theta'], []],
	['r = 1 + cos(θ)', 'polar', ['theta'], []],
	['(cos t, sin 2t)', 'parametric2d', ['t'], []],
	['(cos t, sin t, t/5)', 'parametric3d', ['t'], []],
	['z = sin(x)cos(y)', 'surface', ['x', 'y'], []],
	['x^2 - y^2', 'surface', ['x', 'y'], []],
	['z^2 + 1', 'complexDomain', ['z'], []],
	['x^2+y^2+z^2=1', 'implicit3d', ['x', 'y', 'z'], []],
	['x^3 + y^3 + z^3 = a', 'implicit3d', ['x', 'y', 'z'], ['a']],
	['f(z) = (z^2-1)/(z^2+1)', 'complexDomain', ['z'], []],
	['e^{ix}', 'complexCurve', ['x'], []],
	["y' = x - y", 'slopefield', ['x', 'y'], []],
	['dy/dx = -k y', 'slopefield', ['x', 'y'], ['k']],
	['(1,2), (3,4), (5,1)', 'points', [], []],
	['f(x) = A sin(omega x)', 'explicit', ['x'], ['A', 'omega']],
	['x = y^2', 'explicitX', ['y'], []],
	['exp(-2*t)*sin(x)*sin(y)', 'surface', ['x', 'y'], ['t']],
	['\\frac{1}{x^2-1}', 'explicit', ['x'], []],
	// LaTeX as emitted by the MathLive editor
	['y^{\\prime}=x-y', 'slopefield', ['x', 'y'], []],
	['f\\left(x\\right)=\\sin\\left(x\\right)', 'explicit', ['x'], []],
	['x^2+y^2\\le4', 'inequality', ['x', 'y'], []],
	['\\exponentialE^{\\imaginaryI x}', 'complexCurve', ['x'], []],
	['\\frac{\\differentialD y}{\\differentialD x}=x', 'slopefield', ['x', 'y'], []],
	['r=1+\\cos\\theta', 'polar', ['theta'], []],
	['a\\cdot x^2+b', 'explicit', ['x'], ['a', 'b']],
	// Piecewise / named variables / restrictions
	['\\boxed{V_{out}=\\begin{cases}4.5 & V_{in}\\leq4.5\\\\[5pt]\\dfrac{V_{in}+9}{3} & 4.5<V_{in}<9\\\\[7pt]6 & V_{in}\\geq9\\end{cases}}', 'explicit', ['V_in'], []],
	['y = x^2 \\{0 < x < 2\\}', 'explicit', ['x'], []],
	['y=\\sin x\\left\\lbrace-\\pi\\le x\\le\\pi\\right\\rbrace', 'explicit', ['x'], []],
	['f(x) = \\begin{cases} x^2 & x < 0 \\\\ \\sqrt{x} & \\text{otherwise} \\end{cases}', 'explicit', ['x'], []],
	['P = P_0 e^{k t}', 'explicit', ['t'], ['P_0', 'k']],
];
for (const [src, kind, vars, params] of kinds) {
	const r = analyzeExpression(src);
	if (isExprError(r)) { check(src, false, r.error); continue; }
	check(src, r.kind === kind && JSON.stringify(r.vars) === JSON.stringify(vars) && JSON.stringify(r.params) === JSON.stringify(params),
		`got ${r.kind} vars=${r.vars} params=${r.params}`);
}
for (const bad of ['sin(', '2+', '\\foo x', '\\frac{1}{\\placeholder{}}']) {
	const r = analyzeExpression(bad);
	check(`error ${bad}`, !r.ok);
	if (isExprError(r)) console.log(`  ${bad} → ${r.error}`);
}
for (const src of ['sin^2(x)+\\frac{x}{2}', '-x^2', 'a x^2 + b x + c', 'e^{-x^2/2}', '|x|+\\sqrt{x}', 'x^2+y^2 <= 4', '\\sum_{n=1}^{5} \\frac{x^n}{n}']) {
	console.log(`  latex: ${src}  →  ${toLatex(parseMath(src))}`);
}
console.log(failures === 0 ? 'math engine: all checks passed' : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
