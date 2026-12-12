import { checkSolution, isDiffEqError, parseDifferentialEquation, type DiffEquation } from '../src/math/diffeq';
import { analyzeExpression, isExprError } from '../src/math/analyze';
import { freeSymbols, parseMath } from '../src/math/parser';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
	if (!ok) {
		failures++;
		console.error(`FAIL ${name} ${detail}`);
	}
}

function eqOf(text: string, kind: 'ode' | 'pde'): DiffEquation {
	const eq = parseDifferentialEquation(text, kind);
	if (isDiffEqError(eq)) {
		throw new Error(`${text}: ${eq.error}`);
	}
	return eq;
}

function verify(eqText: string, kind: 'ode' | 'pde', solution: string, scope: Record<string, number> = {}): string {
	const eq = eqOf(eqText, kind);
	const analysis = analyzeExpression(solution);
	if (isExprError(analysis)) {
		throw new Error(analysis.error);
	}
	const body = analysis.body ?? parseMath(solution);
	const ranges: Record<string, [number, number]> = { x: [-2, 2], y: [-2, 2], t: [0, 2] };
	return checkSolution(eq, { body, vars: analysis.vars, symbols: freeSymbols(body) }, scope, name => ranges[name] ?? [-2, 2]).status;
}

// Parsing: notations and dependent/independent detection.
const parsed: Array<[string, 'ode' | 'pde', string, number]> = [
	["y'' + y = 0", 'ode', 'y', 2],
	['\\frac{d^2y}{dx^2} = -4y', 'ode', 'y', 2],
	['\\frac{dy}{dx} = x - y', 'ode', 'y', 1],
	['dy/dx = -2y', 'ode', 'y', 1],
	['\\ddot{x} + \\omega^2 x = 0', 'ode', 'x', 2],
	['y^{\\prime\\prime\\prime} = y', 'ode', 'y', 3],
	['u_t = k u_{xx}', 'pde', 'u', 2],
	['\\frac{\\partial u}{\\partial t} = \\frac{\\partial^2 u}{\\partial x^2}', 'pde', 'u', 2],
	['u_{tt} = c^2 u_{xx}', 'pde', 'u', 2],
	['\\nabla^2 u = 0', 'pde', 'u', 2],
	['\\partial_t u = \\partial_{xx} u', 'pde', 'u', 2],
	['\\frac{\\partial^2 u}{\\partial x \\partial y} = 0', 'pde', 'u', 2],
];
for (const [text, kind, dep, order] of parsed) {
	const eq = parseDifferentialEquation(text, kind);
	check(`parse ${text}`, eq.ok && eq.dependent === dep && eq.order === order, JSON.stringify(eq.ok ? { dep: eq.dependent, order: eq.order } : eq));
}
check('params k', eqOf('u_t = k u_{xx}', 'pde').params.join() === 'k');
check('params omega', eqOf('\\ddot{x} + \\omega^2 x = 0', 'ode').params.join() === 'omega');
check('slope form', Boolean(eqOf("y' = x - y", 'ode').slope));
check('no slope for 2nd order', !eqOf("y'' = -y", 'ode').slope);
check('no derivative → error', !parseDifferentialEquation('y = x^2', 'ode').ok);

// Verification: correct solutions pass, wrong ones fail.
const cases: Array<[string, 'ode' | 'pde', string, 'ok' | 'fail', Record<string, number>?]> = [
	["y'' + y = 0", 'ode', 'y = \\cos(x) + 2\\sin(x)', 'ok'],
	["y'' + y = 0", 'ode', 'y = e^{x}', 'fail'],
	["y' = -2y", 'ode', 'y = 3e^{-2x}', 'ok'],
	["y' = -2y", 'ode', 'y = 3e^{-x}', 'fail'],
	["y' = x - y", 'ode', 'y = x - 1 + C e^{-x}', 'ok', { C: 2 }],
	['\\ddot{x} + 4x = 0', 'ode', 'x(t) = \\sin(2t)', 'ok'],
	['\\frac{d^2y}{dx^2} = -4y', 'ode', 'y = \\sin(2x)', 'ok'],
	["y''' = y", 'ode', 'y = e^{x}', 'ok'],
	['u_t = k u_{xx}', 'pde', 'u(x,t) = e^{-k t}\\sin(x)', 'ok', { k: 0.5 }],
	['u_t = k u_{xx}', 'pde', 'e^{-k t}\\sin(x)', 'ok', { k: 0.5 }],
	['u_t = k u_{xx}', 'pde', 'u(x,t) = e^{-t}\\sin(x)', 'fail', { k: 0.5 }],
	['u_{tt} = c^2 u_{xx}', 'pde', 'u(x,t) = \\sin(x - c t)', 'ok', { c: 2 }],
	['\\nabla^2 u = 0', 'pde', 'e^{x}\\sin(y)', 'ok'],
	['\\nabla^2 u = 0', 'pde', 'x^2 + y^2', 'fail'],
	['u_t = u_{xx} + u_{yy}', 'pde', 'e^{-2t}\\sin(x)\\sin(y)', 'ok'],
];
for (const [eq, kind, solution, expected, scope] of cases) {
	let status = '';
	try {
		status = verify(eq, kind, solution, scope);
	} catch (err) {
		status = `error: ${(err as Error).message}`;
	}
	check(`verify ${eq} with ${solution}`, status === expected, `got ${status}`);
}

// Every way of writing primes: '' (plain, curly, ″), \prime, \doubleprime (MathLive's ''), \tripleprime, superscripts.
for (const [input, order] of [
	["y''+y=0", 2], ["y^{\\prime\\prime}+y=0", 2], ["y\\prime\\prime+y=0", 2], ["y\\doubleprime+y=0", 2],
	["y^{\\doubleprime}+y=0", 2], ["y^\\doubleprime\\left(x\\right)+y=0", 2], ["y^{''}+y=0", 2], ["y’’+y=0", 2],
	["y″+y=0", 2], ['y"+y=0', 2], ["y\\tripleprime-y=0", 3], ["y^{\\prime}+3y=0", 1],
] as Array<[string, number]>) {
	const parsed = parseDifferentialEquation(input, 'ode');
	check(`primes: ${input}`, !isDiffEqError(parsed) && parsed.order === order, isDiffEqError(parsed) ? parsed.error : String(parsed.order));
}
{
	check('doubleprime solution check', verify('y\\doubleprime + y = 0', 'ode', 'y = \\cos(x) + 2\\sin(x)') === 'ok');
	check('doubleprime wrong solution', verify('y\\doubleprime + y = 0', 'ode', 'y = e^x') === 'fail');
}

if (failures === 0) {
	console.log('All differential equation tests passed.');
} else {
	console.error(`${failures} failure(s)`);
	process.exit(1);
}
