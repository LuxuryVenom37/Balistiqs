/* Balistiqs – balistický výpočtový modul
   Čistý ES6 modul bez prístupu k DOM. Deterministická simulácia vonkajšej balistiky
   hmotného bodu (3 stupne voľnosti) integrovaná metódou Runge-Kutta 4. rádu.

   Súradnicová sústava integrácie (sústava zámernej priamky, LOS):
     x … pozdĺž zámernej priamky k cieľu (šikmá vzdialenosť) [m]
     y … kolmo na zámernú priamku, nahor                      [m]
     z … vpravo                                                [m]
   Pri sklone θ sa do tejto sústavy otáča vektor gravitácie, vetra aj rotácie Zeme.

   Konvencie výstupu:
     dropM / windageM   … poloha zásahu voči zámernej priamke (+ nad / + vpravo)
     elevation / windage … KOREKCIA na nastavenie (+ = hore / + = vpravo)
   Vstupné BC je v lb/in² (štandardné G1/G7 BC). */

// ---------------------------------------------------------------------------
// Konštanty
// ---------------------------------------------------------------------------
export const G0 = 9.80665;                       // štandardné tiažové zrýchlenie [m/s²]
const RD = 287.058;                              // plynová konštanta suchého vzduchu [J/(kg·K)]
const RV = 461.495;                              // plynová konštanta vodnej pary [J/(kg·K)]
const GAMMA = 1.4;                               // adiabatický exponent vzduchu
const KELVIN = 273.15;
const OMEGA_EARTH = 7.2921159e-5;                // uhlová rýchlosť Zeme [rad/s]
const BC_TO_SI = 0.45359237 / (0.0254 * 0.0254); // lb/in² → kg/m² (≈ 703.0696)
const GRAIN_PER_GRAM = 15.4323584;
const HPA_TO_INHG = 0.0295299830714;
const DEG = Math.PI / 180;
const PI_8 = Math.PI / 8;
const MAX_TIME_S = 60;
const MIN_SPEED_MS = 1;

export const DEFAULT_DT_S = 0.001;
export const DEFAULT_MAX_STEP_M = 0.75; // pri v > 750 m/s sa krok skráti pod 1 ms

// ---------------------------------------------------------------------------
// Chyby a validácia (žiadne NaN / Infinity na výstupe)
// ---------------------------------------------------------------------------
export class BallisticsError extends Error {
  constructor(message, code = 'INVALID_INPUT') {
    super(message);
    this.name = 'BallisticsError';
    this.code = code;
  }
}

function toNumber(v) {
  if (typeof v === 'string') return Number(v.trim().replace(',', '.'));
  return typeof v === 'number' ? v : NaN;
}

function isMissing(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Načíta a overí číslo; pri chýbajúcej hodnote vráti `def` (ak je zadaný). */
function num(v, name, { min = -Infinity, max = Infinity, def } = {}) {
  if (isMissing(v)) {
    if (def !== undefined) return def;
    throw new BallisticsError(`Chýba hodnota: ${name}.`);
  }
  const n = toNumber(v);
  if (!Number.isFinite(n)) throw new BallisticsError(`Neplatné číslo: ${name}.`);
  if (n < min || n > max) {
    throw new BallisticsError(`${name}: hodnota ${n} je mimo rozsahu ${min} až ${max}.`, 'OUT_OF_RANGE');
  }
  return n;
}

/** Ako num(), ale chýbajúca hodnota vráti null. */
function optNum(v, name, limits) {
  return isMissing(v) ? null : num(v, name, limits);
}

/** Zaručí konečné číslo bez −0. */
function clean(x) {
  if (!Number.isFinite(x)) throw new BallisticsError('Interná numerická chyba (nekonečná hodnota).', 'NUMERIC');
  return x === 0 ? 0 : x;
}

// ---------------------------------------------------------------------------
// Odporové krivky G1 a G7: Cd(Mach)
// Štandardné tabuľky BRL / JBM (rovnaké body používa napr. py-ballisticcalc).
// ---------------------------------------------------------------------------
const G1_TABLE = [
  [0.00, 0.2629], [0.05, 0.2558], [0.10, 0.2487], [0.15, 0.2413], [0.20, 0.2344],
  [0.25, 0.2278], [0.30, 0.2214], [0.35, 0.2155], [0.40, 0.2104], [0.45, 0.2061],
  [0.50, 0.2032], [0.55, 0.2020], [0.60, 0.2034], [0.70, 0.2165], [0.725, 0.2230],
  [0.75, 0.2313], [0.775, 0.2417], [0.80, 0.2546], [0.825, 0.2706], [0.85, 0.2901],
  [0.875, 0.3136], [0.90, 0.3415], [0.925, 0.3734], [0.95, 0.4084], [0.975, 0.4448],
  [1.00, 0.4805], [1.025, 0.5136], [1.05, 0.5427], [1.075, 0.5677], [1.10, 0.5883],
  [1.125, 0.6053], [1.15, 0.6191], [1.20, 0.6393], [1.25, 0.6518], [1.30, 0.6589],
  [1.35, 0.6621], [1.40, 0.6625], [1.45, 0.6607], [1.50, 0.6573], [1.55, 0.6528],
  [1.60, 0.6474], [1.65, 0.6413], [1.70, 0.6347], [1.75, 0.6280], [1.80, 0.6210],
  [1.85, 0.6141], [1.90, 0.6072], [1.95, 0.6003], [2.00, 0.5934], [2.05, 0.5867],
  [2.10, 0.5804], [2.15, 0.5743], [2.20, 0.5685], [2.25, 0.5630], [2.30, 0.5577],
  [2.35, 0.5527], [2.40, 0.5481], [2.45, 0.5438], [2.50, 0.5397], [2.60, 0.5325],
  [2.70, 0.5264], [2.80, 0.5211], [2.90, 0.5168], [3.00, 0.5133], [3.10, 0.5105],
  [3.20, 0.5084], [3.30, 0.5067], [3.40, 0.5054], [3.50, 0.5040], [3.60, 0.5030],
  [3.70, 0.5022], [3.80, 0.5016], [3.90, 0.5010], [4.00, 0.5006], [4.20, 0.4998],
  [4.40, 0.4995], [4.60, 0.4992], [4.80, 0.4990], [5.00, 0.4988]
];

const G7_TABLE = [
  [0.00, 0.1198], [0.05, 0.1197], [0.10, 0.1196], [0.15, 0.1194], [0.20, 0.1193],
  [0.25, 0.1194], [0.30, 0.1194], [0.35, 0.1194], [0.40, 0.1193], [0.45, 0.1193],
  [0.50, 0.1194], [0.55, 0.1193], [0.60, 0.1194], [0.65, 0.1197], [0.70, 0.1202],
  [0.725, 0.1207], [0.75, 0.1215], [0.775, 0.1226], [0.80, 0.1242], [0.825, 0.1266],
  [0.85, 0.1306], [0.875, 0.1368], [0.90, 0.1464], [0.925, 0.1660], [0.95, 0.2054],
  [0.975, 0.2993], [1.00, 0.3803], [1.025, 0.4015], [1.05, 0.4043], [1.075, 0.4034],
  [1.10, 0.4014], [1.125, 0.3987], [1.15, 0.3955], [1.20, 0.3884], [1.25, 0.3810],
  [1.30, 0.3732], [1.35, 0.3657], [1.40, 0.3580], [1.50, 0.3440], [1.55, 0.3376],
  [1.60, 0.3315], [1.65, 0.3260], [1.70, 0.3209], [1.75, 0.3160], [1.80, 0.3117],
  [1.85, 0.3078], [1.90, 0.3042], [1.95, 0.3010], [2.00, 0.2980], [2.05, 0.2951],
  [2.10, 0.2922], [2.15, 0.2892], [2.20, 0.2864], [2.25, 0.2835], [2.30, 0.2807],
  [2.35, 0.2779], [2.40, 0.2752], [2.45, 0.2725], [2.50, 0.2697], [2.55, 0.2670],
  [2.60, 0.2643], [2.65, 0.2615], [2.70, 0.2588], [2.75, 0.2561], [2.80, 0.2533],
  [2.85, 0.2506], [2.90, 0.2479], [2.95, 0.2451], [3.00, 0.2424], [3.10, 0.2368],
  [3.20, 0.2313], [3.30, 0.2258], [3.40, 0.2205], [3.50, 0.2154], [3.60, 0.2106],
  [3.70, 0.2060], [3.80, 0.2017], [3.90, 0.1975], [4.00, 0.1935], [4.20, 0.1861],
  [4.40, 0.1793], [4.60, 0.1730], [4.80, 0.1672], [5.00, 0.1618]
];

function freezeTable(t) {
  return Object.freeze(t.map((p) => Object.freeze(p.slice())));
}

export const DRAG_TABLES = Object.freeze({ G1: freezeTable(G1_TABLE), G7: freezeTable(G7_TABLE) });

/**
 * Monotónna kubická Hermitova interpolácia (PCHIP, Fritsch–Carlson): spojitá 1. derivácia,
 * bez prekmitov medzi bodmi. Mimo rozsahu tabuľky sa hodnota drží na krajnom bode.
 */
function makeCurve(points, name) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new BallisticsError(`Odporová tabuľka ${name} musí mať aspoň 2 body.`);
  }
  const n = points.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = points[i];
    xs[i] = num(p && p[0], `${name}: Mach[${i}]`, { min: 0, max: 20 });
    ys[i] = num(p && p[1], `${name}: Cd[${i}]`, { min: 1e-4, max: 5 });
    if (i > 0 && xs[i] <= xs[i - 1]) {
      throw new BallisticsError(`${name}: Machove čísla musia rásť (bod ${i}).`);
    }
  }
  const h = new Float64Array(n - 1);
  const d = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = xs[i + 1] - xs[i];
    d[i] = (ys[i + 1] - ys[i]) / h[i];
  }
  const m = new Float64Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  const xMin = xs[0];
  const xMax = xs[n - 1];
  return function cd(x) {
    if (!(x > xMin)) return ys[0];
    if (x >= xMax) return ys[n - 1];
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    const hh = h[lo];
    const t = (x - xs[lo]) / hh;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * hh * m[lo]
      + (-2 * t3 + 3 * t2) * ys[lo + 1] + (t3 - t2) * hh * m[lo + 1];
  };
}

const CURVES = { G1: makeCurve(G1_TABLE, 'G1'), G7: makeCurve(G7_TABLE, 'G7') };

/** Koeficient odporu štandardnej strely pre daný model a Machovo číslo. */
export function dragCoefficient(model, mach) {
  const curve = CURVES[String(model).toUpperCase()];
  if (!curve) throw new BallisticsError(`Neznámy odporový model: ${model}.`);
  return curve(num(mach, 'Machovo číslo', { min: 0, max: 100 }));
}

function resolveDrag(bullet) {
  if (Array.isArray(bullet.dragTable)) {
    return { model: 'CUSTOM', cd: makeCurve(bullet.dragTable, 'vlastná tabuľka') };
  }
  const model = String(bullet.dragModel ?? 'G1').toUpperCase();
  if (!CURVES[model]) throw new BallisticsError(`Neznámy odporový model: ${bullet.dragModel}.`);
  return { model, cd: CURVES[model] };
}

// ---------------------------------------------------------------------------
// Atmosféra
// ---------------------------------------------------------------------------

/** Tlak nasýtených pár nad vodou – Tetensov (Magnusov) vzorec [hPa]. */
export function saturationVaporPressure(temperatureC) {
  const t = num(temperatureC, 'teplota [°C]', { min: -100, max: 100 });
  return 6.1078 * Math.pow(10, (7.5 * t) / (t + 237.3));
}

/** Prepočet QNH (tlak redukovaný na hladinu mora podľa ISA) na tlak stanice [hPa]. */
export function qnhToStationPressure(qnhHpa, altitudeM) {
  const p = num(qnhHpa, 'QNH [hPa]', { min: 300, max: 1200 });
  const h = num(altitudeM, 'nadmorská výška [m]', { min: -500, max: 9000 });
  return p * Math.pow(1 - 2.25577e-5 * h, 5.25588);
}

/**
 * Stav atmosféry.
 * @param {object} a
 * @param {number} [a.temperatureC=15]
 * @param {number} [a.pressureHpa=1013.25]
 * @param {'station'|'qnh'} [a.pressureType='station'] – tlak stanice alebo QNH
 * @param {number} [a.altitudeM=0] – nadmorská výška (pri QNH povinná pre správny prepočet)
 * @param {number} [a.humidityPct=0] – relatívna vlhkosť 0–100 %
 * @param {number} [a.powderTemperatureC] – teplota prachu (predvolene = teplota vzduchu)
 */
export function atmosphere(a = {}) {
  if (typeof a !== 'object' || a === null) throw new BallisticsError('Atmosféra musí byť objekt.');
  const temperatureC = num(a.temperatureC, 'teplota vzduchu [°C]', { min: -60, max: 60, def: 15 });
  const pressureType = a.pressureType == null ? 'station' : String(a.pressureType).toLowerCase();
  if (pressureType !== 'station' && pressureType !== 'qnh') {
    throw new BallisticsError('Typ tlaku musí byť „station“ alebo „qnh“.');
  }
  const pressureHpa = num(a.pressureHpa, 'tlak [hPa]', { min: 300, max: 1200, def: 1013.25 });
  const altitudeM = num(a.altitudeM, 'nadmorská výška [m]', { min: -500, max: 9000, def: 0 });
  const humidityPct = num(a.humidityPct, 'relatívna vlhkosť [%]', { min: 0, max: 100, def: 0 });
  const powderTemperatureC = num(a.powderTemperatureC, 'teplota prachu [°C]', { min: -60, max: 80, def: temperatureC });

  const stationPressureHpa = pressureType === 'qnh' ? qnhToStationPressure(pressureHpa, altitudeM) : pressureHpa;
  const saturationHpa = saturationVaporPressure(temperatureC);
  // Parciálny tlak pár nesmie presiahnuť celkový tlak (extrémne kombinácie).
  const vaporPressureHpa = Math.min((humidityPct / 100) * saturationHpa, 0.99 * stationPressureHpa);
  const tK = temperatureC + KELVIN;
  const densityKgM3 = ((stationPressureHpa - vaporPressureHpa) * 100) / (RD * tK) + (vaporPressureHpa * 100) / (RV * tK);
  // Virtuálna teplota → rýchlosť zvuku vo vlhkom vzduchu.
  const virtualTempK = tK / (1 - (vaporPressureHpa / stationPressureHpa) * (1 - RD / RV));
  const speedOfSoundMs = Math.sqrt(GAMMA * RD * virtualTempK);

  return Object.freeze({
    temperatureC: clean(temperatureC),
    powderTemperatureC: clean(powderTemperatureC),
    pressureType,
    pressureHpa: clean(pressureHpa),
    altitudeM: clean(altitudeM),
    humidityPct: clean(humidityPct),
    stationPressureHpa: clean(stationPressureHpa),
    vaporPressureHpa: clean(vaporPressureHpa),
    densityKgM3: clean(densityKgM3),
    speedOfSoundMs: clean(speedOfSoundMs),
    // Výška homogénnej (izotermickej) atmosféry – zmena hustoty pozdĺž dráhy.
    scaleHeightM: clean((RD * virtualTempK) / G0)
  });
}

// ---------------------------------------------------------------------------
// Vietor
// ---------------------------------------------------------------------------

/**
 * Rozklad vetra. Smer udáva, ODKIAĽ vietor fúka: 12 h / 0° = protivietor (od cieľa),
 * 3 h / 90° = sprava, 6 h / 180° = zadný, 9 h / 270° = zľava.
 * @param {{speedMs?: number, clock?: number, angleDeg?: number}} w
 * @returns {{speedMs, directionDeg, crossMs, headMs, vector: {x, z}}}
 *   crossMs > 0 … vietor sprava (unáša doľava); headMs > 0 … protivietor;
 *   vector … rýchlosť vzduchu v horizontálnej rovine (x po strele, z vpravo).
 */
export function windComponents(w = {}) {
  if (typeof w !== 'object' || w === null) throw new BallisticsError('Vietor musí byť objekt.');
  const speedMs = num(w.speedMs, 'rýchlosť vetra [m/s]', { min: 0, max: 100, def: 0 });
  let directionDeg;
  if (!isMissing(w.clock)) {
    const clock = num(w.clock, 'smer vetra [hodiny]', { min: 1, max: 12 });
    directionDeg = (clock % 12) * 30;
  } else {
    directionDeg = num(w.angleDeg, 'smer vetra [°]', { min: 0, max: 360, def: 0 }) % 360;
  }
  const r = directionDeg * DEG;
  const snap = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
  const headMs = snap(speedMs * Math.cos(r));
  const crossMs = snap(speedMs * Math.sin(r));
  return Object.freeze({
    speedMs,
    directionDeg,
    crossMs,
    headMs,
    vector: Object.freeze({ x: clean(-headMs), z: clean(-crossMs) })
  });
}

// ---------------------------------------------------------------------------
// Gyroskopická stabilita a spin drift
// ---------------------------------------------------------------------------

/**
 * Gyroskopická stabilita Sg – Millerov vzorec s korekciou na rýchlosť a atmosféru.
 * @param {{massG, diameterMm, lengthMm, twistMm, velocityMs, temperatureC?, pressureHpa?}} p
 *   twistMm … dĺžka jednej otáčky drážkovania [mm]; pressureHpa … tlak stanice
 */
export function gyroscopicStability(p = {}) {
  const massGr = num(p.massG, 'hmotnosť strely [g]', { min: 0.1, max: 500 }) * GRAIN_PER_GRAM;
  const dIn = num(p.diameterMm, 'priemer strely [mm]', { min: 1, max: 30 }) / 25.4;
  const lIn = num(p.lengthMm, 'dĺžka strely [mm]', { min: 1, max: 150 }) / 25.4;
  const twistIn = num(p.twistMm, 'stúpanie drážkovania [mm]', { min: 50, max: 2000 }) / 25.4;
  const vFps = num(p.velocityMs, 'rýchlosť [m/s]', { min: 10, max: 2000 }) / 0.3048;
  const tF = num(p.temperatureC, 'teplota [°C]', { min: -60, max: 60, def: 15 }) * 1.8 + 32;
  const pInHg = num(p.pressureHpa, 'tlak [hPa]', { min: 300, max: 1200, def: 1013.25 }) * HPA_TO_INHG;

  const t = twistIn / dIn;           // stúpanie v kalibroch
  const l = lIn / dIn;               // dĺžka v kalibroch
  const sgBase = (30 * massGr) / (t * t * dIn * dIn * dIn * l * (1 + l * l));
  const fv = Math.cbrt(vFps / 2800);
  const fa = ((tF + 460) / (59 + 460)) * (29.92 / pInHg);
  return clean(sgBase * fv * fa);
}

/** Klasifikácia stability. */
export function stabilityStatus(sg) {
  if (sg < 1) return 'unstable';
  if (sg < 1.5) return 'marginal';
  return 'stable';
}

/**
 * Spin drift podľa empirickej Litzovej aproximácie: SD[in] = 1,25·(Sg + 1,2)·t^1,83.
 * @returns {number} posun [m], kladný vpravo (RH), záporný vľavo (LH)
 */
export function spinDrift(sg, timeS, direction = 'RH') {
  const s = num(sg, 'Sg', { min: 0, max: 100 });
  const t = num(timeS, 'čas letu [s]', { min: 0, max: 1000 });
  const sign = String(direction).toUpperCase() === 'LH' ? -1 : 1;
  return clean(sign * 1.25 * (s + 1.2) * Math.pow(t, 1.83) * 0.0254);
}

// ---------------------------------------------------------------------------
// Uhlové jednotky a podobnosť trojuholníkov
// ---------------------------------------------------------------------------
const ANGLE_UNITS = Object.freeze({
  rad: 1,
  mrad: 1e-3,
  moa: Math.PI / 10800,     // True MOA: 1/60° → 2,9089 cm / 100 m
  iphy: 0.0254 / 91.44,     // Shooter's MOA (IPHY): 1 in / 100 yd → 2,7778 cm / 100 m
  smoa: 0.0254 / 91.44,
  deg: DEG
});

function unitFactor(unit) {
  const f = ANGLE_UNITS[String(unit).toLowerCase()];
  if (!f) throw new BallisticsError(`Neznáma uhlová jednotka: ${unit}.`);
  return f;
}

/** Prevod uhla medzi jednotkami rad | mrad | moa | iphy (smoa) | deg. */
export function convertAngle(value, from, to) {
  return clean((num(value, 'uhol') * unitFactor(from)) / unitFactor(to));
}

/** Uhol, pod ktorým je posun `offsetM` viditeľný na vzdialenosť `distanceM` (presne cez atan). */
export function offsetToAngle(offsetM, distanceM, unit = 'mrad') {
  const o = num(offsetM, 'posun [m]');
  const d = num(distanceM, 'vzdialenosť [m]', { min: 0 });
  if (d === 0) return 0;
  return clean(Math.atan2(o, d) / unitFactor(unit));
}

/** Lineárny posun na vzdialenosti `distanceM` pre daný uhol [m]. */
export function angleToOffset(angle, distanceM, unit = 'mrad') {
  const a = num(angle, 'uhol') * unitFactor(unit);
  if (Math.abs(a) >= Math.PI / 2) throw new BallisticsError('Uhol musí byť menší ako 90°.', 'OUT_OF_RANGE');
  return clean(num(distanceM, 'vzdialenosť [m]', { min: 0 }) * Math.tan(a));
}

function round2(x) {
  const r = Math.sign(x) * Math.round(Math.abs(x) * 100) / 100;
  return clean(r);
}

/**
 * Podobnosť trojuholníkov: posun mieridla na zámernej dĺžke R pre posun zásahu o `offsetM`
 * na vzdialenosti `distanceM`. shift / R = offset / D. Výsledok v mm zaokrúhlený na 0,01 mm.
 */
export function sightShiftMm(offsetM, distanceM, sightRadiusMm) {
  const R = num(sightRadiusMm, 'zámerná dĺžka [mm]', { min: 1, max: 5000 });
  const d = num(distanceM, 'vzdialenosť [m]', { min: 0 });
  if (d === 0) return 0;
  return round2((R * num(offsetM, 'posun [m]')) / d);
}

/** Posun mieridla na zámernej dĺžke pre zadaný uhol [mm, 0,01 mm]. */
export function angleToSightShiftMm(angle, unit, sightRadiusMm) {
  const R = num(sightRadiusMm, 'zámerná dĺžka [mm]', { min: 1, max: 5000 });
  const a = num(angle, 'uhol') * unitFactor(unit);
  if (Math.abs(a) >= Math.PI / 2) throw new BallisticsError('Uhol musí byť menší ako 90°.', 'OUT_OF_RANGE');
  return round2(R * Math.tan(a));
}

function anglesFromRad(rad) {
  return {
    mrad: clean(rad / ANGLE_UNITS.mrad),
    moa: clean(rad / ANGLE_UNITS.moa),
    iphy: clean(rad / ANGLE_UNITS.iphy)
  };
}

// ---------------------------------------------------------------------------
// Jadro: RK4 integrácia
// ---------------------------------------------------------------------------

/**
 * Simulácia jedného výstrelu v sústave zámernej priamky.
 * @param {object} p – pripravené parametre (pozri buildSimParams)
 * @param {number[]} distances – vzostupné šikmé vzdialenosti, kde sa vzorkuje stav
 * @param {function} [onStep] – (t0, s0, t1, s1) => true pre zastavenie
 */
function simulate(p, distances, onStep) {
  const { cd, bcSI, rho0, invScaleHeight, invC, sinT, cosT, gx, gy, wx, wy, wz, omega } = p;
  const kBase = (PI_8 * rho0) / bcSI;
  const ox = omega ? omega[0] : 0;
  const oy = omega ? omega[1] : 0;
  const oz = omega ? omega[2] : 0;
  const hasOmega = Boolean(omega);

  function deriv(s, out) {
    const vx = s[3];
    const vy = s[4];
    const vz = s[5];
    const rx = vx - wx;
    const ry = vy - wy;
    const rz = vz - wz;
    const vr = Math.sqrt(rx * rx + ry * ry + rz * rz);
    const h = s[0] * sinT + s[1] * cosT; // výška nad ústím
    const k = kBase * Math.exp(-h * invScaleHeight) * cd(vr * invC) * vr;
    let ax = -k * rx + gx;
    let ay = -k * ry + gy;
    let az = -k * rz;
    if (hasOmega) { // a = −2 Ω × v
      ax -= 2 * (oy * vz - oz * vy);
      ay -= 2 * (oz * vx - ox * vz);
      az -= 2 * (ox * vy - oy * vx);
    }
    out[0] = vx; out[1] = vy; out[2] = vz;
    out[3] = ax; out[4] = ay; out[5] = az;
  }

  const s = new Float64Array(6);
  const next = new Float64Array(6);
  const tmp = new Float64Array(6);
  const k1 = new Float64Array(6);
  const k2 = new Float64Array(6);
  const k3 = new Float64Array(6);
  const k4 = new Float64Array(6);

  s[1] = -p.hob;
  s[3] = p.v0 * Math.cos(p.alpha);
  s[4] = p.v0 * Math.sin(p.alpha);

  const samples = [];
  const n = distances.length;
  let idx = 0;
  let t = 0;

  const sample = (time, a, b, f) => {
    const st = new Array(6);
    for (let i = 0; i < 6; i++) st[i] = a[i] + (b[i] - a[i]) * f;
    const rx = st[3] - wx;
    const ry = st[4] - wy;
    const rz = st[5] - wz;
    return {
      t: time,
      x: st[0], y: st[1], z: st[2],
      speed: Math.sqrt(st[3] * st[3] + st[4] * st[4] + st[5] * st[5]),
      mach: Math.sqrt(rx * rx + ry * ry + rz * rz) * invC
    };
  };

  while (idx < n && distances[idx] <= 0) {
    samples.push(sample(0, s, s, 0));
    idx++;
  }

  const stopX = onStep ? p.maxDistanceM : (n ? distances[n - 1] : 0);
  let stopReason = 'distance';

  while (s[0] < stopX) {
    if (t >= MAX_TIME_S) { stopReason = 'time'; break; }
    const speed = Math.sqrt(s[3] * s[3] + s[4] * s[4] + s[5] * s[5]);
    if (speed < MIN_SPEED_MS || s[3] <= 0) { stopReason = 'stalled'; break; }
    const dt = Math.min(p.dt, p.maxStepM / speed);

    deriv(s, k1);
    for (let i = 0; i < 6; i++) tmp[i] = s[i] + 0.5 * dt * k1[i];
    deriv(tmp, k2);
    for (let i = 0; i < 6; i++) tmp[i] = s[i] + 0.5 * dt * k2[i];
    deriv(tmp, k3);
    for (let i = 0; i < 6; i++) tmp[i] = s[i] + dt * k3[i];
    deriv(tmp, k4);
    for (let i = 0; i < 6; i++) next[i] = s[i] + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);

    while (idx < n && next[0] >= distances[idx]) {
      const f = (distances[idx] - s[0]) / (next[0] - s[0]);
      samples.push(sample(t + f * dt, s, next, f));
      idx++;
    }
    const stop = onStep ? onStep(t, s, t + dt, next) : false;
    s.set(next);
    t += dt;
    if (stop) { stopReason = 'callback'; break; }
  }

  return { samples, reachedAll: idx >= n, stopReason, lastX: s[0], timeS: t };
}

// ---------------------------------------------------------------------------
// Normalizácia vstupu
// ---------------------------------------------------------------------------

/**
 * Vstupné parametre (všetky okrem bullet.bc a muzzleVelocityMs majú predvolené hodnoty):
 * {
 *   bullet: { bc, dragModel: 'G1'|'G7', dragTable?, massG?, diameterMm?, lengthMm? },
 *   muzzleVelocityMs,
 *   velocityTempSensitivity: 0,        // m/s na 1 °C teploty prachu
 *   velocityTempRefC,                  // teplota, pri ktorej bola v0 meraná (predvolene teplota prachu pri nastrelení)
 *   sightHeightMm: 50,                 // HOB
 *   twistMm, twistDirection: 'RH'|'LH',
 *   zero: { distanceM: 100, offsetCm: 0, inclineDeg: 0, atmosphere: {...} },
 *   atmosphere: {...},                 // aktuálne podmienky
 *   wind: { speedMs, clock | angleDeg },
 *   inclineDeg: 0,                     // −60° až +60°
 *   spinDrift: false,
 *   coriolis: { enabled: false, latitudeDeg: 48, azimuthDeg: 0 },
 *   range: { startM: 0, stepM: 100, maxM: 1000 } | distances: [..],
 *   sightRadiusMm?,                    // zámerná dĺžka pre posun mieridiel
 *   integration: { dtS: 0.001, maxStepM: 0.75 }, gravityMs2: 9.80665
 * }
 */
function normalize(input) {
  if (!input || typeof input !== 'object') throw new BallisticsError('Chýbajú vstupné parametre.');
  const bullet = input.bullet ?? {};
  if (typeof bullet !== 'object') throw new BallisticsError('Parameter bullet musí byť objekt.');
  const drag = resolveDrag(bullet);
  const bc = num(bullet.bc, 'balistický koeficient (BC)', { min: 0.01, max: 3 });
  const massG = optNum(bullet.massG, 'hmotnosť strely [g]', { min: 0.1, max: 500 });
  const diameterMm = optNum(bullet.diameterMm, 'priemer strely [mm]', { min: 1, max: 30 });
  const lengthMm = optNum(bullet.lengthMm, 'dĺžka strely [mm]', { min: 1, max: 150 });

  const v0 = num(input.muzzleVelocityMs, 'úsťová rýchlosť [m/s]', { min: 10, max: 2000 });
  const tempSens = num(input.velocityTempSensitivity, 'teplotná citlivosť [m/s/°C]', { min: -20, max: 20, def: 0 });
  const hob = num(input.sightHeightMm, 'výška osi optiky [mm]', { min: 0, max: 300, def: 50 }) / 1000;

  const zeroIn = input.zero ?? {};
  const zeroDistanceM = num(zeroIn.distanceM, 'vzdialenosť nastrelenia [m]', { min: 1, max: 3000, def: 100 });
  const zeroOffsetM = num(zeroIn.offsetCm, 'odchýlka pri nastrelení [cm]', { min: -200, max: 200, def: 0 }) / 100;
  const zeroInclineDeg = num(zeroIn.inclineDeg, 'sklon pri nastrelení [°]', { min: -60, max: 60, def: 0 });
  const atm = atmosphere(input.atmosphere ?? {});
  const zeroAtm = atmosphere(zeroIn.atmosphere ?? input.atmosphere ?? {});
  const velocityTempRefC = num(input.velocityTempRefC, 'referenčná teplota v0 [°C]', { min: -60, max: 80, def: zeroAtm.powderTemperatureC });

  const inclineDeg = num(input.inclineDeg, 'uhol sklonu [°]', { min: -60, max: 60, def: 0 });
  const wind = windComponents(input.wind ?? {});

  const twistMm = optNum(input.twistMm, 'stúpanie drážkovania [mm]', { min: 50, max: 2000 });
  const twistDirection = String(input.twistDirection ?? 'RH').toUpperCase();
  if (twistDirection !== 'RH' && twistDirection !== 'LH') throw new BallisticsError('Smer drážkovania musí byť RH alebo LH.');
  const spinDriftOn = input.spinDrift === true;

  const corIn = input.coriolis ?? {};
  const coriolis = {
    enabled: corIn.enabled === true,
    latitudeDeg: num(corIn.latitudeDeg, 'zemepisná šírka [°]', { min: -90, max: 90, def: 48 }),
    azimuthDeg: num(corIn.azimuthDeg, 'azimut [°]', { min: 0, max: 360, def: 0 })
  };

  const integ = input.integration ?? {};
  const dt = num(integ.dtS, 'krok integrácie [s]', { min: 1e-6, max: 0.01, def: DEFAULT_DT_S });
  const maxStepM = num(integ.maxStepM, 'max. krok dráhy [m]', { min: 0.001, max: 10, def: DEFAULT_MAX_STEP_M });
  const gravity = num(input.gravityMs2, 'tiažové zrýchlenie [m/s²]', { min: 0, max: 30, def: G0 });
  const sightRadiusMm = optNum(input.sightRadiusMm, 'zámerná dĺžka [mm]', { min: 1, max: 5000 });

  let distances;
  if (Array.isArray(input.distances)) {
    distances = input.distances.map((d, i) => num(d, `vzdialenosť[${i}] [m]`, { min: 0, max: 5000 }));
    distances.sort((a, b) => a - b);
  } else {
    const r = input.range ?? {};
    const stepM = num(r.stepM, 'krok tabuľky [m]', { min: 1, max: 1000, def: 100 });
    const startM = num(r.startM, 'začiatok tabuľky [m]', { min: 0, max: 5000, def: 0 });
    const maxM = num(r.maxM, 'koniec tabuľky [m]', { min: startM, max: 5000, def: 1000 });
    distances = [];
    for (let i = 0; ; i++) {
      const d = startM + i * stepM;
      if (d > maxM + 1e-9) break;
      distances.push(Math.round(d * 1e6) / 1e6);
    }
  }
  if (distances.length > 5000) throw new BallisticsError('Príliš veľa riadkov tabuľky (max. 5000).');

  return {
    bullet: { bc, bcSI: bc * BC_TO_SI, dragModel: drag.model, cd: drag.cd, massG, diameterMm, lengthMm },
    v0, tempSens, velocityTempRefC, hob,
    zero: { distanceM: zeroDistanceM, offsetM: zeroOffsetM, inclineDeg: zeroInclineDeg, atmosphere: zeroAtm },
    atmosphere: atm, inclineDeg, wind,
    twistMm, twistDirection, spinDriftOn, coriolis,
    dt, maxStepM, gravity, sightRadiusMm, distances
  };
}

function effectiveVelocity(cfg, powderTempC) {
  const v = cfg.v0 + cfg.tempSens * (powderTempC - cfg.velocityTempRefC);
  if (!(v >= 10)) {
    throw new BallisticsError('Úsťová rýchlosť po teplotnej korekcii je príliš nízka.', 'OUT_OF_RANGE');
  }
  return v;
}

function buildSimParams(cfg, atm, { v0, alpha, inclineDeg, wind, coriolis, maxDistanceM = 5000 }) {
  const th = inclineDeg * DEG;
  const sinT = Math.sin(th);
  const cosT = Math.cos(th);
  const wxW = wind ? wind.vector.x : 0;
  const wzW = wind ? wind.vector.z : 0;
  let omega = null;
  if (coriolis && coriolis.enabled) {
    const phi = coriolis.latitudeDeg * DEG;
    const az = coriolis.azimuthDeg * DEG;
    // Ω v horizontálnej sústave (x po azimute, y nahor, z vpravo), potom rotácia o sklon.
    const ox = OMEGA_EARTH * Math.cos(phi) * Math.cos(az);
    const oy = OMEGA_EARTH * Math.sin(phi);
    const oz = -OMEGA_EARTH * Math.cos(phi) * Math.sin(az);
    omega = [ox * cosT + oy * sinT, -ox * sinT + oy * cosT, oz];
  }
  return {
    cd: cfg.bullet.cd,
    bcSI: cfg.bullet.bcSI,
    rho0: atm.densityKgM3,
    invScaleHeight: 1 / atm.scaleHeightM,
    invC: 1 / atm.speedOfSoundMs,
    sinT, cosT,
    gx: -cfg.gravity * sinT, // rotácia gravitácie do sústavy zámernej priamky
    gy: -cfg.gravity * cosT,
    wx: wxW * cosT,          // horizontálny vietor v sústave zámernej priamky
    wy: -wxW * sinT,
    wz: wzW,
    omega,
    v0, alpha, hob: cfg.hob,
    dt: cfg.dt, maxStepM: cfg.maxStepM, maxDistanceM
  };
}

// ---------------------------------------------------------------------------
// Nastrelenie (zero)
// ---------------------------------------------------------------------------
const MAX_ALPHA = 0.6; // rad (~34°) – mimo toho ide o nezmyselné nastrelenie

function solveZeroCfg(cfg) {
  const z = cfg.zero;
  const v0 = effectiveVelocity(cfg, z.atmosphere.powderTemperatureC);
  const D = z.distanceM;
  const target = z.offsetM;
  const base = buildSimParams(cfg, z.atmosphere, { v0, alpha: 0, inclineDeg: z.inclineDeg, wind: null, coriolis: null });

  const errAt = (alpha) => {
    base.alpha = alpha;
    const r = simulate(base, [D]);
    if (!r.reachedAll) {
      throw new BallisticsError(`Strela nedoletí na vzdialenosť nastrelenia ${D} m.`, 'UNREACHABLE');
    }
    return r.samples[0].y - target;
  };

  // Sečnicová metóda; prvý krok z geometrie (dy/dα ≈ D).
  let a0 = Math.atan2(target + cfg.hob, D);
  let e0 = errAt(a0);
  let a1 = a0 - Math.atan2(e0, D);
  let e1 = errAt(a1);
  let iterations = 2;
  while (Math.abs(e1) > 1e-7 && iterations < 60) {
    const denom = e1 - e0;
    let a2 = Math.abs(denom) > 1e-15 ? a1 - (e1 * (a1 - a0)) / denom : a1 - Math.atan2(e1, D);
    if (!Number.isFinite(a2)) a2 = a1 - Math.atan2(e1, D);
    a2 = Math.max(-MAX_ALPHA, Math.min(MAX_ALPHA, a2));
    a0 = a1; e0 = e1;
    a1 = a2; e1 = errAt(a1);
    iterations++;
    if (Math.abs(a1 - a0) < 1e-13) break;
  }
  if (Math.abs(e1) > 1e-4) {
    throw new BallisticsError('Uhol nastrelenia sa nepodarilo nájsť (mimo dosahu strely).', 'NO_CONVERGENCE');
  }
  return { angleRad: a1, residualM: e1, iterations, velocityMs: v0 };
}

function zeroResult(z, cfg) {
  return Object.freeze({
    angleRad: clean(z.angleRad),
    angle: Object.freeze(anglesFromRad(z.angleRad)),
    distanceM: cfg.zero.distanceM,
    offsetM: cfg.zero.offsetM,
    velocityMs: clean(z.velocityMs),
    residualM: clean(z.residualM),
    iterations: z.iterations,
    atmosphere: cfg.zero.atmosphere
  });
}

/** Nájde uhol osi hlavne voči zámernej priamke pre zadané nastrelenie. */
export function solveZero(input) {
  const cfg = normalize(input);
  return zeroResult(solveZeroCfg(cfg), cfg);
}

// ---------------------------------------------------------------------------
// Hlavný výpočet – balistická tabuľka
// ---------------------------------------------------------------------------

function computeStability(cfg, v0, atm, warnings) {
  const b = cfg.bullet;
  if (b.massG == null || b.diameterMm == null || b.lengthMm == null || cfg.twistMm == null) {
    if (cfg.spinDriftOn) warnings.push('Spin drift vyžaduje hmotnosť, priemer, dĺžku strely a stúpanie – nepočíta sa.');
    return null;
  }
  const sg = gyroscopicStability({
    massG: b.massG, diameterMm: b.diameterMm, lengthMm: b.lengthMm, twistMm: cfg.twistMm,
    velocityMs: v0, temperatureC: atm.temperatureC, pressureHpa: atm.stationPressureHpa
  });
  const status = stabilityStatus(sg);
  if (status === 'unstable') warnings.push(`Strela je gyroskopicky nestabilná (Sg = ${sg.toFixed(2)}).`);
  else if (status === 'marginal') warnings.push(`Hraničná stabilita (Sg = ${sg.toFixed(2)}).`);
  return { sg, status };
}

function runShot(cfg, alpha, opts = {}) {
  const v0 = effectiveVelocity(cfg, cfg.atmosphere.powderTemperatureC);
  const params = buildSimParams(cfg, cfg.atmosphere, {
    v0, alpha, inclineDeg: cfg.inclineDeg, wind: cfg.wind,
    coriolis: opts.coriolis === false ? null : cfg.coriolis
  });
  return { v0, result: simulate(params, opts.distances ?? cfg.distances) };
}

/**
 * Kompletný výpočet: nastrelenie + balistická tabuľka pre aktuálne podmienky.
 * @returns {{zero, atmosphere, muzzleVelocityMs, stability, wind, inclineDeg, rows, warnings, maxReachedM}}
 */
export function computeTrajectory(input) {
  const cfg = normalize(input);
  const warnings = [];
  const zero = solveZeroCfg(cfg);

  const { v0, result: full } = runShot(cfg, zero.angleRad);
  const base = cfg.coriolis.enabled ? runShot(cfg, zero.angleRad, { coriolis: false }).result : full;
  const stability = computeStability(cfg, v0, cfg.atmosphere, warnings);
  const useSpin = cfg.spinDriftOn && stability !== null;
  const cosI = Math.cos(cfg.inclineDeg * DEG);
  const massKg = cfg.bullet.massG != null ? cfg.bullet.massG / 1000 : null;

  if (!full.reachedAll) {
    const last = full.samples.length ? full.samples[full.samples.length - 1].x : 0;
    warnings.push(`Strela nedoletela na všetky vzdialenosti (posledný riadok ${Math.round(last)} m).`);
  }

  const rows = full.samples.map((s, i) => {
    const b = base.samples[i];
    const d = cfg.distances[i];
    const spin = useSpin ? spinDrift(stability.sg, s.t, cfg.twistDirection) : 0;
    const windageM = s.z + spin;
    const elevRad = d > 0 ? -Math.atan2(s.y, d) : 0;
    const windRad = d > 0 ? -Math.atan2(windageM, d) : 0;
    const row = {
      distanceM: clean(d),
      horizontalDistanceM: clean(d * cosI),
      timeS: clean(s.t),
      velocityMs: clean(s.speed),
      mach: clean(s.mach),
      energyJ: massKg != null ? clean(0.5 * massKg * s.speed * s.speed) : null,
      dropM: clean(s.y),
      windageM: clean(windageM),
      windDriftM: clean(b.z),
      spinDriftM: clean(spin),
      coriolisVerticalM: clean(s.y - b.y),
      coriolisHorizontalM: clean(s.z - b.z),
      elevation: Object.freeze(anglesFromRad(elevRad)),
      windage: Object.freeze(anglesFromRad(windRad))
    };
    if (cfg.sightRadiusMm != null) {
      row.sightShift = Object.freeze({
        verticalMm: d > 0 ? angleToSightShiftMm(elevRad, 'rad', cfg.sightRadiusMm) : 0,
        horizontalMm: d > 0 ? angleToSightShiftMm(windRad, 'rad', cfg.sightRadiusMm) : 0
      });
    }
    return Object.freeze(row);
  });

  return Object.freeze({
    zero: zeroResult(zero, cfg),
    atmosphere: cfg.atmosphere,
    muzzleVelocityMs: clean(v0),
    dragModel: cfg.bullet.dragModel,
    stability: stability ? Object.freeze({ sg: stability.sg, status: stability.status }) : null,
    wind: cfg.wind,
    inclineDeg: cfg.inclineDeg,
    cosIncline: clean(cosI),
    rows: Object.freeze(rows),
    maxReachedM: clean(rows.length ? rows[rows.length - 1].distanceM : 0),
    warnings: Object.freeze(warnings)
  });
}

/** Spätne kompatibilné API: vráti len riadky tabuľky. */
export function computeTable(input) {
  return computeTrajectory(input).rows;
}

// ---------------------------------------------------------------------------
// PBR / GEE
// ---------------------------------------------------------------------------

/**
 * Point Blank Range / GEE: pre toleranciu ±toleranceCm nájde nastrelenie, pri ktorom
 * vrchol dráhy je presne +tolerancia, a rozsah vzdialeností, kde |odchýlka| ≤ tolerancia.
 * Počíta s aktuálnou atmosférou a sklonom zo vstupu (vietor ani Coriolis nemajú vplyv).
 * @returns {{zeroAngleRad, nearZeroM, farZeroM (= GEE), apexM, startM, endM, lengthM, heightAt100Cm}}
 */
export function pointBlankRange(input, toleranceCm, { maxDistanceM = 3000 } = {}) {
  const cfg = normalize(input);
  const T = num(toleranceCm, 'tolerancia [cm]', { min: 0.1, max: 100 }) / 100;
  const maxD = num(maxDistanceM, 'max. vzdialenosť [m]', { min: 10, max: 5000 });
  const v0 = effectiveVelocity(cfg, cfg.atmosphere.powderTemperatureC);
  const p = buildSimParams(cfg, cfg.atmosphere, { v0, alpha: 0, inclineDeg: cfg.inclineDeg, wind: null, coriolis: null, maxDistanceM: maxD });

  const apexOf = (alpha) => {
    p.alpha = alpha;
    let maxY = -Infinity;
    let maxX = 0;
    simulate(p, [], (t0, s0, t1, s1) => {
      if (s1[1] > maxY) { maxY = s1[1]; maxX = s1[0]; }
      return s1[4] < 0 && s1[1] < maxY; // za vrcholom
    });
    return { maxY, maxX };
  };

  let lo = 0;
  if (apexOf(lo).maxY >= T) throw new BallisticsError('Výška osi optiky je väčšia ako tolerancia.', 'OUT_OF_RANGE');
  let hi = Math.atan2(T + cfg.hob, 100);
  let tries = 0;
  while (apexOf(hi).maxY < T) {
    lo = hi;
    hi *= 2;
    if (++tries > 30 || hi > MAX_ALPHA) throw new BallisticsError('PBR nie je pre túto strelu dosiahnuteľný.', 'UNREACHABLE');
  }
  for (let i = 0; i < 80 && hi - lo > 1e-12; i++) {
    const mid = 0.5 * (lo + hi);
    if (apexOf(mid).maxY < T) lo = mid; else hi = mid;
  }
  const alpha = 0.5 * (lo + hi);

  // Finálny prechod: priesečníky s úrovňami −T, 0 a vrchol.
  p.alpha = alpha;
  const cross = (x0, y0, x1, y1, level) => x0 + ((level - y0) * (x1 - x0)) / (y1 - y0);
  let startM = cfg.hob <= T ? 0 : null;
  let nearZeroM = cfg.hob === 0 ? 0 : null;
  let farZeroM = null;
  let endM = null;
  let apexY = -Infinity;
  let apexM = 0;
  let passedApex = false;
  const r = simulate(p, [100], (t0, s0, t1, s1) => {
    const y0 = s0[1];
    const y1 = s1[1];
    if (s1[1] > apexY) { apexY = s1[1]; apexM = s1[0]; }
    if (startM === null && y0 < -T && y1 >= -T) startM = cross(s0[0], y0, s1[0], y1, -T);
    if (nearZeroM === null && y0 < 0 && y1 >= 0) nearZeroM = cross(s0[0], y0, s1[0], y1, 0);
    if (s1[4] < 0) passedApex = true;
    if (passedApex && farZeroM === null && y0 >= 0 && y1 < 0) farZeroM = cross(s0[0], y0, s1[0], y1, 0);
    if (passedApex && y0 >= -T && y1 < -T) { endM = cross(s0[0], y0, s1[0], y1, -T); return true; }
    return false;
  });
  if (startM === null || nearZeroM === null || farZeroM === null || endM === null) {
    throw new BallisticsError(`PBR presahuje ${maxD} m alebo strela nedoletí.`, 'UNREACHABLE');
  }
  const h100 = r.samples.length && endM >= 100 ? r.samples[0].y : null;
  return Object.freeze({
    toleranceM: T,
    zeroAngleRad: clean(alpha),
    zeroAngle: Object.freeze(anglesFromRad(alpha)),
    startM: clean(startM),
    nearZeroM: clean(nearZeroM),
    apexM: clean(apexM),
    apexHeightM: clean(apexY),
    farZeroM: clean(farZeroM),
    geeM: clean(farZeroM),
    endM: clean(endM),
    lengthM: clean(endM - startM),
    heightAt100Cm: h100 === null ? null : clean(h100 * 100)
  });
}

// ---------------------------------------------------------------------------
// Truing (kalibrácia v0 alebo BC podľa skutočného poklesu)
// ---------------------------------------------------------------------------

function observedDrop(obs, D) {
  if (!isMissing(obs.observedDropM)) return num(obs.observedDropM, 'nameraný pokles [m]', { min: -1000, max: 1000 });
  if (obs.observedCorrection && typeof obs.observedCorrection === 'object') {
    // Korekcia, s ktorou zásah sedel na zámernom bode: + = hore → pokles = −D·tan(uhol).
    const c = obs.observedCorrection;
    return -angleToOffset(c.value, D, c.unit ?? 'mrad');
  }
  throw new BallisticsError('Zadajte nameraný pokles (observedDropM) alebo korekciu (observedCorrection).');
}

function trueParameter(input, obs, kind) {
  if (!obs || typeof obs !== 'object') throw new BallisticsError('Chýbajú údaje merania.');
  const cfg0 = normalize(input);
  const D = num(obs.distanceM, 'vzdialenosť merania [m]', { min: 1, max: 5000 });
  const target = observedDrop(obs, D);

  const dropFor = (value) => {
    const cfg = kind === 'v0'
      ? { ...cfg0, v0: value }
      : { ...cfg0, bullet: { ...cfg0.bullet, bc: value, bcSI: value * BC_TO_SI } };
    cfg.distances = [D];
    const zero = solveZeroCfg(cfg);
    const { result } = runShot(cfg, zero.angleRad);
    if (!result.reachedAll) throw new BallisticsError(`Strela nedoletí na ${D} m.`, 'UNREACHABLE');
    return result.samples[0].y;
  };

  const current = kind === 'v0' ? cfg0.v0 : cfg0.bullet.bc;
  const before = dropFor(current);
  let lo = kind === 'v0' ? Math.max(10, current * 0.6) : Math.max(0.01, current * 0.25);
  let hi = kind === 'v0' ? Math.min(2000, current * 1.5) : Math.min(3, current * 4);

  const f = (v) => {
    try { return dropFor(v) - target; } catch (e) {
      if (e instanceof BallisticsError) return null;
      throw e;
    }
  };
  let fLo = f(lo);
  // Spodná hranica môže byť nedosiahnuteľná – posúvame ju k aktuálnej hodnote.
  for (let i = 0; fLo === null && i < 40; i++) { lo = lo + (current - lo) * 0.25; fLo = f(lo); }
  const fHi = f(hi);
  if (fLo === null || fHi === null || fLo * fHi > 0) {
    throw new BallisticsError('Nameraný pokles je mimo dosiahnuteľného rozsahu úpravy.', 'OUT_OF_RANGE');
  }
  let iterations = 0;
  let mid = current;
  let fMid = before - target;
  while (iterations < 80) {
    mid = 0.5 * (lo + hi);
    fMid = f(mid);
    if (fMid === null) throw new BallisticsError('Truing zlyhal (nedosiahnuteľný stav).', 'NO_CONVERGENCE');
    iterations++;
    if (Math.abs(fMid) < 1e-6 || (hi - lo) < current * 1e-10) break;
    if (fMid * fLo > 0) { lo = mid; fLo = fMid; } else { hi = mid; }
  }
  // Blízko vzdialenosti nastrelenia je pokles takmer necitlivý na v0/BC → výsledok je neistý.
  const lowSensitivity = D < 2 * cfg0.zero.distanceM;
  return { value: mid, before, target, residual: fMid, iterations, distanceM: D, lowSensitivity };
}

/** Navrhne upravenú v0 (pri pevnom BC) tak, aby vypočítaný pokles na D sedel s nameraným. */
export function trueMuzzleVelocity(input, observation) {
  const r = trueParameter(input, observation, 'v0');
  return Object.freeze({
    muzzleVelocityMs: clean(r.value),
    distanceM: r.distanceM,
    computedDropBeforeM: clean(r.before),
    observedDropM: clean(r.target),
    residualM: clean(r.residual),
    iterations: r.iterations,
    lowSensitivity: r.lowSensitivity
  });
}

/** Navrhne upravené BC (pri pevnej v0) tak, aby vypočítaný pokles na D sedel s nameraným. */
export function trueBallisticCoefficient(input, observation) {
  const r = trueParameter(input, observation, 'bc');
  return Object.freeze({
    bc: clean(r.value),
    distanceM: r.distanceM,
    computedDropBeforeM: clean(r.before),
    observedDropM: clean(r.target),
    residualM: clean(r.residual),
    iterations: r.iterations,
    lowSensitivity: r.lowSensitivity
  });
}

// ---------------------------------------------------------------------------
// Súhrnný objekt
// ---------------------------------------------------------------------------
const Ballistics = Object.freeze({
  G0, DRAG_TABLES, DEFAULT_DT_S, DEFAULT_MAX_STEP_M, BallisticsError,
  dragCoefficient, saturationVaporPressure, qnhToStationPressure, atmosphere, windComponents,
  gyroscopicStability, stabilityStatus, spinDrift,
  convertAngle, offsetToAngle, angleToOffset, sightShiftMm, angleToSightShiftMm,
  solveZero, computeTrajectory, computeTable, pointBlankRange,
  trueMuzzleVelocity, trueBallisticCoefficient
});

export default Ballistics;
