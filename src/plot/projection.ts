/* ── 3D view projection ──────────────────────────────────────────────────────
   Orthographic camera shared by the renderer and the pointer interactions.
   Stored angles follow pgfplots' view={azimuth}{elevation}: the default 45/28
   shows x running to the lower right and y to the upper right — a proper
   right-handed system (the old projection was mirrored).
   ───────────────────────────────────────────────────────────────────────── */

export type Vec3 = [number, number, number];

export interface ViewAngles {
	azimuth: number;
	elevation: number;
}

export interface ViewBasis {
	right: Vec3;
	up: Vec3;
	/** Unit vector from the scene towards the camera. */
	toward: Vec3;
}

export function viewBasis(view: ViewAngles): ViewBasis {
	const az = ((view.azimuth - 90) * Math.PI) / 180;
	const el = (view.elevation * Math.PI) / 180;
	const ca = Math.cos(az);
	const sa = Math.sin(az);
	const ce = Math.cos(el);
	const se = Math.sin(el);
	return {
		right: [-sa, ca, 0],
		up: [-se * ca, -se * sa, ce],
		toward: [ce * ca, ce * sa, se],
	};
}

export function dot(a: Vec3, b: Vec3): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Screen placement of the normalised box: centre and pixels per unit. */
export interface ScreenFit {
	cx: number;
	cy: number;
	scale: number;
}

/** Normalised scene point → screen (y down) plus depth (larger = nearer). */
export function projectNormalized(p: Vec3, basis: ViewBasis, fit: ScreenFit): { x: number; y: number; depth: number } {
	return {
		x: fit.cx + dot(p, basis.right) * fit.scale,
		y: fit.cy - dot(p, basis.up) * fit.scale,
		depth: dot(p, basis.toward),
	};
}

/**
 * Invert the projection on the plane z = nz (normalised): find (nx, ny) that
 * lands on screen point (sx, sy). Returns null when the plane is edge-on.
 */
export function unprojectOnZPlane(sx: number, sy: number, nz: number, basis: ViewBasis, fit: ScreenFit): [number, number] | null {
	const u = (sx - fit.cx) / fit.scale;
	const v = (fit.cy - sy) / fit.scale - nz * basis.up[2];
	const [r0, r1] = basis.right;
	const [u0, u1] = basis.up;
	const det = r0 * u1 - r1 * u0;
	if (Math.abs(det) < 0.12) {
		return null;
	}
	return [(u * u1 - v * r1) / det, (r0 * v - u0 * u) / det];
}
