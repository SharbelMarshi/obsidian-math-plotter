/* Demo 3D data for colour cubes: used by the UI preview's mock vault and to
   generate samples/turbulence.csv. Kept free of imports so it runs anywhere. */

/** Path of the generated demo data used by the preview's mock vault. */
export const DEMO_FIELD_PATH = 'data/turbulence.csv';

/** Files in the preview's mock vault, with the seed that generates each. */
export const DEMO_FIELD_FILES: Record<string, number> = {
	[DEMO_FIELD_PATH]: 7,
	'data/turbulence-run2.csv': 11,
	'data/turbulence-run3.csv': 23,
};

/**
 * Turbulence-like demo data on a 26 × 26 × 22 grid (x, y ∈ [−10, 10] cm, z ∈ [25, 50] cm):
 * a sum of random Fourier modes, squared into a positive "energy", with vertical streaks.
 */
export function demoFieldCsv(seedValue = 7): string {
	let seed = seedValue;
	const rand = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	const modes = Array.from({ length: 22 }, () => ({
		kx: (rand() - 0.5) * 1.6,
		ky: (rand() - 0.5) * 1.6,
		kz: (rand() - 0.5) * 0.35,
		phase: rand() * Math.PI * 2,
		amp: 0.4 + rand(),
	}));
	const rows = ['x (cm), y (cm), z (cm), E'];
	for (let k = 0; k < 22; k++) {
		const z = 25 + (25 * k) / 21;
		for (let j = 0; j < 26; j++) {
			const y = -10 + (20 * j) / 25;
			for (let i = 0; i < 26; i++) {
				const x = -10 + (20 * i) / 25;
				let s = 0;
				for (const m of modes) {
					s += m.amp * Math.sin(m.kx * x + m.ky * y + m.kz * z + m.phase);
				}
				rows.push(`${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}, ${(0.06 * s * s).toFixed(4)}`);
			}
		}
	}
	return rows.join('\n');
}
