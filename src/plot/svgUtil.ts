/* ── Shared SVG helpers for the plot renderers ─────────────────────────────── */

import type { GraphThemeColors } from '../ui/graphThemeColors';

/** Upright LaTeX-like text (numbers, names). 'MG Main' is embedded by svgFontStyle(). */
export const MATH_FONT = "'MG Main','Latin Modern Roman','CMU Serif','STIX Two Text','Times New Roman',serif";
/** Math italic for variables (x, y, θ…). */
export const MATH_ITALIC_FONT = "'MG Math','Latin Modern Math','CMU Serif','STIX Two Math','Times New Roman',serif";
export const UI_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','Inter',Roboto,sans-serif";
export const TICK_FONT = MATH_FONT;

export function esc(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Compact coordinate formatting for path data. */
export function f2(value: number): string {
	return (Math.round(value * 100) / 100).toString();
}

/* TikZ-like colours: blue, red, green!60!black, orange, violet, teal, black, magenta. */
const PALETTE_LIGHT = ['#1a3fd6', '#d01c1c', '#1d8a35', '#e2750a', '#7b2fa8', '#008a8a', '#262626', '#c0287a'];
const PALETTE_DARK = ['#6f9bff', '#ff6b6b', '#5fd175', '#ffab4a', '#c49bff', '#3fd1cb', '#e8e8e8', '#ff79c0'];

export function paletteColor(index: number, isDark: boolean): string {
	const palette = isDark ? PALETTE_DARK : PALETTE_LIGHT;
	return palette[index % palette.length];
}

export interface PlotTheme {
	isDark: boolean;
	axis: string;
	/** Dashed helper lines (TikZ `dashed, gray`). */
	guide: string;
	text: string;
	muted: string;
	gridMajor: string;
	gridMinor: string;
	halo: string;
	pointFill: string;
	panel: string;
}

export function plotTheme(theme: GraphThemeColors): PlotTheme {
	return theme.isDark
		? {
			isDark: true,
			axis: '#e2e2e2',
			guide: '#8a8a8a',
			text: '#ececec',
			muted: '#cfcfcf',
			gridMajor: 'rgba(255,255,255,0.14)',
			gridMinor: 'rgba(255,255,255,0.06)',
			halo: '#1e1e1e',
			pointFill: '#1e1e1e',
			panel: 'rgba(30,30,30,0.86)',
		}
		: {
			isDark: false,
			axis: '#000000',
			guide: '#8c8c8c',
			text: '#000000',
			muted: '#1a1a1a',
			gridMajor: 'rgba(0,0,0,0.13)',
			gridMinor: 'rgba(0,0,0,0.05)',
			halo: '#ffffff',
			pointFill: '#ffffff',
			panel: 'rgba(255,255,255,0.88)',
		};
}

/** Tick step from the 1-2-5 series. */
export function niceStep(span: number, targetCount: number): number {
	if (!Number.isFinite(span) || span <= 0) {
		return 1;
	}
	const raw = span / Math.max(1, targetCount);
	const mag = Math.pow(10, Math.floor(Math.log10(raw)));
	const norm = raw / mag;
	const nice = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
	return nice * mag;
}

export function ticksFor(min: number, max: number, step: number): number[] {
	const out: number[] = [];
	const start = Math.ceil(min / step - 1e-9);
	const end = Math.floor(max / step + 1e-9);
	if (end - start > 400) {
		return out;
	}
	for (let k = start; k <= end; k++) {
		out.push(Number.parseFloat((k * step).toPrecision(12)));
	}
	return out;
}

export function formatTick(value: number, step: number): string {
	if (Math.abs(value) < step * 1e-6) {
		return '0';
	}
	const abs = Math.abs(value);
	let text: string;
	if (abs >= 1e5 || abs < 1e-4) {
		const exp = Math.floor(Math.log10(abs));
		const mant = Number.parseFloat((value / Math.pow(10, exp)).toPrecision(3));
		text = `${mant}×10${superscript(exp)}`;
	} else {
		const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
		text = value.toFixed(Math.min(decimals, 8));
	}
	return text.replace(/^-/, '−');
}

const SUPERS: Record<string, string> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

function superscript(n: number): string {
	return String(n).split('').map(ch => SUPERS[ch] ?? ch).join('');
}

/* ── Colour maps ───────────────────────────────────────────────────────── */

type Stop = [number, number, number, number];

const COLORMAPS: Record<string, Stop[]> = {
	heat: [[0, 49, 54, 149], [0.25, 69, 117, 180], [0.45, 171, 217, 233], [0.6, 254, 224, 144], [0.8, 244, 109, 67], [1, 165, 0, 38]],
	viridis: [[0, 68, 1, 84], [0.25, 59, 82, 139], [0.5, 33, 145, 140], [0.75, 94, 201, 98], [1, 253, 231, 37]],
	hot: [[0, 30, 0, 0], [0.35, 200, 30, 0], [0.7, 255, 190, 0], [1, 255, 255, 220]],
	// Heat for thin mesh lines: the pale middle of `heat` vanishes on white, so this one stays saturated.
	heatLines: [[0, 47, 84, 214], [0.5, 240, 186, 24], [1, 214, 34, 34]],
	// MATLAB's jet: dark blue → blue → cyan → yellow → red → dark red.
	jet: [[0, 0, 0, 143], [0.125, 0, 0, 255], [0.375, 0, 255, 255], [0.625, 255, 255, 0], [0.875, 255, 0, 0], [1, 128, 0, 0]],
};

export function colormapRgb(name: string, t: number): [number, number, number] {
	const stops = COLORMAPS[name] ?? COLORMAPS.heat;
	const u = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
	for (let i = 1; i < stops.length; i++) {
		if (u <= stops[i][0]) {
			const [p0, r0, g0, b0] = stops[i - 1];
			const [p1, r1, g1, b1] = stops[i];
			const k = (u - p0) / (p1 - p0 || 1);
			return [r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k];
		}
	}
	const last = stops[stops.length - 1];
	return [last[1], last[2], last[3]];
}

/** Colour as compact #rrggbb (keeps large 3D meshes small). */
export function rgbString(rgb: [number, number, number], factor = 1): string {
	const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor))).toString(16).padStart(2, '0');
	return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`;
}

/** One-decimal coordinate for dense meshes. */
export function f1(value: number): string {
	return (Math.round(value * 10) / 10).toString();
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => {
		const k = (n + h * 12) % 12;
		return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
	};
	return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** Parse #rgb/#rrggbb/rgb() into components; null for named colours. */
export function parseColor(color: string): [number, number, number] | null {
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
	if (hex) {
		const h = hex[1].length === 3 ? hex[1].split('').map(ch => ch + ch).join('') : hex[1];
		return [Number.parseInt(h.slice(0, 2), 16), Number.parseInt(h.slice(2, 4), 16), Number.parseInt(h.slice(4, 6), 16)];
	}
	const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(color.trim());
	if (rgb) {
		return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
	}
	return null;
}

/* ── Raster images (domain colouring) ──────────────────────────────────── */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(bytes: Uint8Array): string {
	let out = '';
	let i = 0;
	for (; i + 2 < bytes.length; i += 3) {
		const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
		out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
	}
	const rest = bytes.length - i;
	if (rest === 1) {
		const n = bytes[i] << 16;
		out += `${B64[n >> 18]}${B64[(n >> 12) & 63]}==`;
	} else if (rest === 2) {
		const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
		out += `${B64[n >> 18]}${B64[(n >> 12) & 63]}${B64[(n >> 6) & 63]}=`;
	}
	return out;
}

/**
 * Encode RGBA pixels as an image data URL. Uses a canvas (compressed PNG) when
 * a DOM is available, otherwise falls back to an uncompressed BMP.
 */
export function rgbaToDataUrl(width: number, height: number, rgba: Uint8ClampedArray): string {
	try {
		if (typeof document !== 'undefined') {
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const ctx = canvas.getContext('2d');
			if (ctx) {
				const image = ctx.createImageData(width, height);
				image.data.set(rgba);
				ctx.putImageData(image, 0, 0);
				return canvas.toDataURL('image/png');
			}
		}
	} catch {
		// fall through to BMP
	}
	const rowSize = Math.ceil((width * 3) / 4) * 4;
	const size = 54 + rowSize * height;
	const bytes = new Uint8Array(size);
	const view = new DataView(bytes.buffer);
	bytes[0] = 0x42;
	bytes[1] = 0x4d;
	view.setUint32(2, size, true);
	view.setUint32(10, 54, true);
	view.setUint32(14, 40, true);
	view.setInt32(18, width, true);
	view.setInt32(22, height, true);
	view.setUint16(26, 1, true);
	view.setUint16(28, 24, true);
	view.setUint32(34, rowSize * height, true);
	for (let y = 0; y < height; y++) {
		const row = 54 + (height - 1 - y) * rowSize;
		for (let x = 0; x < width; x++) {
			const src = (y * width + x) * 4;
			bytes[row + x * 3] = rgba[src + 2];
			bytes[row + x * 3 + 1] = rgba[src + 1];
			bytes[row + x * 3 + 2] = rgba[src];
		}
	}
	return `data:image/bmp;base64,${base64(bytes)}`;
}
