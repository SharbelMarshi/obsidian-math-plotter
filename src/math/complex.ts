/* ── Complex arithmetic ──────────────────────────────────────────────────────
   Small, allocation-light complex number helpers used by the expression
   compiler's complex mode (domain colouring, complex-valued curves).
   ───────────────────────────────────────────────────────────────────────── */

export interface Complex {
	re: number;
	im: number;
}

export function cx(re: number, im = 0): Complex {
	return { re, im };
}

export const C_NAN: Complex = { re: Number.NaN, im: Number.NaN };
export const C_I: Complex = { re: 0, im: 1 };

export function cAdd(a: Complex, b: Complex): Complex {
	return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
	return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
	return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

export function cDiv(a: Complex, b: Complex): Complex {
	const d = b.re * b.re + b.im * b.im;
	if (d === 0) {
		return C_NAN;
	}
	return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
}

export function cNeg(a: Complex): Complex {
	return { re: -a.re, im: -a.im };
}

export function cAbs(a: Complex): number {
	return Math.hypot(a.re, a.im);
}

export function cArg(a: Complex): number {
	return Math.atan2(a.im, a.re);
}

export function cConj(a: Complex): Complex {
	return { re: a.re, im: -a.im };
}

export function cExp(a: Complex): Complex {
	const m = Math.exp(a.re);
	return { re: m * Math.cos(a.im), im: m * Math.sin(a.im) };
}

export function cLog(a: Complex): Complex {
	return { re: Math.log(cAbs(a)), im: cArg(a) };
}

export function cSqrt(a: Complex): Complex {
	if (a.im === 0) {
		return a.re >= 0 ? { re: Math.sqrt(a.re), im: 0 } : { re: 0, im: Math.sqrt(-a.re) };
	}
	const r = cAbs(a);
	const re = Math.sqrt((r + a.re) / 2);
	const im = Math.sign(a.im) * Math.sqrt((r - a.re) / 2);
	return { re, im };
}

export function cPow(a: Complex, b: Complex): Complex {
	// Exact-ish integer powers keep results like (1+i)^2 = 2i clean.
	if (b.im === 0 && Number.isInteger(b.re) && Math.abs(b.re) <= 64) {
		let n = Math.abs(b.re);
		let result: Complex = { re: 1, im: 0 };
		let base = a;
		while (n > 0) {
			if (n & 1) {
				result = cMul(result, base);
			}
			base = cMul(base, base);
			n >>= 1;
		}
		return b.re < 0 ? cDiv({ re: 1, im: 0 }, result) : result;
	}
	if (a.re === 0 && a.im === 0) {
		return b.re > 0 ? { re: 0, im: 0 } : C_NAN;
	}
	if (a.im === 0 && a.re > 0 && b.im === 0) {
		return { re: Math.pow(a.re, b.re), im: 0 };
	}
	return cExp(cMul(b, cLog(a)));
}

export function cSin(a: Complex): Complex {
	return { re: Math.sin(a.re) * Math.cosh(a.im), im: Math.cos(a.re) * Math.sinh(a.im) };
}

export function cCos(a: Complex): Complex {
	return { re: Math.cos(a.re) * Math.cosh(a.im), im: -Math.sin(a.re) * Math.sinh(a.im) };
}

export function cTan(a: Complex): Complex {
	return cDiv(cSin(a), cCos(a));
}

export function cSinh(a: Complex): Complex {
	return { re: Math.sinh(a.re) * Math.cos(a.im), im: Math.cosh(a.re) * Math.sin(a.im) };
}

export function cCosh(a: Complex): Complex {
	return { re: Math.cosh(a.re) * Math.cos(a.im), im: Math.sinh(a.re) * Math.sin(a.im) };
}

export function cTanh(a: Complex): Complex {
	return cDiv(cSinh(a), cCosh(a));
}

const ONE: Complex = { re: 1, im: 0 };

/** asin(z) = -i·log(iz + √(1 − z²)) */
export function cAsin(a: Complex): Complex {
	const iz = cMul(C_I, a);
	const root = cSqrt(cSub(ONE, cMul(a, a)));
	return cMul({ re: 0, im: -1 }, cLog(cAdd(iz, root)));
}

export function cAcos(a: Complex): Complex {
	return cSub({ re: Math.PI / 2, im: 0 }, cAsin(a));
}

/** atan(z) = (i/2)·(log(1 − iz) − log(1 + iz)) */
export function cAtan(a: Complex): Complex {
	const iz = cMul(C_I, a);
	return cMul({ re: 0, im: 0.5 }, cSub(cLog(cSub(ONE, iz)), cLog(cAdd(ONE, iz))));
}

export function cAsinh(a: Complex): Complex {
	return cLog(cAdd(a, cSqrt(cAdd(cMul(a, a), ONE))));
}

export function cAcosh(a: Complex): Complex {
	return cLog(cAdd(a, cMul(cSqrt(cAdd(a, ONE)), cSqrt(cSub(a, ONE)))));
}

export function cAtanh(a: Complex): Complex {
	return cMul({ re: 0.5, im: 0 }, cSub(cLog(cAdd(ONE, a)), cLog(cSub(ONE, a))));
}

export function isFiniteComplex(a: Complex): boolean {
	return Number.isFinite(a.re) && Number.isFinite(a.im);
}

/* ── Real special functions shared by both evaluation modes ────────────── */

const LANCZOS = [
	0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
	-176.61502916214059, 12.507343278686905, -0.13857109526572012,
	9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Γ(x) for real x (Lanczos approximation, reflection for x < 0.5). */
export function gammaReal(x: number): number {
	if (!Number.isFinite(x)) {
		return x === Infinity ? Infinity : Number.NaN;
	}
	if (Number.isInteger(x) && x <= 0) {
		return Number.NaN;
	}
	if (x < 0.5) {
		return Math.PI / (Math.sin(Math.PI * x) * gammaReal(1 - x));
	}
	if (Number.isInteger(x) && x <= 171) {
		let product = 1;
		for (let i = 2; i < x; i++) {
			product *= i;
		}
		return product;
	}
	const z = x - 1;
	let sum = LANCZOS[0];
	const g = 7;
	for (let i = 1; i < g + 2; i++) {
		sum += LANCZOS[i] / (z + i);
	}
	const t = z + g + 0.5;
	return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * sum;
}
