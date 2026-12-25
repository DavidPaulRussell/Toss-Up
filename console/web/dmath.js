// TOSS UP deterministic math (netplay only). ECMAScript fixes +, -, *, /, Math.sqrt, floor/round/abs/min/max to exact IEEE-754
// double results, but leaves sin/cos/tan/atan/atan2/acos/asin/exp/log/pow/hypot "implementation-approximated": different
// browsers (and engine versions) may differ in the last bit, which is enough to desync a rollback simulation.
// These replacements use ONLY the exactly-specified operations, so every engine computes identical bits. Accuracy ~1e-15 relative.
// dmath-boot.js installs them over Math before any game code runs, only when the page is a netplay match (?net=...) and ndm != 0.
(function (G) {
  "use strict";
  const PIO2_1 = 1.5707963267341256, PIO2_2 = 6.077100506506192e-11, PIO2_3 = 2.0222662487959506e-21; // pi/2 in 3 parts (fdlibm)
  const INV_PIO2 = 0.6366197723675814, PI = 3.141592653589793, PIO2 = 1.5707963267948966, PIO4 = 0.7853981633974483;
  const LN2_HI = 0.6931471803691238, LN2_LO = 1.9082149292705877e-10, INV_LN2 = 1.4426950408889634;
  const F = new Float64Array(1), U = new Uint32Array(F.buffer); // little-endian word order (all supported platforms)
  const isNaN_ = (x) => x !== x;
  function ksin(x) { const z = x * x; return x + x * z * (-1.66666666666666324348e-01 + z * (8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10))))); }
  function kcos(x) { const z = x * x; return 1 - 0.5 * z + z * z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05 + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11))))); }
  function reduce(x) { const n = Math.round(x * INV_PIO2); const r = ((x - n * PIO2_1) - n * PIO2_2) - n * PIO2_3; return [n, r]; } // deterministic; accurate for |x| < ~1e9
  function sin(x) { x = +x; if (isNaN_(x) || x === Infinity || x === -Infinity) return NaN; if (x === 0) return x; if (x > -PIO4 && x < PIO4) return ksin(x);
    const [n, r] = reduce(x), q = ((n % 4) + 4) % 4; return q === 0 ? ksin(r) : q === 1 ? kcos(r) : q === 2 ? -ksin(r) : -kcos(r); }
  function cos(x) { x = +x; if (isNaN_(x) || x === Infinity || x === -Infinity) return NaN; if (x > -PIO4 && x < PIO4) return kcos(x);
    const [n, r] = reduce(x), q = ((n % 4) + 4) % 4; return q === 0 ? kcos(r) : q === 1 ? -ksin(r) : q === 2 ? -kcos(r) : ksin(r); }
  function tan(x) { const c = cos(x); return sin(x) / c; }
  const ATAN_HALF = 0.4636476090008061;
  function atanSeries(u) { const z = u * u; let s = 0; for (let k = 39; k >= 1; k -= 2) s = 1 / k - z * s; return u * s; } // |u| <= 0.27 -> terms < 1e-22
  function atan(x) { x = +x; if (isNaN_(x)) return NaN; if (x === 0) return x; const neg = x < 0; let t = neg ? -x : x, r;
    if (t === Infinity) r = PIO2; else { const inv = t > 1; if (inv) t = 1 / t;
      if (t <= 0.25) r = atanSeries(t); else if (t <= 0.75) r = ATAN_HALF + atanSeries((t - 0.5) / (1 + 0.5 * t)); else r = PIO4 + atanSeries((t - 1) / (1 + t));
      if (inv) r = PIO2 - r; }
    return neg ? -r : r; }
  function atan2(y, x) { y = +y; x = +x; if (isNaN_(x) || isNaN_(y)) return NaN;
    const sy = y < 0 || (y === 0 && 1 / y < 0), sx = x < 0 || (x === 0 && 1 / x < 0);
    if (y === 0) return sx ? (sy ? -PI : PI) : (sy ? -0 : 0);
    if (x === 0) return sy ? -PIO2 : PIO2;
    if (x === Infinity || x === -Infinity) { if (y === Infinity || y === -Infinity) { const a = sx ? 3 * PIO4 : PIO4; return sy ? -a : a; } return sx ? (sy ? -PI : PI) : (sy ? -0 : 0); }
    if (y === Infinity || y === -Infinity) return sy ? -PIO2 : PIO2;
    let r = atan((sy ? -y : y) / (sx ? -x : x)); if (sx) r = PI - r; return sy ? -r : r; }
  function asin(x) { x = +x; if (isNaN_(x) || x > 1 || x < -1) return NaN; if (x === 0) return x; return atan2(x, Math.sqrt((1 - x) * (1 + x))); }
  function acos(x) { x = +x; if (isNaN_(x) || x > 1 || x < -1) return NaN; return atan2(Math.sqrt((1 - x) * (1 + x)), x); }
  function pow2i(k) { let r = 1; if (k > 0) { while (k > 0) { r *= 2; k--; } } else while (k < 0) { r *= 0.5; k++; } return r; } // exact (|k| <= ~1100)
  function exp(x) { x = +x; if (isNaN_(x)) return NaN; if (x === Infinity) return Infinity; if (x === -Infinity) return 0; if (x > 709.782712893384) return Infinity; if (x < -745.1332191019412) return 0;
    const k = Math.round(x * INV_LN2), r = (x - k * LN2_HI) - k * LN2_LO; // |r| <= 0.347
    let s = 1, t = 1; for (let i = 1; i <= 18; i++) { t = t * r / i; s += t; } // Taylor, terms < 1e-19 by i=18
    if (k > 1000) return s * pow2i(k - 1000) * pow2i(1000); if (k < -1000) return s * pow2i(k + 1000) * pow2i(-1000); return s * pow2i(k); }
  function log(x) { x = +x; if (isNaN_(x) || x < 0) return NaN; if (x === 0) return -Infinity; if (x === Infinity) return Infinity;
    let e = 0; if (x < 2.2250738585072014e-308) { x *= 18014398509481984; e = -54; } // subnormal: scale by 2^54 exactly
    F[0] = x; e += ((U[1] >>> 20) & 0x7ff) - 1023; U[1] = (U[1] & 0x800fffff) | 0x3ff00000; let m = F[0]; // m in [1,2) exactly
    if (m > 1.4142135623730951) { m *= 0.5; e += 1; }
    const f = (m - 1) / (m + 1), z = f * f; let s = 0; for (let k = 41; k >= 3; k -= 2) s = 1 / k + z * s; // log m = 2(f + f^3/3 + ...)
    const lm = 2 * f + 2 * f * z * s; return (e * LN2_HI + (e * LN2_LO + lm)); }
  function pow(x, y) { x = +x; y = +y; if (y === 0) return 1; if (isNaN_(x) || isNaN_(y)) return NaN;
    if (y === 1) return x; if (y === 2) return x * x; if (y === 0.5 && x >= 0 && x !== Infinity) return Math.sqrt(x);
    const yi = Math.floor(y) === y; if (yi && Math.abs(y) <= 64) { let n = Math.abs(y), b = x, r = 1; while (n > 0) { if (n % 2 === 1) r *= b; b *= b; n = Math.floor(n / 2); } return y < 0 ? 1 / r : r; }
    if (x === 0) { const odd = yi && Math.abs(y) % 2 === 1; if (y > 0) return odd ? x : 0; return odd && 1 / x < 0 ? -Infinity : Infinity; }
    if (x === 1 || x === -1 && (y === Infinity || y === -Infinity)) return x === 1 ? 1 : NaN;
    if (y === Infinity) return Math.abs(x) > 1 ? Infinity : 0; if (y === -Infinity) return Math.abs(x) > 1 ? 0 : Infinity;
    if (x === Infinity) return y > 0 ? Infinity : 0; if (x === -Infinity) { const odd = yi && Math.abs(y) % 2 === 1; return y > 0 ? (odd ? -Infinity : Infinity) : (odd ? -0 : 0); }
    if (x < 0) { if (!yi) return NaN; const r = exp(y * log(-x)); return Math.abs(y) % 2 === 1 ? -r : r; }
    return exp(y * log(x)); }
  function hypot(...a) { let m = 0, nan = false; for (let i = 0; i < a.length; i++) { const v = Math.abs(+a[i]); if (v === Infinity) return Infinity; if (v !== v) nan = true; else if (v > m) m = v; }
    if (nan) return NaN; if (m === 0) return 0; let s = 0; for (let i = 0; i < a.length; i++) { const q = +a[i] / m; s += q * q; } return m * Math.sqrt(s); }
  const D = { sin, cos, tan, atan, atan2, asin, acos, exp, log, pow, hypot };
  const NATIVE = {}; for (const k of Object.keys(D)) NATIVE[k] = Math[k];
  G.TU_DMATH = { fns: D, native: NATIVE, installed: false, version: "tu-dmath/1",
    install() { for (const k of Object.keys(D)) Math[k] = D[k]; this.installed = true; }, uninstall() { for (const k of Object.keys(D)) Math[k] = NATIVE[k]; this.installed = false; } };
})(typeof globalThis !== "undefined" ? globalThis : this);
