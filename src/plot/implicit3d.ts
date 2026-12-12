/* ── Implicit 3D surfaces ────────────────────────────────────────────────────
   F(x, y, z) = 0 (spheres, x³ + y³ + z³ = 1, tori …) is polygonised with
   marching tetrahedra: each grid cube is split into six tetrahedra sharing
   its main diagonal, and every tetrahedron the surface passes through yields
   a triangle or a quad. No lookup tables, no ambiguous cases.
   ───────────────────────────────────────────────────────────────────────── */

import type { Vec3 } from './projection';

export type Fn3 = (x: number, y: number, z: number) => number;

/** Cube corner offsets (i, j, k). */
const CORNERS: Array<[number, number, number]> = [
	[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
	[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];

/** Six tetrahedra around the 0–6 diagonal. */
const TETS: Array<[number, number, number, number]> = [
	[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6],
];

export interface Box3 {
	x: [number, number];
	y: [number, number];
	z: [number, number];
}

/**
 * Polygonise F = 0 inside the box on an n³ grid. Returns world-space faces
 * (3 or 4 vertices each).
 */
export function polygonizeImplicit(F: Fn3, box: Box3, n: number): Vec3[][] {
	const N = n + 1;
	const xs = Array.from({ length: N }, (_, i) => box.x[0] + ((box.x[1] - box.x[0]) * i) / n);
	const ys = Array.from({ length: N }, (_, j) => box.y[0] + ((box.y[1] - box.y[0]) * j) / n);
	const zs = Array.from({ length: N }, (_, k) => box.z[0] + ((box.z[1] - box.z[0]) * k) / n);
	const values = new Float64Array(N * N * N);
	const at = (i: number, j: number, k: number) => (k * N + j) * N + i;
	for (let k = 0; k < N; k++) {
		for (let j = 0; j < N; j++) {
			for (let i = 0; i < N; i++) {
				values[at(i, j, k)] = F(xs[i], ys[j], zs[k]);
			}
		}
	}

	const faces: Vec3[][] = [];
	const pos: Vec3[] = new Array(8);
	const val: number[] = new Array(8);
	const edge = (a: number, b: number): Vec3 => {
		const va = val[a];
		const vb = val[b];
		const t = va === vb ? 0.5 : va / (va - vb);
		const pa = pos[a];
		const pb = pos[b];
		return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
	};

	for (let k = 0; k < n; k++) {
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				let neg = 0;
				let finite = true;
				for (let c = 0; c < 8; c++) {
					const [di, dj, dk] = CORNERS[c];
					const v = values[at(i + di, j + dj, k + dk)];
					if (!Number.isFinite(v)) {
						finite = false;
						break;
					}
					val[c] = v;
					pos[c] = [xs[i + di], ys[j + dj], zs[k + dk]];
					if (v < 0) {
						neg++;
					}
				}
				if (!finite || neg === 0 || neg === 8) {
					continue;
				}
				for (const tet of TETS) {
					const inside = tet.filter(c => val[c] < 0);
					const outside = tet.filter(c => val[c] >= 0);
					if (inside.length === 0 || outside.length === 0) {
						continue;
					}
					if (inside.length === 1 || outside.length === 1) {
						const [lone, others] = inside.length === 1 ? [inside[0], outside] : [outside[0], inside];
						faces.push(others.map(o => edge(lone, o)));
					} else {
						const [a, b] = inside;
						const [c, d] = outside;
						faces.push([edge(a, c), edge(a, d), edge(b, d), edge(b, c)]);
					}
				}
			}
		}
	}
	return faces;
}

/**
 * Choose a box for an implicit surface: probe [-5, 5]³ for sign changes. A
 * bounded surface (sphere, ellipsoid) gets a padded equal-sided box around
 * it; an unbounded one (planes, cubic surfaces) gets the standard [-2, 2]³.
 */
export function fitImplicitBox(F: Fn3): Box3 {
	const D = 5;
	const n = 24;
	const coord = (i: number) => -D + (2 * D * i) / n;
	const N = n + 1;
	const values = new Float64Array(N * N * N);
	const at = (i: number, j: number, k: number) => (k * N + j) * N + i;
	for (let k = 0; k < N; k++) {
		for (let j = 0; j < N; j++) {
			for (let i = 0; i < N; i++) {
				values[at(i, j, k)] = F(coord(i), coord(j), coord(k));
			}
		}
	}
	const lo: Vec3 = [Infinity, Infinity, Infinity];
	const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
	let found = false;
	const mark = (i: number, j: number, k: number) => {
		const p: Vec3 = [coord(i), coord(j), coord(k)];
		for (let a = 0; a < 3; a++) {
			lo[a] = Math.min(lo[a], p[a]);
			hi[a] = Math.max(hi[a], p[a]);
		}
		found = true;
	};
	for (let k = 0; k < N; k++) {
		for (let j = 0; j < N; j++) {
			for (let i = 0; i < N; i++) {
				const v = values[at(i, j, k)];
				if (!Number.isFinite(v)) {
					continue;
				}
				const neighbours: Array<[number, number, number]> = [[i + 1, j, k], [i, j + 1, k], [i, j, k + 1]];
				for (const [a, b, c] of neighbours) {
					if (a >= N || b >= N || c >= N) {
						continue;
					}
					const w = values[at(a, b, c)];
					if (Number.isFinite(w) && (v < 0) !== (w < 0)) {
						mark(i, j, k);
						mark(a, b, c);
					}
				}
			}
		}
	}
	const standard: Box3 = { x: [-2, 2], y: [-2, 2], z: [-2, 2] };
	if (!found) {
		return standard;
	}
	const step = (2 * D) / n;
	const unbounded = [0, 1, 2].some(a => lo[a] <= -D + step || hi[a] >= D - step);
	if (unbounded) {
		return standard;
	}
	const half = Math.max(...[0, 1, 2].map(a => (hi[a] - lo[a]) / 2)) * 1.12 + step * 0.5;
	const centre = [0, 1, 2].map(a => (lo[a] + hi[a]) / 2);
	const range = (a: number): [number, number] => [centre[a] - half, centre[a] + half];
	return { x: range(0), y: range(1), z: range(2) };
}
