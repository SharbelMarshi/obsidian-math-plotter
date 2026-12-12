/* ── 3D scalar data for colour cubes ─────────────────────────────────────────
   A CSV / TSV / whitespace table with columns x, y, z, value (one row per
   sample, header optional) — the format MATLAB's `writematrix([X(:) Y(:) Z(:) V(:)])`
   or NumPy's `savetxt` produce. Gridded data (every combination of the unique
   x, y and z values present) is sampled trilinearly; scattered data uses the
   nearest sample.

   Rendering is synchronous, so files are read ahead of time: `ensureFieldData`
   loads the spec's file through the UI bridge, and `fieldDataFor` returns the
   parsed table (or the load error) from the cache.
   ───────────────────────────────────────────────────────────────────────── */

import { readVaultText, vaultFileVersion } from '../ui/uiBridge';
import type { GraphSpec } from '../spec/graphSpec';

export interface FieldData {
	/** Name of the value column from the header, if any (used for the colour bar). */
	valueName: string;
	axisNames: [string, string, string];
	bounds: { x: [number, number]; y: [number, number]; z: [number, number]; v: [number, number] };
	count: number;
	sample: (x: number, y: number, z: number) => number;
}

type CacheEntry = { version: string; data: FieldData } | { version: string; error: string };

const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<boolean>>();

/** The parsed data for a path, the error that loading it produced, or null while not loaded. */
export function fieldDataFor(path: string): FieldData | { error: string } | null {
	const entry = cache.get(path.trim());
	if (!entry) {
		return null;
	}
	return 'data' in entry ? entry.data : { error: entry.error };
}

/** Every data file a spec draws: the first expression's and each additional expression's. */
export function specFieldDataPaths(spec: GraphSpec): string[] {
	const paths = [spec.fieldData, ...(spec.expressions ?? []).map(entry => entry?.fieldData)]
		.map(path => path?.trim() ?? '')
		.filter(Boolean);
	return [...new Set(paths)];
}

/**
 * Load (or reload, when they changed) the spec's data files. Resolves true when a
 * cached table or error changed, so callers know to redraw. Never rejects.
 */
export async function ensureFieldData(spec: GraphSpec): Promise<boolean> {
	const results = await Promise.all(specFieldDataPaths(spec).map(ensureDataFile));
	return results.some(Boolean);
}

async function ensureDataFile(path: string): Promise<boolean> {
	const version = vaultFileVersion(path) ?? '';
	const cached = cache.get(path);
	if (cached && cached.version === version) {
		return false;
	}
	const inFlight = pending.get(path);
	if (inFlight) {
		return inFlight;
	}
	const job = (async () => {
		try {
			const text = await readVaultText(path);
			if (text === null) {
				cache.set(path, { version, error: `Data file not found: ${path}` });
				return true;
			}
			cache.set(path, { version, data: parseFieldData(text) });
		} catch (err) {
			cache.set(path, { version, error: err instanceof Error ? err.message : String(err) });
		} finally {
			pending.delete(path);
		}
		return true;
	})();
	pending.set(path, job);
	return job;
}

/** Put already-read text into the cache (tests and the UI preview). */
export function registerFieldData(path: string, text: string): void {
	try {
		cache.set(path.trim(), { version: 'registered', data: parseFieldData(text) });
	} catch (err) {
		cache.set(path.trim(), { version: 'registered', error: err instanceof Error ? err.message : String(err) });
	}
}

/* ── Parsing ───────────────────────────────────────────────────────────── */

export function parseFieldData(text: string): FieldData {
	const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !/^[#%]/.test(line));
	if (lines.length === 0) {
		throw new Error('The data file is empty.');
	}
	const split = delimiterOf(lines[0]);
	let header: string[] | null = null;
	const first = split(lines[0]);
	if (first.some(cell => cell !== '' && !Number.isFinite(Number(cell)))) {
		header = first.map(cell => cell.replace(/^["']|["']$/g, '').trim());
		lines.shift();
	}
	const columns = header?.length ?? split(lines[0] ?? '').length;
	if (columns < 4) {
		throw new Error('A colour cube needs four columns: x, y, z and the value.');
	}
	// Pick x, y, z by name when the header has them; the value is the first other column.
	let ix = 0;
	let iy = 1;
	let iz = 2;
	let iv = 3;
	if (header) {
		const lower = header.map(h => h.toLowerCase().replace(/\s*[[(].*$/, ''));
		const find = (name: string) => lower.indexOf(name);
		if (find('x') >= 0 && find('y') >= 0 && find('z') >= 0) {
			ix = find('x');
			iy = find('y');
			iz = find('z');
			iv = header.findIndex((_, i) => i !== ix && i !== iy && i !== iz);
		}
	}

	const n = lines.length;
	const xs = new Float64Array(n);
	const ys = new Float64Array(n);
	const zs = new Float64Array(n);
	const vs = new Float64Array(n);
	let count = 0;
	for (const line of lines) {
		const cells = split(line);
		const x = Number(cells[ix]);
		const y = Number(cells[iy]);
		const z = Number(cells[iz]);
		const v = Number(cells[iv]);
		if (![x, y, z].every(Number.isFinite)) {
			continue;
		}
		xs[count] = x;
		ys[count] = y;
		zs[count] = z;
		vs[count] = Number.isFinite(v) ? v : Number.NaN;
		count++;
	}
	if (count === 0) {
		throw new Error('No numeric rows found in the data file.');
	}
	const bx = extent(xs, count);
	const by = extent(ys, count);
	const bz = extent(zs, count);
	const bv = extent(vs, count);
	const sample = gridSampler(xs, ys, zs, vs, count) ?? nearestSampler(xs, ys, zs, vs, count, bx, by, bz);
	return {
		valueName: header?.[iv] ?? '',
		axisNames: header ? [header[ix], header[iy], header[iz]] : ['x', 'y', 'z'],
		bounds: { x: bx, y: by, z: bz, v: bv },
		count,
		sample,
	};
}

function delimiterOf(line: string): (line: string) => string[] {
	if (line.includes('\t')) {
		return l => l.split('\t').map(c => c.trim());
	}
	if (line.includes(',')) {
		return l => l.split(',').map(c => c.trim());
	}
	if (line.includes(';')) {
		return l => l.split(';').map(c => c.trim().replace(',', '.'));
	}
	return l => l.split(/\s+/);
}

function extent(values: Float64Array, count: number): [number, number] {
	let lo = Infinity;
	let hi = -Infinity;
	for (let i = 0; i < count; i++) {
		const v = values[i];
		if (Number.isFinite(v)) {
			lo = Math.min(lo, v);
			hi = Math.max(hi, v);
		}
	}
	return Number.isFinite(lo) ? [lo, hi] : [0, 1];
}

/** Sorted unique values, merging ones closer than a tiny tolerance. */
function uniqueSorted(values: Float64Array, count: number): number[] {
	const sorted = Array.from(values.subarray(0, count)).sort((a, b) => a - b);
	const span = sorted[sorted.length - 1] - sorted[0] || 1;
	const out: number[] = [];
	for (const v of sorted) {
		if (out.length === 0 || v - out[out.length - 1] > span * 1e-9) {
			out.push(v);
		}
	}
	return out;
}

function indexIn(axis: number[], value: number): number {
	let lo = 0;
	let hi = axis.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (axis[mid] < value - Math.abs(value) * 1e-9 - 1e-12) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

/** Trilinear sampling when the rows form a full x × y × z grid; null otherwise. */
function gridSampler(xs: Float64Array, ys: Float64Array, zs: Float64Array, vs: Float64Array, count: number) {
	const ux = uniqueSorted(xs, count);
	const uy = uniqueSorted(ys, count);
	const uz = uniqueSorted(zs, count);
	const nx = ux.length;
	const ny = uy.length;
	const nz = uz.length;
	if (nx < 2 || ny < 2 || nz < 2 || nx * ny * nz !== count) {
		return null;
	}
	const grid = new Float64Array(count).fill(Number.NaN);
	for (let i = 0; i < count; i++) {
		grid[(indexIn(uz, zs[i]) * ny + indexIn(uy, ys[i])) * nx + indexIn(ux, xs[i])] = vs[i];
	}
	const locate = (axis: number[], v: number): [number, number] => {
		if (v <= axis[0]) {
			return [0, 0];
		}
		if (v >= axis[axis.length - 1]) {
			return [axis.length - 2, 1];
		}
		let lo = 0;
		let hi = axis.length - 1;
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (axis[mid] <= v) {
				lo = mid;
			} else {
				hi = mid;
			}
		}
		return [lo, (v - axis[lo]) / (axis[lo + 1] - axis[lo])];
	};
	return (x: number, y: number, z: number): number => {
		const [i, fx] = locate(ux, x);
		const [j, fy] = locate(uy, y);
		const [k, fz] = locate(uz, z);
		const at = (di: number, dj: number, dk: number) => grid[((k + dk) * ny + (j + dj)) * nx + (i + di)];
		const c00 = at(0, 0, 0) * (1 - fx) + at(1, 0, 0) * fx;
		const c10 = at(0, 1, 0) * (1 - fx) + at(1, 1, 0) * fx;
		const c01 = at(0, 0, 1) * (1 - fx) + at(1, 0, 1) * fx;
		const c11 = at(0, 1, 1) * (1 - fx) + at(1, 1, 1) * fx;
		const c0 = c00 * (1 - fy) + c10 * fy;
		const c1 = c01 * (1 - fy) + c11 * fy;
		return c0 * (1 - fz) + c1 * fz;
	};
}

/** Nearest-sample lookup for scattered data, via a uniform bucket grid. */
function nearestSampler(
	xs: Float64Array,
	ys: Float64Array,
	zs: Float64Array,
	vs: Float64Array,
	count: number,
	bx: [number, number],
	by: [number, number],
	bz: [number, number],
) {
	const g = Math.max(2, Math.min(48, Math.round(Math.cbrt(count / 2))));
	const sx = (bx[1] - bx[0]) || 1;
	const sy = (by[1] - by[0]) || 1;
	const sz = (bz[1] - bz[0]) || 1;
	const cell = (v: number, lo: number, span: number) => Math.min(g - 1, Math.max(0, Math.floor(((v - lo) / span) * g)));
	const buckets: number[][] = Array.from({ length: g * g * g }, (): number[] => []);
	for (let i = 0; i < count; i++) {
		buckets[(cell(zs[i], bz[0], sz) * g + cell(ys[i], by[0], sy)) * g + cell(xs[i], bx[0], sx)].push(i);
	}
	return (x: number, y: number, z: number): number => {
		const cx = cell(x, bx[0], sx);
		const cy = cell(y, by[0], sy);
		const cz = cell(z, bz[0], sz);
		let best = -1;
		let bestD = Infinity;
		let foundAt = -1;
		for (let r = 0; r < g; r++) {
			for (let k = Math.max(0, cz - r); k <= Math.min(g - 1, cz + r); k++) {
				for (let j = Math.max(0, cy - r); j <= Math.min(g - 1, cy + r); j++) {
					for (let i = Math.max(0, cx - r); i <= Math.min(g - 1, cx + r); i++) {
						if (Math.max(Math.abs(i - cx), Math.abs(j - cy), Math.abs(k - cz)) !== r) {
							continue;
						}
						for (const p of buckets[(k * g + j) * g + i]) {
							const d = ((xs[p] - x) / sx) ** 2 + ((ys[p] - y) / sy) ** 2 + ((zs[p] - z) / sz) ** 2;
							if (d < bestD) {
								bestD = d;
								best = p;
							}
						}
					}
				}
			}
			// One more ring after the first hit catches a nearer sample just across a bucket edge.
			if (best >= 0 && foundAt < 0) {
				foundAt = r;
			}
			if (foundAt >= 0 && r >= foundAt + 1) {
				break;
			}
		}
		return best >= 0 ? vs[best] : Number.NaN;
	};
}
