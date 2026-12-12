/* ── AST → display formats ───────────────────────────────────────────────────
   - toLatex: typeset by Obsidian's MathJax in the builder and graph legend
   - toSvgMarkup: <tspan> runs (italic variables, raised exponents) so labels
     inside exported SVGs still look like math without needing MathJax
   ───────────────────────────────────────────────────────────────────────── */

import { GREEK_NAMES, parseMath, type Node, type RelOp } from './parser';

const GREEK = new Set(GREEK_NAMES);

const LATEX_FUNCTIONS: Record<string, string> = {
	sin: '\\sin', cos: '\\cos', tan: '\\tan', sec: '\\sec', csc: '\\csc', cot: '\\cot',
	asin: '\\arcsin', acos: '\\arccos', atan: '\\arctan', sinh: '\\sinh', cosh: '\\cosh',
	tanh: '\\tanh', coth: '\\coth', ln: '\\ln', log: '\\log', exp: '\\exp', min: '\\min',
	max: '\\max', arg: '\\arg', re: '\\operatorname{Re}', im: '\\operatorname{Im}',
	gamma: '\\Gamma', log10: '\\log_{10}', log2: '\\log_{2}',
};

const REL_LATEX: Record<RelOp, string> = { '=': '=', '<': '<', '>': '>', '<=': '\\le', '>=': '\\ge' };
const REL_TEXT: Record<RelOp, string> = { '=': '=', '<': '<', '>': '>', '<=': '≤', '>=': '≥' };

function precedence(node: Node): number {
	switch (node.k) {
		case 'rel':
		case 'list':
			return 0;
		case 'piece':
			return 6; // \begin{cases} / \{…\} are self-delimiting
		case 'bin':
			if (node.op === '+' || node.op === '-') {
				return 1;
			}
			if (node.op === '*') {
				return 2;
			}
			if (node.op === '/') {
				return 5; // typeset as a fraction — atomic
			}
			return 4;
		case 'neg':
			return 1.5;
		case 'num':
			return node.v < 0 ? 1.5 : 6;
		case 'sum':
		case 'prod':
			return 1.8;
		default:
			return 6;
	}
}

function formatNumber(v: number): string {
	if (!Number.isFinite(v)) {
		return v > 0 ? '\\infty' : '-\\infty';
	}
	if (Number.isInteger(v)) {
		return String(v);
	}
	const text = String(Number.parseFloat(v.toPrecision(10)));
	if (/e/.test(text)) {
		const [mant, exp] = text.split('e');
		return `${mant}\\times 10^{${Number.parseInt(exp, 10)}}`;
	}
	return text;
}

/** LaTeX for a variable or parameter name: `omega` → `\omega`, `v_in` → `v_{\mathrm{in}}`. */
export function symbolLatex(name: string): string {
	const prime = name.endsWith("'") ? "'" : '';
	const base = prime ? name.slice(0, -1) : name;
	if (base === 'pi') {
		return `\\pi${prime}`;
	}
	if (base === 'inf') {
		return '\\infty';
	}
	const [head, sub] = base.split('_');
	let out: string;
	if (GREEK.has(head)) {
		out = `\\${head}`;
	} else if (head.length > 1) {
		out = `\\mathit{${head}}`;
	} else {
		out = head;
	}
	if (sub) {
		out += `_{${sub.length > 1 && /[A-Za-z]/.test(sub) ? `\\mathrm{${sub}}` : sub}}`;
	}
	return out + prime;
}

function wrap(latex: string): string {
	return `\\left(${latex}\\right)`;
}

function startsWithDigit(latex: string): boolean {
	return /^[\d.]/.test(latex);
}

export function toLatex(node: Node): string {
	switch (node.k) {
		case 'num':
			return formatNumber(node.v);
		case 'sym':
			return symbolLatex(node.name);
		case 'neg': {
			const inner = toLatex(node.a);
			return `-${precedence(node.a) <= 1.5 ? wrap(inner) : inner}`;
		}
		case 'fact': {
			const inner = toLatex(node.a);
			return `${precedence(node.a) < 6 ? wrap(inner) : inner}!`;
		}
		case 'bin': {
			if (node.op === '/') {
				return `\\frac{${toLatex(node.a)}}{${toLatex(node.b)}}`;
			}
			if (node.op === '^') {
				// sin^2(x) style for powers of trig calls.
				if (node.a.k === 'call' && LATEX_FUNCTIONS[node.a.fn] && node.a.args.length === 1
					&& !node.a.fn.startsWith('log') && node.a.fn !== 'gamma') {
					return `${LATEX_FUNCTIONS[node.a.fn]}^{${toLatex(node.b)}}${wrap(toLatex(node.a.args[0]))}`;
				}
				const base = toLatex(node.a);
				const needsWrap = precedence(node.a) < 5 || (node.a.k === 'num' && node.a.v < 0) || node.a.k === 'bin';
				return `${needsWrap ? wrap(base) : base}^{${toLatex(node.b)}}`;
			}
			const pa = precedence(node.a);
			const pb = precedence(node.b);
			const opPrec = node.op === '*' ? 2 : 1;
			let left = toLatex(node.a);
			let right = toLatex(node.b);
			if (pa < opPrec) {
				left = wrap(left);
			}
			if (node.op === '-' ? pb <= 1.5 : pb < opPrec || (node.op === '*' && pb < 2)) {
				right = wrap(right);
			}
			if (node.op === '*') {
				const sep = startsWithDigit(right) || right.startsWith('-') || /[\d.]$/.test(left) && /^\\frac/.test(right)
					? ' \\cdot '
					: (/[A-Za-z0-9}]$/.test(left) && /^[A-Za-z]/.test(right) ? ' ' : ' ');
				return `${left}${sep}${right}`;
			}
			if (node.op === '+' && right.startsWith('-')) {
				return `${left} ${right}`;
			}
			return `${left} ${node.op} ${right}`;
		}
		case 'call': {
			const args = node.args.map(toLatex);
			switch (node.fn) {
				case 'abs': return `\\left|${args[0]}\\right|`;
				case 'sqrt': return `\\sqrt{${args[0]}}`;
				case 'cbrt': return `\\sqrt[3]{${args[0]}}`;
				case 'root': return `\\sqrt[${args[1]}]{${args[0]}}`;
				case 'floor': return `\\left\\lfloor ${args[0]} \\right\\rfloor`;
				case 'ceil': return `\\left\\lceil ${args[0]} \\right\\rceil`;
				case 'conj': return `\\overline{${args[0]}}`;
				case 'exp': return `e^{${args[0]}}`;
				case 'factorial': return `${wrap(args[0])}!`;
				case 'logb': return `\\log_{${args[1]}}${wrap(args[0])}`;
				case 'pow': return `${wrap(args[0])}^{${args[1]}}`;
				default: {
					const name = LATEX_FUNCTIONS[node.fn] ?? `\\operatorname{${node.fn}}`;
					return `${name}${wrap(args.join(', '))}`;
				}
			}
		}
		case 'tuple':
			return wrap(node.items.map(toLatex).join(', '));
		case 'list':
			return node.items.map(toLatex).join(',\\ ');
		case 'sum':
		case 'prod': {
			const body = toLatex(node.body);
			const op = node.k === 'sum' ? '\\sum' : '\\prod';
			return `${op}_{${symbolLatex(node.v)}=${toLatex(node.from)}}^{${toLatex(node.to)}} ${precedence(node.body) <= 1 ? wrap(body) : body}`;
		}
		case 'rel': {
			let out = toLatex(node.items[0]);
			node.ops.forEach((op, index) => {
				out += ` ${REL_LATEX[op]} ${toLatex(node.items[index + 1])}`;
			});
			return out;
		}
		case 'piece': {
			const only = node.cases[0];
			if (node.cases.length === 1 && only.cond) {
				// Restriction: f(x) \{0 < x < 2\}
				return `${toLatex(only.value)}\\ \\left\\{${toLatex(only.cond)}\\right\\}`;
			}
			const rows = node.cases.map(c => `${toLatex(c.value)} & ${c.cond ? toLatex(c.cond) : '\\text{otherwise}'}`);
			return `\\begin{cases} ${rows.join(' \\\\ ')} \\end{cases}`;
		}
	}
}

/* ── SVG text markup ───────────────────────────────────────────────────── */

const GREEK_UNICODE: Record<string, string> = {
	alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
	theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
	rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
	Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ',
	Omega: 'Ω',
};

const TEXT_FUNCTIONS: Record<string, string> = {
	asin: 'arcsin', acos: 'arccos', atan: 'arctan', re: 'Re', im: 'Im', gamma: 'Γ', log10: 'log₁₀', log2: 'log₂',
};

/** Math-italic face for variables; matches MATH_ITALIC_FONT in plot/svgUtil (quotes are SVG-safe). */
const ITALIC_FAMILY = "'MG Math','Latin Modern Math','CMU Serif','STIX Two Math','Times New Roman',serif";

function escapeXml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Builds SVG <tspan> markup. Superscripts shift by explicit `dy` so the result
 * renders identically in browsers, Obsidian and exported files.
 */
class SvgMathWriter {
	private parts: string[] = [];

	constructor(private readonly fontSize: number) {}

	text(value: string, italic = false): void {
		if (!value) {
			return;
		}
		this.parts.push(italic
			? `<tspan font-style="italic" font-family="${ITALIC_FAMILY}">${escapeXml(value)}</tspan>`
			: `<tspan>${escapeXml(value)}</tspan>`);
	}

	sup(render: () => void, level: number): void {
		const shift = this.fontSize * 0.42 * Math.pow(0.72, level);
		const size = Math.round(this.fontSize * Math.pow(0.72, level + 1) * 10) / 10;
		this.parts.push(`<tspan dy="${(-shift).toFixed(1)}" font-size="${size}">`);
		render();
		this.parts.push('</tspan>');
		// An empty-width tspan returns the baseline after the raised run.
		this.parts.push(`<tspan dy="${shift.toFixed(1)}" font-size="${Math.round(this.fontSize * Math.pow(0.72, level) * 10) / 10}">​</tspan>`);
	}

	/** Subscript run rendered by a callback (TeX labels: `v_{\\mathrm{in}}`). */
	subWith(render: () => void, level: number): void {
		const shift = this.fontSize * 0.22 * Math.pow(0.72, level);
		const size = Math.round(this.fontSize * Math.pow(0.72, level + 1) * 10) / 10;
		this.parts.push(`<tspan dy="${shift.toFixed(1)}" font-size="${size}">`);
		render();
		this.parts.push('</tspan>');
		this.parts.push(`<tspan dy="${(-shift).toFixed(1)}" font-size="${Math.round(this.fontSize * Math.pow(0.72, level) * 10) / 10}">​</tspan>`);
	}

	sub(textValue: string, level: number): void {
		const shift = this.fontSize * 0.22 * Math.pow(0.72, level);
		const size = Math.round(this.fontSize * Math.pow(0.72, level + 1) * 10) / 10;
		this.parts.push(`<tspan dy="${shift.toFixed(1)}" font-size="${size}">${escapeXml(textValue)}</tspan>`);
		this.parts.push(`<tspan dy="${(-shift).toFixed(1)}" font-size="${Math.round(this.fontSize * Math.pow(0.72, level) * 10) / 10}">​</tspan>`);
	}

	toString(): string {
		return this.parts.join('');
	}
}

function symbolText(name: string): { base: string; sub?: string; italic: boolean; prime: string } {
	const prime = name.endsWith("'") ? '′' : '';
	const raw = prime ? name.slice(0, -1) : name;
	const [head, sub] = raw.split('_');
	if (head === 'inf') {
		return { base: '∞', italic: false, prime };
	}
	if (GREEK_UNICODE[head]) {
		return { base: GREEK_UNICODE[head], sub, italic: head !== 'pi' && head === head.toLowerCase(), prime };
	}
	return { base: head, sub, italic: true, prime };
}

function writeSvg(node: Node, w: SvgMathWriter, level: number): void {
	const group = (inner: Node, force = false) => {
		if (force) {
			w.text('(');
			writeSvg(inner, w, level);
			w.text(')');
		} else {
			writeSvg(inner, w, level);
		}
	};
	switch (node.k) {
		case 'num':
			w.text(node.v < 0 ? `−${formatPlainNumber(-node.v)}` : formatPlainNumber(node.v));
			return;
		case 'sym': {
			const s = symbolText(node.name);
			w.text(s.base, s.italic);
			if (s.sub) {
				w.sub(s.sub, level);
			}
			if (s.prime) {
				w.text(s.prime);
			}
			return;
		}
		case 'neg':
			w.text('−');
			group(node.a, precedence(node.a) <= 1.5);
			return;
		case 'fact':
			group(node.a, precedence(node.a) < 6);
			w.text('!');
			return;
		case 'bin': {
			if (node.op === '^') {
				const isCallPower = node.a.k === 'call' && node.a.args.length === 1 && node.a.fn !== 'abs' && node.a.fn !== 'sqrt';
				if (isCallPower && node.a.k === 'call') {
					w.text(TEXT_FUNCTIONS[node.a.fn] ?? node.a.fn);
					w.sup(() => writeSvg(node.b, w, level + 1), level);
					w.text('(');
					writeSvg(node.a.args[0], w, level);
					w.text(')');
					return;
				}
				group(node.a, precedence(node.a) < 6 || node.a.k === 'bin');
				w.sup(() => writeSvg(node.b, w, level + 1), level);
				return;
			}
			if (node.op === '/') {
				group(node.a, precedence(node.a) < 4);
				w.text('/');
				group(node.b, precedence(node.b) < 6);
				return;
			}
			const opPrec = node.op === '*' ? 2 : 1;
			group(node.a, precedence(node.a) < opPrec);
			if (node.op === '*') {
				const needsDot = node.b.k === 'num' || (node.b.k === 'neg');
				w.text(needsDot ? '·' : '');
			} else {
				w.text(node.op === '-' ? ' − ' : ' + ');
			}
			group(node.b, node.op === '-' ? precedence(node.b) <= 1.5 : precedence(node.b) < opPrec);
			return;
		}
		case 'call': {
			if (node.fn === 'abs') {
				w.text('|');
				writeSvg(node.args[0], w, level);
				w.text('|');
				return;
			}
			if (node.fn === 'sqrt' || node.fn === 'cbrt') {
				w.text(node.fn === 'sqrt' ? '√' : '∛');
				group(node.args[0], precedence(node.args[0]) < 6);
				return;
			}
			if (node.fn === 'exp') {
				w.text('e', true);
				w.sup(() => writeSvg(node.args[0], w, level + 1), level);
				return;
			}
			w.text(TEXT_FUNCTIONS[node.fn] ?? node.fn);
			w.text('(');
			node.args.forEach((arg, index) => {
				if (index > 0) {
					w.text(', ');
				}
				writeSvg(arg, w, level);
			});
			w.text(')');
			return;
		}
		case 'tuple':
			w.text('(');
			node.items.forEach((item, index) => {
				if (index > 0) {
					w.text(', ');
				}
				writeSvg(item, w, level);
			});
			w.text(')');
			return;
		case 'list':
			node.items.forEach((item, index) => {
				if (index > 0) {
					w.text(', ');
				}
				writeSvg(item, w, level);
			});
			return;
		case 'sum':
		case 'prod':
			w.text(node.k === 'sum' ? 'Σ' : 'Π');
			writeSvg(node.body, w, level);
			return;
		case 'rel':
			writeSvg(node.items[0], w, level);
			node.ops.forEach((op, index) => {
				w.text(` ${REL_TEXT[op]} `);
				writeSvg(node.items[index + 1], w, level);
			});
			return;
		case 'piece':
			// One line in SVG: value {cond}; value {cond}; …
			w.text('{ ');
			node.cases.forEach((c, index) => {
				if (index > 0) {
					w.text(';  ');
				}
				writeSvg(c.value, w, level);
				w.text(c.cond ? ' if ' : ' otherwise');
				if (c.cond) {
					writeSvg(c.cond, w, level);
				}
			});
			w.text(' }');
			return;
	}
}

function formatPlainNumber(v: number): string {
	if (!Number.isFinite(v)) {
		return '∞';
	}
	return String(Number.parseFloat(v.toPrecision(8)));
}

export function toSvgMarkup(node: Node, fontSize: number): string {
	const writer = new SvgMathWriter(fontSize);
	writeSvg(node, writer, 0);
	return writer.toString();
}

/* ── TeX labels ────────────────────────────────────────────────────────── */

const TEX_SYMBOLS: Record<string, string> = {
	cdot: '·', times: '×', pm: '±', mp: '∓', infty: '∞', partial: '∂', nabla: '∇', circ: '∘', degree: '°',
	approx: '≈', neq: '≠', ne: '≠', leq: '≤', le: '≤', geq: '≥', ge: '≥', to: '→', rightarrow: '→', leftarrow: '←',
	ell: 'ℓ', hbar: 'ℏ', prime: '′', ldots: '…', cdots: '⋯', langle: '⟨', rangle: '⟩', vert: '|', Vert: '‖',
	lbrace: '{', rbrace: '}', '{': '{', '}': '}', '%': '%', '$': '$', '&': '&', '#': '#', '_': '_',
};
const TEX_FUNCTIONS = new Set([
	'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
	'ln', 'log', 'exp', 'max', 'min', 'det', 'lim', 'sup', 'inf', 'Re', 'Im', 'arg', 'deg',
]);
const TEX_UPRIGHT = new Set(['mathrm', 'text', 'textrm', 'rm', 'operatorname', 'mbox', 'textnormal', 'mathsf', 'textsf']);
const TEX_SPACES: Record<string, string> = { ',': ' ', ';': ' ', ':': ' ', ' ': ' ', quad: ' ', qquad: '  ', '!': '' };

/**
 * Typeset a TeX label as written, like TikZ does — letters italic, digits and
 * punctuation upright, ^ and _ raised and lowered, \mathrm{…} upright. Unlike
 * formulas, nothing is re-ordered or parenthesised: `E\,(cm^2/s^2)` stays as typed.
 */
function writeTexLabel(tex: string, w: SvgMathWriter, level: number): void {
	let i = 0;
	const readGroup = (): string => {
		while (tex[i] === ' ') {
			i++;
		}
		if (tex[i] === '{') {
			let depth = 0;
			const start = i + 1;
			for (; i < tex.length; i++) {
				if (tex[i] === '{') {
					depth++;
				} else if (tex[i] === '}' && --depth === 0) {
					return tex.slice(start, i++);
				}
			}
			return tex.slice(start);
		}
		if (tex[i] === '\\') {
			const m = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
			const token = m ? m[0] : '\\';
			i += token.length;
			return token;
		}
		return tex[i++] ?? '';
	};
	const plain = (text: string, upright: boolean) => {
		for (const run of text.match(/[A-Za-z]+|[^A-Za-z]+/g) ?? []) {
			const italic = !upright && /[A-Za-z]/.test(run);
			w.text(italic ? run : run.replace(/-/g, '−'), italic);
		}
	};
	while (i < tex.length) {
		const ch = tex[i];
		if (ch === '^' || ch === '_') {
			i++;
			const inner = readGroup();
			const render = () => writeTexLabel(inner, w, level + 1);
			if (ch === '^') {
				w.sup(render, level);
			} else {
				w.subWith(render, level);
			}
			continue;
		}
		if (ch === '{' ) {
			writeTexLabel(readGroup(), w, level);
			continue;
		}
		if (ch === '}') {
			i++;
			continue;
		}
		if (ch === '~') {
			w.text(' ');
			i++;
			continue;
		}
		if (ch === '\\') {
			const m = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
			const name = m ? m[1] : '';
			i += m ? m[0].length : 1;
			if (name in TEX_SPACES) {
				w.text(TEX_SPACES[name]);
			} else if (GREEK_UNICODE[name]) {
				w.text(GREEK_UNICODE[name], name === name.toLowerCase() && name !== 'pi');
			} else if (TEX_SYMBOLS[name]) {
				w.text(TEX_SYMBOLS[name]);
			} else if (TEX_FUNCTIONS.has(name)) {
				w.text(name);
			} else if (TEX_UPRIGHT.has(name)) {
				plain(readGroup(), true);
			} else if (name === 'frac' || name === 'tfrac' || name === 'dfrac') {
				const num = readGroup();
				const den = readGroup();
				writeTexLabel(num, w, level);
				w.text('/');
				writeTexLabel(den, w, level);
			} else if (name === 'sqrt') {
				w.text('√(');
				writeTexLabel(readGroup(), w, level);
				w.text(')');
			} else if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' || name === 'displaystyle') {
				// Sizing commands: the delimiter that follows is drawn as plain text.
			} else if (name === 'mathit' || name === 'mathbf' || name === 'boldsymbol' || name === 'vec' || name === 'hat' || name === 'bar' || name === 'tilde') {
				writeTexLabel(readGroup(), w, level);
			} else {
				w.text(name);
			}
			continue;
		}
		// A run of ordinary characters up to the next special one.
		const m = /^[^\\^_{}~]+/.exec(tex.slice(i));
		const run = m ? m[0] : ch;
		plain(run, false);
		i += run.length;
	}
}

export function texLabelToSvgMarkup(tex: string, fontSize: number): string {
	const writer = new SvgMathWriter(fontSize);
	writeTexLabel(tex, writer, 0);
	return writer.toString();
}

/** A label is treated as math when wrapped in $…$ or when it looks like a formula. */
const MATHY_LABEL = /^[A-Za-zα-ωΑ-Ω]('|′)?(_\{?\w+\}?)?(\([^()]*\))?$/;

/**
 * Convert a user label to SVG markup: `$…$` segments and formula-like labels
 * (x, f(x), u(x,t)) are typeset; everything else is plain text.
 */
export function labelToSvgMarkup(label: string, fontSize: number): string {
	const trimmed = label.trim();
	if (!trimmed) {
		return '';
	}
	if (!trimmed.includes('$')) {
		if (MATHY_LABEL.test(trimmed) || /^[A-Za-z]$/.test(trimmed)) {
			try {
				return toSvgMarkup(parseMath(trimmed), fontSize);
			} catch {
				return escapeXml(trimmed);
			}
		}
		return escapeXml(trimmed);
	}
	const segments = trimmed.split(/(\$[^$]+\$)/g).filter(Boolean);
	return segments.map(segment => {
		if (segment.startsWith('$') && segment.endsWith('$') && segment.length > 2) {
			return texLabelToSvgMarkup(segment.slice(1, -1), fontSize);
		}
		return escapeXml(segment);
	}).join('');
}

/** Plain-text length estimate for layout (tspans don't have a measurable width here). */
export function estimateLabelWidth(label: string, fontSize: number): number {
	const plain = label.replace(/\$/g, '').replace(/\\[A-Za-z]+/g, 'x');
	return plain.length * fontSize * 0.55;
}

/** LaTeX for a label: $…$ segments kept as math, other text wrapped in \text{}. */
export function labelToLatex(label: string): string {
	const trimmed = label.trim();
	if (!trimmed.includes('$')) {
		if (MATHY_LABEL.test(trimmed)) {
			try {
				return toLatex(parseMath(trimmed));
			} catch {
				// fall through
			}
		}
		return `\\text{${trimmed.replace(/[{}\\]/g, '')}}`;
	}
	return trimmed.split(/(\$[^$]+\$)/g).filter(Boolean).map(segment => (
		segment.startsWith('$') && segment.endsWith('$') ? segment.slice(1, -1) : `\\text{${segment.replace(/[{}\\]/g, '')}}`
	)).join('');
}
