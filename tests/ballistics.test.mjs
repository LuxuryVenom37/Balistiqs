/* Overovací test modulu ballistics.js – spustenie: node tests/ballistics.test.mjs
   Referenčné hodnoty sú počítané nezávisle (analyticky / z literatúry), nie cez modul. */
import assert from 'node:assert/strict';
import B, {
  DRAG_TABLES, dragCoefficient, atmosphere, saturationVaporPressure, qnhToStationPressure,
  windComponents, gyroscopicStability, stabilityStatus, spinDrift, convertAngle, offsetToAngle, angleToOffset, sightShiftMm,
  angleToSightShiftMm, solveZero, computeTrajectory, pointBlankRange,
  trueMuzzleVelocity, trueBallisticCoefficient, BallisticsError
} from '../ballistics.js';

let pass = 0;
let fail = 0;
// Každá kontrola ide cez node:assert/strict; zlyhanie sa zaznamená a beh pokračuje (exit code 1 na konci).
function check(name, ok, info = '') {
  let passed = true;
  try { assert.ok(ok, name); } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; passed = false; }
  if (passed) pass++; else fail++;
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const f = (x, d = 4) => (typeof x === 'number' ? x.toFixed(d) : String(x));
function throwsCode(fn, code) {
  try { fn(); return false; } catch (e) { return e instanceof BallisticsError && (!code || e.code === code); }
}
function allFinite(obj, path = '') {
  if (typeof obj === 'number') return Number.isFinite(obj) ? null : path;
  if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) { const r = allFinite(obj[k], path + '.' + k); if (r) return r; }
  }
  return null;
}

// .308 Win, 175 gr SMK, G7 BC 0.243, 2600 fps, nastrelenie 100 yd, HOB 1.5", ICAO
const R308 = {
  bullet: { bc: 0.243, dragModel: 'G7', massG: 11.34, diameterMm: 7.823, lengthMm: 31.5 },
  muzzleVelocityMs: 792.48,
  sightHeightMm: 38.1,
  twistMm: 254,
  zero: { distanceM: 91.44 },
  distances: [0, 91.44, 457.2, 914.4]
};
// Varianta bez pevného zoznamu vzdialeností (aby platil parameter range).
const { distances: _d, ...R308R } = R308;

console.log('--- Odporové tabuľky ---');
check('G1: 79 bodov, Mach 0–5', DRAG_TABLES.G1.length === 79 && DRAG_TABLES.G1.at(-1)[0] === 5, `${DRAG_TABLES.G1.length} bodov`);
check('G7: 84 bodov, Mach 0–5', DRAG_TABLES.G7.length === 84 && DRAG_TABLES.G7.at(-1)[0] === 5, `${DRAG_TABLES.G7.length} bodov`);
check('interpolácia prechádza uzlami', DRAG_TABLES.G7.every(([m, c]) => near(dragCoefficient('G7', m), c, 1e-12)));
check('mimo tabuľky drží krajné hodnoty', dragCoefficient('G1', 9) === 0.4988 && dragCoefficient('G7', 0) === 0.1198);
let monotoneOk = true;
for (let i = 0; i < 4000; i++) { // PCHIP: medzi uzlami nesmie prekmitnúť mimo susedných hodnôt
  const m = i / 800;
  const t = DRAG_TABLES.G7; const j = t.findIndex((p) => p[0] > m) - 1;
  if (j < 0) continue;
  const c = dragCoefficient('G7', m);
  if (c < Math.min(t[j][1], t[j + 1][1]) - 1e-12 || c > Math.max(t[j][1], t[j + 1][1]) + 1e-12) monotoneOk = false;
}
check('PCHIP bez prekmitov (G7)', monotoneOk);

console.log('--- Atmosféra ---');
const isa = atmosphere({});
check('ISA hustota 1,2250 kg/m³', near(isa.densityKgM3, 1.2250, 5e-4), f(isa.densityKgM3));
check('ISA rýchlosť zvuku 340,29 m/s', near(isa.speedOfSoundMs, 340.29, 0.1), f(isa.speedOfSoundMs, 2));
check('Tetens e_s(20 °C) ≈ 23,39 hPa', near(saturationVaporPressure(20), 23.39, 0.1), f(saturationVaporPressure(20), 3));
const humid = atmosphere({ temperatureC: 20, humidityPct: 50 });
check('ρ(20 °C, 50 %, 1013,25) ≈ 1,1990', near(humid.densityKgM3, 1.1990, 1e-3), f(humid.densityKgM3));
check('vlhký vzduch je ľahší ako suchý', humid.densityKgM3 < atmosphere({ temperatureC: 20 }).densityKgM3);
check('QNH 1013,25 @ 1000 m → 898,7 hPa (ISA)', near(qnhToStationPressure(1013.25, 1000), 898.75, 0.2), f(qnhToStationPressure(1013.25, 1000), 2));
const st = atmosphere({ pressureHpa: qnhToStationPressure(1013.25, 1000), altitudeM: 1000 });
const qn = atmosphere({ pressureType: 'qnh', pressureHpa: 1013.25, altitudeM: 1000 });
check('station ↔ QNH dávajú rovnakú hustotu', near(st.densityKgM3, qn.densityKgM3, 1e-12));

console.log('--- Vietor ---');
const w3 = windComponents({ speedMs: 5, clock: 3 });
check('3 h = plný bočný sprava', near(w3.crossMs, 5, 1e-12) && w3.headMs === 0 && w3.vector.z < 0);
const w12 = windComponents({ speedMs: 5, clock: 12 });
check('12 h = protivietor', near(w12.headMs, 5, 1e-12) && w12.crossMs === 0 && w12.vector.x < 0);
const w45 = windComponents({ speedMs: 10, angleDeg: 45 });
check('45° → 7,071 / 7,071', near(w45.crossMs, 7.0711, 1e-4) && near(w45.headMs, 7.0711, 1e-4));
check('9 h = zľava', windComponents({ speedMs: 4, clock: 9 }).crossMs === -4);

console.log('--- Vákuová limita (takmer nulový odpor) ---');
{
  const inp = { bullet: { bc: 3, dragTable: [[0, 1e-4], [10, 1e-4]] }, muzzleVelocityMs: 800, sightHeightMm: 50,
    zero: { distanceM: 100 }, distances: [300] };
  const r = computeTrajectory(inp);
  const a = r.zero.angleRad;
  const x = 300;
  const yAnalytic = -0.05 + Math.tan(a) * x - (9.80665 * x * x) / (2 * 800 * 800 * Math.cos(a) ** 2);
  check('pokles na 300 m = parabola (±2 mm)', near(r.rows[0].dropM, yAnalytic, 0.002), `${f(r.rows[0].dropM, 5)} vs ${f(yAnalytic, 5)} m`);
}

console.log('--- Konštantné Cd bez gravitácie: v(x) = v0·exp(−k·Cd·x) ---');
{
  const Cd = 0.5; const bc = 0.4; const v0 = 900;
  const r = computeTrajectory({ bullet: { bc, dragTable: [[0, Cd], [10, Cd]] }, muzzleVelocityMs: v0, sightHeightMm: 0,
    gravityMs2: 0, zero: { distanceM: 100 }, distances: [500, 1000] });
  const k = (Math.PI / 8) * isa.densityKgM3 / (bc * 703.0695796);
  for (const row of r.rows) {
    const vA = v0 * Math.exp(-k * Cd * row.distanceM);
    const tA = (Math.exp(k * Cd * row.distanceM) - 1) / (k * Cd * v0);
    check(`v(${row.distanceM} m) analyticky`, near(row.velocityMs / vA, 1, 2e-5), `${f(row.velocityMs, 3)} vs ${f(vA, 3)}`);
    check(`t(${row.distanceM} m) analyticky`, near(row.timeS / tA, 1, 2e-5), `${f(row.timeS, 5)} vs ${f(tA, 5)}`);
  }
}

console.log('--- Konvergencia RK4 ---');
{
  const a = computeTrajectory(R308).rows.at(-1);
  const b = computeTrajectory({ ...R308, integration: { dtS: 1e-4, maxStepM: 0.075 } }).rows.at(-1);
  check('dt 1 ms vs 0,1 ms: rozdiel poklesu < 0,1 mm na 914 m', near(a.dropM, b.dropM, 1e-4), `Δ = ${(Math.abs(a.dropM - b.dropM) * 1e3).toExponential(2)} mm`);
}

console.log('--- Realistická kontrola .308 175 gr SMK, 2600 fps, G7 0,243 ---');
{
  const W = 4.4704; // 10 mph
  const r = computeTrajectory({ ...R308, wind: { speedMs: W, clock: 3 } });
  const z = r.rows[1];
  const far = r.rows.at(-1);
  check('nastrelenie: pokles na 100 yd = 0', near(z.dropM, 0, 1e-6), f(z.dropM, 8));
  check('100 yd: v ≈ 2420 fps (tabuľka Federal GMM, ±40)', near(z.velocityMs / 0.3048, 2420, 40), `${f(z.velocityMs / 0.3048, 0)} fps`);
  check('1000 yd: elevácia 10,5–13,5 mrad (plauzibilita)', far.elevation.mrad > 10.5 && far.elevation.mrad < 13.5, `${f(far.elevation.mrad, 2)} mrad / ${f(far.elevation.moa, 2)} MOA, TOF ${f(far.timeS, 3)} s`);
  check('1000 yd: nadzvuk → transsonická oblasť (Mach 0,9–1,1)', far.mach > 0.9 && far.mach < 1.1, `${f(far.velocityMs / 0.3048, 0)} fps, Mach ${f(far.mach, 3)}`);
  for (const row of r.rows.slice(1)) {
    const lag = -W * (row.timeS - row.distanceM / r.muzzleVelocityMs); // Didionova lag rule
    check(`vietor = W·(t − x/v0) @ ${row.distanceM} m (±1 %)`, near(row.windDriftM / lag, 1, 0.01), `${f(row.windDriftM * 100, 2)} vs ${f(lag * 100, 2)} cm`);
  }
  check('energia 1000 yd 550–800 J', far.energyJ > 550 && far.energyJ < 800, `${f(far.energyJ, 0)} J`);
}

console.log('--- Nastrelenie s odchýlkou, zero atmosféra, teplotná citlivosť ---');
{
  const r = computeTrajectory({ ...R308, zero: { distanceM: 100, offsetCm: 4 }, distances: [100] });
  check('+4 cm na 100 m', near(r.rows[0].dropM, 0.04, 1e-6), f(r.rows[0].dropM, 7));
  const base = { ...R308, velocityTempSensitivity: 1, zero: { distanceM: 100, atmosphere: { temperatureC: 15 } } };
  const hot = computeTrajectory({ ...base, atmosphere: { temperatureC: 35 } });
  check('+20 °C × 1 m/s/°C → v0 +20 m/s', near(hot.muzzleVelocityMs, 812.48, 1e-9), f(hot.muzzleVelocityMs, 2));
  check('zero použije v0 pri teplote nastrelenia', near(hot.zero.velocityMs, 792.48, 1e-9));
  const cold = computeTrajectory({ ...base, atmosphere: { temperatureC: -5 } });
  check('chladno → väčší pokles na 914 m', cold.rows.at(-1).dropM < hot.rows.at(-1).dropM,
    `${f(cold.rows.at(-1).dropM * 100, 1)} cm vs ${f(hot.rows.at(-1).dropM * 100, 1)} cm`);
}

console.log('--- Sklon (rotácia gravitácie) ---');
{
  const flatR = computeTrajectory({ ...R308, zero: { distanceM: 100 }, distances: [600] });
  const flat = flatR.rows[0];
  const up = computeTrajectory({ ...R308, zero: { distanceM: 100 }, inclineDeg: 30, distances: [600] });
  const dn = computeTrajectory({ ...R308, zero: { distanceM: 100 }, inclineDeg: -30, distances: [600] });
  check('horizontálna vzdialenosť = d·cos θ', near(up.rows[0].horizontalDistanceM, 519.615, 1e-3), f(up.rows[0].horizontalDistanceM, 3));
  // „Improved rifleman's rule“: gravitačný pokles pod osou hlavne sa násobí cos θ.
  const a = flatR.zero.angleRad; const hob = 0.0381; const d = 600;
  const G = Math.tan(a) * d - hob - flat.dropM;
  const yPred = -hob + Math.tan(a) * d - Math.cos(30 * Math.PI / 180) * G;
  const angPred = -Math.atan2(yPred, d) * 1000;
  for (const [lbl, r] of [['+30°', up], ['−30°', dn]]) {
    check(`${lbl} @600 m ≈ improved rifleman's rule (±3 %)`, near(r.rows[0].elevation.mrad / angPred, 1, 0.03),
      `${f(r.rows[0].elevation.mrad, 3)} vs ${f(angPred, 3)} mrad (rovina ${f(flat.elevation.mrad, 3)})`);
  }
  check('do kopca > z kopca (gravitácia pozdĺž LOS brzdí)', up.rows[0].elevation.mrad > dn.rows[0].elevation.mrad);
  for (const inc of [-60, 60]) {
    const e = computeTrajectory({ ...R308R, inclineDeg: inc, range: { stepM: 50, maxM: 1500 } });
    check(`sklon ${inc}°: všetko konečné`, allFinite(e) === null, `${e.rows.length} riadkov`);
  }
}

console.log('--- Stabilita a spin drift ---');
{
  const sg = gyroscopicStability({ massG: 11.34, diameterMm: 7.823, lengthMm: 31.5, twistMm: 254, velocityMs: 792.48 });
  check('Miller Sg .308 175 gr 1:10" ≈ 2,0–2,6', sg > 2.0 && sg < 2.6, f(sg, 3));
  check('Litz: 1,25·(Sg+1,2)·t^1,83', near(spinDrift(2, 1, 'RH'), 1.25 * 3.2 * 0.0254, 1e-12) && spinDrift(2, 1, 'LH') < 0);
  const r = computeTrajectory({ ...R308, spinDrift: true });
  const r2 = computeTrajectory({ ...R308, spinDrift: true, twistDirection: 'LH' });
  check('RH → vpravo, LH → vľavo, 1000 yd 20–40 cm', r.rows.at(-1).spinDriftM > 0.2 && r.rows.at(-1).spinDriftM < 0.4 && r2.rows.at(-1).spinDriftM < 0,
    `${f(r.rows.at(-1).spinDriftM * 100, 1)} cm, Sg ${f(r.stability.sg, 2)}`);
}

console.log('--- Coriolis (48° N) ---');
{
  const dist = { ...R308, distances: [1000] };
  const n = computeTrajectory({ ...dist, coriolis: { enabled: true, azimuthDeg: 0 } }).rows[0];
  // Pri odpore ∝ vektoru rýchlosti platí presne z = 2Ω·sinφ·∫t(x)dx (vákuum: Ω·sinφ·x·t).
  const tx = computeTrajectory({ ...R308R, range: { stepM: 1, maxM: 1000 } }).rows.map((r) => r.timeS);
  let integral = 0;
  for (let i = 1; i < tx.length; i++) integral += 0.5 * (tx[i] + tx[i - 1]);
  const exact = 2 * 7.2921159e-5 * Math.sin(48 * Math.PI / 180) * integral;
  const vac = 7.2921159e-5 * Math.sin(48 * Math.PI / 180) * 1000 * n.timeS;
  check('sever: vpravo = 2Ω·sinφ·∫t dx (±3 %)', n.coriolisHorizontalM > 0 && near(n.coriolisHorizontalM / exact, 1, 0.03),
    `${f(n.coriolisHorizontalM * 100, 2)} vs ${f(exact * 100, 2)} cm (vákuový odhad ${f(vac * 100, 2)} cm)`);
  const e = computeTrajectory({ ...dist, coriolis: { enabled: true, azimuthDeg: 90 } }).rows[0];
  const w = computeTrajectory({ ...dist, coriolis: { enabled: true, azimuthDeg: 270 } }).rows[0];
  check('Eötvös: východ vyššie, západ nižšie', e.coriolisVerticalM > 0 && w.coriolisVerticalM < 0,
    `${f(e.coriolisVerticalM * 100, 2)} / ${f(w.coriolisVerticalM * 100, 2)} cm`);
}

console.log('--- PBR / GEE (±4 cm) ---');
{
  const p = pointBlankRange(R308, 4);
  check('vrchol dráhy = +4 cm', near(p.apexHeightM, 0.04, 1e-5), f(p.apexHeightM * 100, 4) + ' cm');
  const r = computeTrajectory({ ...R308R, zero: { distanceM: p.farZeroM }, range: { startM: 0, stepM: 1, maxM: Math.floor(p.endM) } });
  const inside = r.rows.filter((x) => x.distanceM >= p.startM);
  const maxAbs = Math.max(...inside.map((x) => Math.abs(x.dropM)));
  check('v rozsahu PBR je |odchýlka| ≤ 4 cm', maxAbs <= 0.04 + 1e-5, `max ${f(maxAbs * 100, 3)} cm`);
  check('zero na GEE dáva rovnaký uhol', near(r.zero.angleRad, p.zeroAngleRad, 1e-8));
  console.log(`      rozsah ${f(p.startM, 1)}–${f(p.endM, 1)} m, GEE ${f(p.farZeroM, 1)} m, blízke zero ${f(p.nearZeroM, 1)} m, vrchol @ ${f(p.apexM, 1)} m, +${f(p.heightAt100Cm, 2)} cm @ 100 m`);
}

console.log('--- Truing ---');
{
  const truth = computeTrajectory({ ...R308, muzzleVelocityMs: 800, distances: [800] }).rows[0].dropM;
  const tv = trueMuzzleVelocity({ ...R308, muzzleVelocityMs: 780 }, { distanceM: 800, observedDropM: truth });
  check('v0: 780 → spätne 800 m/s', near(tv.muzzleVelocityMs, 800, 0.01), `${f(tv.muzzleVelocityMs, 4)} m/s, ${tv.iterations} iter.`);
  const truthBc = computeTrajectory({ ...R308, bullet: { ...R308.bullet, bc: 0.25 }, distances: [800] }).rows[0];
  const tb = trueBallisticCoefficient(R308, { distanceM: 800, observedCorrection: { value: truthBc.elevation.mrad, unit: 'mrad' } });
  check('BC: 0,243 → spätne 0,250 (cez korekciu v mrad)', near(tb.bc, 0.25, 1e-5), f(tb.bc, 6));
  check('nedosiahnuteľné meranie → chyba', throwsCode(() => trueMuzzleVelocity(R308, { distanceM: 800, observedDropM: 5 }), 'OUT_OF_RANGE'));
}

console.log('--- Uhly a podobnosť trojuholníkov ---');
check('1 True MOA @100 m = 2,9089 cm', near(B.angleToOffset(1, 100, 'moa') * 100, 2.9089, 1e-4), f(B.angleToOffset(1, 100, 'moa') * 100, 5));
check('1 IPHY @100 m = 2,7778 cm', near(B.angleToOffset(1, 100, 'iphy') * 100, 2.7778, 1e-4), f(B.angleToOffset(1, 100, 'iphy') * 100, 5));
check('1 mrad @100 m = 10,000 cm', near(B.angleToOffset(1, 100, 'mrad') * 100, 10, 1e-5));
check('1 mrad = 3,4377 MOA = 3,6000 IPHY', near(convertAngle(1, 'mrad', 'moa'), 3.43775, 1e-5) && near(convertAngle(1, 'mrad', 'iphy'), 3.6, 1e-9),
  `${f(convertAngle(1, 'mrad', 'moa'), 5)} / ${f(convertAngle(1, 'mrad', 'iphy'), 5)}`);
check('10 cm @ 100 m = 1 mrad (atan)', near(offsetToAngle(0.1, 100), 0.99999967, 1e-8));
check('posun 1 cm @100 m na 600 mm = 0,06 mm', sightShiftMm(0.01, 100, 600) === 0.06);
check('1 MOA na 600 mm = 0,17 mm', angleToSightShiftMm(1, 'moa', 600) === 0.17);
check('−1 mrad na 800 mm = −0,80 mm (bez −0)', angleToSightShiftMm(-1, 'mrad', 800) === -0.8 && !Object.is(sightShiftMm(0, 100, 600), -0));

console.log('--- Okrajové stavy (žiadne NaN/Infinity) ---');
check('sklon 61° → chyba', throwsCode(() => computeTrajectory({ ...R308, inclineDeg: 61 }), 'OUT_OF_RANGE'));
check('vietor 13 h → chyba', throwsCode(() => windComponents({ speedMs: 3, clock: 13 }), 'OUT_OF_RANGE'));
check('NaN v0 → chyba', throwsCode(() => computeTrajectory({ ...R308, muzzleVelocityMs: NaN })));
check('chýbajúce BC → chyba', throwsCode(() => computeTrajectory({ muzzleVelocityMs: 800 })));
check('vzduchovka 60 m/s, nastrelenie 1500 m → UNREACHABLE',
  throwsCode(() => solveZero({ bullet: { bc: 0.02 }, muzzleVelocityMs: 60, zero: { distanceM: 1500 } }), 'UNREACHABLE'));
{
  const sub = computeTrajectory({ bullet: { bc: 0.12, massG: 2.6 }, muzzleVelocityMs: 330, sightHeightMm: 40,
    zero: { distanceM: 50 }, range: { stepM: 25, maxM: 300 } });
  check('.22 LR podzvuková: konečné hodnoty', allFinite(sub) === null, `300 m: ${f(sub.rows.at(-1).elevation.mrad, 2)} mrad`);
  const ext = computeTrajectory({ ...R308R, atmosphere: { temperatureC: 60, humidityPct: 100, pressureHpa: 300 }, range: { stepM: 500, maxM: 5000 } });
  check('extrém 60 °C / 100 % / 300 hPa do 5 km: konečné', allFinite(ext) === null, `${ext.rows.length} riadkov, ${ext.warnings.length} varovaní`);
  const short = computeTrajectory({ ...R308R, muzzleVelocityMs: 120, zero: { distanceM: 25 }, range: { stepM: 500, maxM: 5000 } });
  check('nedolet → skrátená tabuľka + varovanie, bez NaN', allFinite(short) === null && short.warnings.some((w) => w.includes('nedoletela')) && short.rows.length < 11,
    short.warnings.find((w) => w.includes('nedoletela')));
  check('riadok 0 m: korekcie 0, pokles = −HOB', sub.rows[0].elevation.mrad === 0 && near(sub.rows[0].dropM, -0.04, 1e-12));
}
check('deterministické: dva behy identické', JSON.stringify(computeTrajectory(R308)) === JSON.stringify(computeTrajectory(R308)));

console.log('--- Doplnkové prípady: odpor ---');
{
  const noOvershoot = (model) => {
    const t = DRAG_TABLES[model];
    for (let i = 0; i < 4000; i++) {
      const m = i / 800;
      const j = t.findIndex((p) => p[0] > m) - 1;
      if (j < 0) continue;
      const c = dragCoefficient(model, m);
      if (c < Math.min(t[j][1], t[j + 1][1]) - 1e-12 || c > Math.max(t[j][1], t[j + 1][1]) + 1e-12) return false;
    }
    return true;
  };
  check('PCHIP bez prekmitov (G1)', noOvershoot('G1'));
  check('clamp nad Mach 5 (G1, G7) = posledný bod', dragCoefficient('G1', 7) === DRAG_TABLES.G1.at(-1)[1] && dragCoefficient('G7', 100) === DRAG_TABLES.G7.at(-1)[1]);
  check('Mach 0 = prvý bod tabuľky', dragCoefficient('G1', 0) === DRAG_TABLES.G1[0][1] && dragCoefficient('g7', 0) === DRAG_TABLES.G7[0][1]);
  check('G7 < G1 pri Mach 2 (štíhlejšia referenčná strela)', dragCoefficient('G7', 2) < dragCoefficient('G1', 2));
  check('neznámy model / záporný Mach / NaN → BallisticsError',
    throwsCode(() => dragCoefficient('G9', 1)) && throwsCode(() => dragCoefficient('G1', -0.1)) && throwsCode(() => dragCoefficient('G1', NaN)));
}

console.log('--- Doplnkové prípady: atmosféra ---');
{
  check('Tetens e_s(0 °C) ≈ 6,11 hPa, rastie s teplotou', near(saturationVaporPressure(0), 6.11, 0.02) && saturationVaporPressure(30) > saturationVaporPressure(10));
  check('QNH na 0 m = tlak stanice', near(qnhToStationPressure(1000, 0), 1000, 1e-9));
  check('QNH vyššie → nižší tlak stanice', qnhToStationPressure(1013.25, 2000) < qnhToStationPressure(1013.25, 1000));
  check('vysoko (QNH, 2000 m) → nižšia hustota ako ISA', atmosphere({ pressureType: 'qnh', pressureHpa: 1013.25, altitudeM: 2000 }).densityKgM3 < isa.densityKgM3);
  check('teplo → nižšia hustota, vyššia rýchlosť zvuku', atmosphere({ temperatureC: 35 }).densityKgM3 < isa.densityKgM3 && atmosphere({ temperatureC: 35 }).speedOfSoundMs > isa.speedOfSoundMs);
  check('neplatný typ tlaku / tlak 1300 hPa / vlhkosť 120 % → chyba',
    throwsCode(() => atmosphere({ pressureType: 'xyz' })) && throwsCode(() => atmosphere({ pressureHpa: 1300 })) && throwsCode(() => atmosphere({ humidityPct: 120 })));
}

console.log('--- Doplnkové prípady: vietor ---');
{
  const w6 = windComponents({ speedMs: 5, clock: 6 });
  check('6 h = zadný vietor (head −5, vektor po smere letu)', near(w6.headMs, -5, 1e-12) && w6.crossMs === 0 && w6.vector.x > 0);
  const w9 = windComponents({ speedMs: 4, clock: 9 });
  check('9 h: vektor tlačí doprava (z > 0), 3 h doľava (z < 0)', w9.vector.z > 0 && windComponents({ speedMs: 4, clock: 3 }).vector.z < 0);
  check('12 h ≡ 0°', windComponents({ speedMs: 5, clock: 12 }).directionDeg === 0);
  check('bezvetrie → nulové zložky', (() => { const w = windComponents({ speedMs: 0, clock: 3 }); return w.crossMs === 0 && w.headMs === 0; })());
  const left = computeTrajectory({ ...R308, wind: { speedMs: 5, clock: 9 }, distances: [500] }).rows[0];
  const right = computeTrajectory({ ...R308, wind: { speedMs: 5, clock: 3 }, distances: [500] }).rows[0];
  check('vietor 9 h → snos vpravo, 3 h → vľavo, symetricky', left.windDriftM > 0 && right.windDriftM < 0 && near(left.windDriftM, -right.windDriftM, 1e-9),
    `${f(left.windDriftM * 100, 2)} / ${f(right.windDriftM * 100, 2)} cm`);
  check('záporná rýchlosť vetra → chyba', throwsCode(() => windComponents({ speedMs: -1 })));
}

console.log('--- Doplnkové prípady: stabilita ---');
{
  check('stabilityStatus: 0,9 / 1,2 / 1,5 / 2,5', stabilityStatus(0.9) === 'unstable' && stabilityStatus(1.2) === 'marginal' && stabilityStatus(1.5) === 'stable' && stabilityStatus(2.5) === 'stable');
  const base = { massG: 11.34, diameterMm: 7.823, lengthMm: 31.5, velocityMs: 792.48 };
  check('rýchlejšie stúpanie → vyššie Sg', gyroscopicStability({ ...base, twistMm: 203.2 }) > gyroscopicStability({ ...base, twistMm: 304.8 }));
  check('riedky vzduch (800 hPa) → vyššie Sg', gyroscopicStability({ ...base, twistMm: 254, pressureHpa: 800 }) > gyroscopicStability({ ...base, twistMm: 254 }));
  check('neplatné stúpanie (10 mm) → chyba', throwsCode(() => gyroscopicStability({ ...base, twistMm: 10 })));
  check('spin drift: LH = −RH, t = 0 → 0', spinDrift(2, 1.3, 'LH') === -spinDrift(2, 1.3, 'RH') && spinDrift(2, 0) === 0);
}

console.log('--- Doplnkové prípady: uhly a mieridlá ---');
{
  check('1 MOA = 1,0472 IPHY (rozdiel ≈ 4,7 %)', near(convertAngle(1, 'moa', 'iphy'), 1.04720, 1e-5), f(convertAngle(1, 'moa', 'iphy'), 5));
  check('10 cm @ 100 m: 3,4377 MOA vs 3,6000 IPHY', near(offsetToAngle(0.1, 100, 'moa'), 3.43775, 1e-4) && near(offsetToAngle(0.1, 100, 'iphy'), 3.59999, 1e-4));
  check('angleToOffset ↔ offsetToAngle (MOA)', near(offsetToAngle(angleToOffset(2.5, 300, 'moa'), 300, 'moa'), 2.5, 1e-9));
  check('MOA → MRAD → MOA bez straty', near(convertAngle(convertAngle(7.3, 'moa', 'mrad'), 'mrad', 'moa'), 7.3, 1e-12));
  check('1 MOA vs 1 IPHY na zámernej 1000 mm: 0,29 / 0,28 mm', angleToSightShiftMm(1, 'moa', 1000) === 0.29 && angleToSightShiftMm(1, 'iphy', 1000) === 0.28);
  check('posun −2 cm @ 50 m na 400 mm = −0,16 mm', sightShiftMm(-0.02, 50, 400) === -0.16);
  check('neznáma uhlová jednotka → chyba', throwsCode(() => convertAngle(1, 'grad', 'mrad')));
}

console.log('--- Doplnkové prípady: nastrelenie a dráha ---');
{
  const z = solveZero(R308);
  const t = computeTrajectory(R308);
  check('solveZero = uhol z computeTrajectory', near(z.angleRad, t.zero.angleRad, 1e-12) && z.angleRad > 0, `${f(z.angle.mrad, 4)} mrad`);
  check('solveZero: vyššie HOB → väčší uhol', solveZero({ ...R308, sightHeightMm: 70 }).angleRad > z.angleRad);
  const za = computeTrajectory({ ...R308, distances: [600], zero: { distanceM: 100, atmosphere: { temperatureC: -10, pressureHpa: 1030 } } });
  const zs = computeTrajectory({ ...R308, distances: [600], zero: { distanceM: 100 } });
  const zsame = computeTrajectory({ ...R308, distances: [600], zero: { distanceM: 100, atmosphere: {} } });
  check('Zero Atmosphere iná ako aktuálna → iný uhol nastrelenia', !near(za.zero.angleRad, zs.zero.angleRad, 1e-7), `${f(za.zero.angle.mrad, 4)} vs ${f(zs.zero.angle.mrad, 4)} mrad`);
  check('Zero Atmosphere = aktuálna → rovnaký výsledok', near(zsame.rows[0].dropM, zs.rows[0].dropM, 1e-12));
  const ts = { ...R308, velocityTempSensitivity: 2, atmosphere: { temperatureC: 25 }, zero: { distanceM: 100, atmosphere: { temperatureC: 25 } } };
  check('v0: ref. teplota = teplota prachu → bez korekcie', near(computeTrajectory({ ...ts, velocityTempRefC: 25 }).muzzleVelocityMs, 792.48, 1e-9));
  check('v0: ref. 15 °C, prach 25 °C, 2 m/s/°C → +20 m/s', near(computeTrajectory({ ...ts, velocityTempRefC: 15 }).muzzleVelocityMs, 812.48, 1e-9));
  check('v0: záporná citlivosť → nižšia v0 v teple', computeTrajectory({ ...ts, velocityTempSensitivity: -1, velocityTempRefC: 15 }).muzzleVelocityMs < 792.48);
  const south = computeTrajectory({ ...R308, distances: [1000], coriolis: { enabled: true, latitudeDeg: -48, azimuthDeg: 0 } }).rows[0];
  const eq = computeTrajectory({ ...R308, distances: [1000], coriolis: { enabled: true, latitudeDeg: 0, azimuthDeg: 0 } }).rows[0];
  // Na rovníku pri streľbe na sever ostáva len malý bočný posun od vertikálnej zložky rýchlosti (Ω × v_y).
  check('Coriolis: južná pologuľa → vľavo, rovník na sever → < 5 % južnej hodnoty', south.coriolisHorizontalM < 0 && Math.abs(eq.coriolisHorizontalM) < 0.05 * Math.abs(south.coriolisHorizontalM),
    `${f(south.coriolisHorizontalM * 100, 2)} / ${f(eq.coriolisHorizontalM * 100, 4)} cm`);
  check('Coriolis vypnutý → nulové stĺpce', (() => { const r = computeTrajectory({ ...R308, distances: [1000] }).rows[0]; return r.coriolisHorizontalM === 0 && r.coriolisVerticalM === 0; })());
  const sDn = computeTrajectory({ ...R308, distances: [500], inclineDeg: -20 }).rows[0];
  const sUp = computeTrajectory({ ...R308, distances: [500], inclineDeg: 20 }).rows[0];
  const sFlat = computeTrajectory({ ...R308, distances: [500] }).rows[0];
  check('sklon ±20°: menšia korekcia ako v rovine', sDn.elevation.mrad < sFlat.elevation.mrad && sUp.elevation.mrad < sFlat.elevation.mrad);
  for (const [lbl, bad] of [
    ['v0 = Infinity', { muzzleVelocityMs: Infinity }],
    ['BC = Infinity', { bullet: { ...R308.bullet, bc: Infinity } }],
    ['BC = 0', { bullet: { ...R308.bullet, bc: 0 } }],
    ['HOB = NaN', { sightHeightMm: NaN }],
    ['vzdialenosť NaN', { distances: [100, NaN] }],
    ['neznámy model G5', { bullet: { ...R308.bullet, dragModel: 'G5' } }],
    ['zero 0 m', { zero: { distanceM: 0 } }],
    ['teplotná citlivosť 50', { velocityTempSensitivity: 50 }],
    ['ref. teplota 100 °C', { velocityTempRefC: 100 }]
  ]) check(`neplatný vstup (${lbl}) → BallisticsError`, throwsCode(() => computeTrajectory({ ...R308, ...bad })));
  const big = computeTrajectory({ ...R308R, wind: { speedMs: 15, clock: 2 }, inclineDeg: 45, spinDrift: true, coriolis: { enabled: true, latitudeDeg: 70, azimuthDeg: 135 }, range: { stepM: 100, maxM: 1500 } });
  check('všetko zapnuté do 1500 m: žiadne NaN/Infinity', allFinite(big) === null, `${big.rows.length} riadkov`);
}

console.log('--- Doplnkové prípady: PBR a truing ---');
{
  const p8 = pointBlankRange(R308, 8);
  const p4 = pointBlankRange(R308, 4);
  check('PBR: väčšia tolerancia → dlhšia zóna a ďalší GEE', p8.endM > p4.endM && p8.farZeroM > p4.farZeroM, `${f(p4.endM, 0)} → ${f(p8.endM, 0)} m`);
  const pHigh = pointBlankRange({ ...R308, sightHeightMm: 80 }, 4);
  check('PBR: HOB 80 mm > tolerancia 4 cm → zóna začína ďalej', pHigh.startM > p4.startM && allFinite(pHigh) === null, `${f(p4.startM, 1)} → ${f(pHigh.startM, 1)} m`);
  check('PBR: tolerancia 0 / NaN → chyba', throwsCode(() => pointBlankRange(R308, 0)) && throwsCode(() => pointBlankRange(R308, NaN)));
  const truthDrop = computeTrajectory({ ...R308, bullet: { ...R308.bullet, bc: 0.23 }, distances: [700] }).rows[0].dropM;
  const tb = trueBallisticCoefficient(R308, { distanceM: 700, observedDropM: truthDrop });
  check('BC cez pokles: 0,243 → spätne 0,230', near(tb.bc, 0.23, 1e-5) && !tb.lowSensitivity, f(tb.bc, 6));
  const tvC = computeTrajectory({ ...R308, muzzleVelocityMs: 770, distances: [600] }).rows[0];
  const tv = trueMuzzleVelocity(R308, { distanceM: 600, observedCorrection: { value: tvC.elevation.moa, unit: 'moa' } });
  check('v0 cez korekciu v MOA: 792,48 → spätne 770', near(tv.muzzleVelocityMs, 770, 0.01), f(tv.muzzleVelocityMs, 3));
  check('meranie blízko nastrelenia → lowSensitivity', trueMuzzleVelocity(R308, { distanceM: 150, observedDropM: -0.02 }).lowSensitivity === true);
  check('truing bez merania → chyba', throwsCode(() => trueMuzzleVelocity(R308, { distanceM: 500 })) && throwsCode(() => trueBallisticCoefficient(R308, null)));
}

console.log(`\n${pass} PASS, ${fail} FAIL`);
if (fail) process.exitCode = 1;
