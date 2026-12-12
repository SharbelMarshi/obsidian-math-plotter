/* ── WYSIWYG math input ──────────────────────────────────────────────────────
   Wraps MathLive's <math-field> so expressions are typed directly as typeset
   math (fractions, exponents, roots, Greek…) and read back as LaTeX.
   Fonts are bundled into the plugin, so nothing is fetched from the network.
   ───────────────────────────────────────────────────────────────────────── */

import { MathfieldElement } from 'mathlive';
import amsRegular from '../../node_modules/mathlive/fonts/KaTeX_AMS-Regular.woff2';
import mainBold from '../../node_modules/mathlive/fonts/KaTeX_Main-Bold.woff2';
import mainItalic from '../../node_modules/mathlive/fonts/KaTeX_Main-Italic.woff2';
import mainRegular from '../../node_modules/mathlive/fonts/KaTeX_Main-Regular.woff2';
import mathItalic from '../../node_modules/mathlive/fonts/KaTeX_Math-Italic.woff2';
import size1 from '../../node_modules/mathlive/fonts/KaTeX_Size1-Regular.woff2';
import size2 from '../../node_modules/mathlive/fonts/KaTeX_Size2-Regular.woff2';
import size3 from '../../node_modules/mathlive/fonts/KaTeX_Size3-Regular.woff2';
import size4 from '../../node_modules/mathlive/fonts/KaTeX_Size4-Regular.woff2';
import { toLatex } from '../math/latex';
import { parseMath } from '../math/parser';

export interface MathInput {
	readonly el: HTMLElement;
	getLatex(): string;
	setLatex(latex: string): void;
	/** Insert LaTeX at the end and select its first \placeholder{} for typing. */
	appendLatex(latex: string): void;
	focus(): void;
}

export interface MathInputOptions {
	value: string;
	placeholder?: string;
	ariaLabel?: string;
	cls?: string;
	onInput(latex: string): void;
	/** Enter (without Shift). */
	onEnter?(): void;
	/** Backspace pressed while the field is already empty. */
	onBackspaceEmpty?(): void;
}

const FONTS: Array<[string, string, FontFaceDescriptors]> = [
	['KaTeX_Main', mainRegular, { style: 'normal', weight: '400' }],
	['KaTeX_Main', mainItalic, { style: 'italic', weight: '400' }],
	['KaTeX_Main', mainBold, { style: 'normal', weight: '700' }],
	['KaTeX_Math', mathItalic, { style: 'italic', weight: '400' }],
	['KaTeX_AMS', amsRegular, { style: 'normal', weight: '400' }],
	['KaTeX_Size1', size1, { style: 'normal', weight: '400' }],
	['KaTeX_Size2', size2, { style: 'normal', weight: '400' }],
	['KaTeX_Size3', size3, { style: 'normal', weight: '400' }],
	['KaTeX_Size4', size4, { style: 'normal', weight: '400' }],
];

const fontsLoaded = new WeakSet<Document>();
let configured = false;

function configure(doc: Document): void {
	if (!configured) {
		configured = true;
		MathfieldElement.fontsDirectory = null;
		MathfieldElement.soundsDirectory = null;
		MathfieldElement.keypressSound = null;
		MathfieldElement.plonkSound = null;
	}
	if (!fontsLoaded.has(doc) && typeof FontFace !== 'undefined') {
		fontsLoaded.add(doc);
		for (const [family, url, descriptors] of FONTS) {
			const face = new FontFace(family, `url(${url})`, descriptors);
			// FontFaceSet.add is missing from the ES6-era DOM typings this project uses.
			(doc.fonts as unknown as { add(font: FontFace): void }).add(face);
			face.load().catch((): void => undefined);
		}
	}
}

/**
 * Stored expressions may be plain calculator syntax (`exp(-x)*sin(3x)`);
 * convert those to LaTeX so the editor shows them typeset.
 */
export function sourceToEditorLatex(source: string): string {
	const text = source.trim();
	if (!text || text.includes('\\')) {
		return text;
	}
	try {
		return toLatex(parseMath(text));
	} catch {
		return text;
	}
}

function createFallbackInput(parent: HTMLElement, options: MathInputOptions): MathInput {
	const input = parent.createEl('input', { type: 'text', cls: `mathgraph-input mg-math-fallback-input ${options.cls ?? ''}`.trim() });
	input.value = options.value;
	input.placeholder = options.placeholder ?? '';
	input.setAttr('aria-label', options.ariaLabel ?? 'Expression');
	input.addEventListener('input', () => options.onInput(input.value));
	input.addEventListener('keydown', event => {
		if (event.key === 'Enter' && !event.shiftKey && options.onEnter) {
			event.preventDefault();
			options.onEnter();
		} else if (event.key === 'Backspace' && input.value === '' && options.onBackspaceEmpty) {
			event.preventDefault();
			options.onBackspaceEmpty();
		}
	});
	return {
		el: input,
		getLatex: () => input.value,
		setLatex: value => {
			input.value = value;
		},
		appendLatex: latex => {
			input.value += latex.replace(/\\placeholder\{\}/g, '');
			options.onInput(input.value);
			input.focus();
		},
		focus: () => input.focus(),
	};
}

export function createMathInput(parent: HTMLElement, options: MathInputOptions): MathInput {
	let field: MathfieldElement;
	try {
		configure(parent.ownerDocument);
		field = new MathfieldElement();
	} catch {
		return createFallbackInput(parent, options);
	}
	field.addClass('mg-math-field');
	if (options.cls) {
		field.addClass(...options.cls.split(/\s+/).filter(Boolean));
	}
	field.mathVirtualKeyboardPolicy = 'manual';
	field.smartFence = true;
	field.smartSuperscript = true;
	if (options.placeholder) {
		field.placeholder = options.placeholder;
	}
	field.setAttr('aria-label', options.ariaLabel ?? 'Expression');
	parent.appendChild(field);
	// The context menu (with its "insert matrix…" entries) only makes sense in a
	// full editor; MathLive accepts menu changes once the field is mounted.
	const hideMenu = () => {
		try {
			field.menuItems = [];
		} catch {
			// not mounted yet — the mount listener retries
		}
	};
	field.addEventListener('mount', hideMenu, { once: true });
	if (field.isConnected) {
		hideMenu();
	}
	field.value = sourceToEditorLatex(options.value);
	// Long saved expressions should open showing their beginning, not the caret at the end.
	const showStart = () => {
		try {
			field.position = 0;
		} catch {
			// not mounted yet
		}
	};
	field.addEventListener('mount', showStart, { once: true });
	if (field.isConnected) {
		showStart();
	}

	const read = () => field.getValue('latex-expanded');
	field.addEventListener('input', () => options.onInput(read()));
	// Capture phase: runs before MathLive's own key handling inside the shadow root.
	field.addEventListener('keydown', event => {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			event.stopPropagation();
			options.onEnter?.();
		} else if (event.key === 'Backspace' && !read().trim() && options.onBackspaceEmpty) {
			event.preventDefault();
			event.stopPropagation();
			options.onBackspaceEmpty();
		}
	}, { capture: true });

	return {
		el: field,
		getLatex: read,
		setLatex: latex => {
			field.value = sourceToEditorLatex(latex);
		},
		appendLatex: latex => {
			field.focus();
			field.executeCommand('moveToMathfieldEnd');
			field.insert(latex, { selectionMode: 'placeholder', focus: true });
			options.onInput(read());
		},
		focus: () => {
			// A freshly created field mounts its editor asynchronously; retry next frame.
			field.focus();
			window.requestAnimationFrame(() => {
				if (!field.hasFocus()) {
					field.focus();
				}
			});
		},
	};
}
