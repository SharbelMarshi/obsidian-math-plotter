/* ── Embedded Computer Modern fonts ──────────────────────────────────────────
   Graphs are shown as <img> data URLs and exported as standalone files, so
   they cannot see fonts loaded into the page. Two KaTeX faces (Computer
   Modern lookalikes, already bundled for the math editor) are embedded in
   every SVG so tick labels and axis names look like LaTeX/TikZ output.
   ───────────────────────────────────────────────────────────────────────── */

import mainRegular from '../../node_modules/mathlive/fonts/KaTeX_Main-Regular.woff2';
import mathItalic from '../../node_modules/mathlive/fonts/KaTeX_Math-Italic.woff2';

/** Upright text: numbers, function names, plain labels. */
export const MG_MAIN_FAMILY = 'MG Main';
/** Math italic: variables, Greek letters. */
export const MG_MATH_FAMILY = 'MG Math';

function asFontUrl(src: string): string {
	// esbuild's dataurl loader may tag woff2 as octet-stream; browsers sniff it either way.
	return typeof src === 'string' ? src : '';
}

let cached: string | null = null;

/** `<style>` block declaring the embedded faces (empty if the fonts are unavailable). */
export function svgFontStyle(): string {
	if (cached !== null) {
		return cached;
	}
	const main = asFontUrl(mainRegular);
	const italic = asFontUrl(mathItalic);
	if (!main.startsWith('data:') || !italic.startsWith('data:')) {
		// Non-inlined URLs would not load inside an <img>; rely on the fallback stack.
		cached = '';
		return cached;
	}
	cached = `<style>@font-face{font-family:'${MG_MAIN_FAMILY}';font-style:normal;font-weight:400;src:url(${main}) format('woff2');}`
		+ `@font-face{font-family:'${MG_MATH_FAMILY}';font-style:italic;font-weight:400;src:url(${italic}) format('woff2');}</style>`;
	return cached;
}
