/* Overovací test modulu presets.js – spustenie: node tests/presets.test.mjs */
import assert from 'node:assert/strict';
import P, {
  PRESETS, getPreset, isLocked, recommendDragModel, resolveProfile, estimateVelocityForBarrel,
  toBallisticsInput, convert, getUnits, toDisplay, fromDisplay, PROFILE_FIELDS
} from '../presets.js';
import { computeTrajectory, gyroscopicStability } from '../ballistics.js';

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
function hasBadNumber(o) {
  if (typeof o === 'number') return !Number.isFinite(o);
  if (o && typeof o === 'object') return Object.values(o).some(hasBadNumber);
  return false;
}

console.log('--- Šablóny ---');
check('presne 3 šablóny A/B/C', PRESETS.length === 3 && PRESETS.map((p) => p.id).join('') === 'ABC');
check('všetky NOMINAL_OVERIT + poznámka + ref. hlaveň', PRESETS.every((p) => p.status === 'NOMINAL_OVERIT' && p.note.length > 20 && p.barrel.lengthMm > 0));
check('zamknuté (deep freeze)', PRESETS.every(isLocked) && Object.isFrozen(PRESETS[0].bullet) && Object.isFrozen(PRESETS[0].barrel.twistOptionsMm));
try { 'use strict'; PRESETS[0].bullet.bc = 1; } catch { /* strict mode hodí chybu */ }
check('zápis do šablóny nič nezmení', PRESETS[0].bullet.bc === 0.218);
const [A, B, C] = PRESETS;
check('A: .308/168 HPBT, G7, RH, 610 mm, 1:10/1:12, 0,1 MRAD, 100 m',
  A.bullet.dragModel === 'G7' && A.barrel.lengthMm === 610 && A.barrel.twistOptionsMm.join() === '254,304.8' && A.sight.clickValue === 0.1 && A.sight.clickUnit === 'MRAD' && A.zero.distanceM === 100);
check('B: .223/55 FMJ, G1, RH, 406 mm, 1:8/1:9, 50 m',
  B.bullet.dragModel === 'G1' && B.barrel.lengthMm === 406 && B.barrel.twistOptionsMm.join() === '203.2,228.6' && B.zero.distanceM === 50);
check('C: 9×19/124 FMJ, G1, 114 mm, 1:10, 1 MOA, zámerná 155 mm, 15/25 m',
  C.bullet.dragModel === 'G1' && C.barrel.lengthMm === 114 && C.barrel.twistMm === 254 && C.sight.clickValue === 1 && C.sight.sightRadiusMm === 155 && C.zero.distanceOptionsM.join() === '15,25');
check('getPreset je case-insensitive, neznáme → null', getPreset('b') === B && getPreset('X') === null);

console.log('--- Šablóny prechádzajú balistikou (realistické hodnoty) ---');
for (const p of PRESETS) {
  const r = computeTrajectory(toBallisticsInput(p, { range: { stepM: p.zero.distanceM, maxM: p.zero.distanceM * 4 } }));
  const sg = r.stability.sg;
  const z = r.rows.find((x) => x.distanceM === p.zero.distanceM);
  check(`${p.id}: nastrelenie sedí, Sg ≥ 1,5, bez varovaní`, near(z.dropM, 0, 1e-5) && sg >= 1.5 && r.warnings.length === 0,
    `Sg ${sg.toFixed(2)}, ${r.rows.at(-1).distanceM} m: ${r.rows.at(-1).elevation.mrad.toFixed(2)} mrad, ${r.rows.at(-1).velocityMs.toFixed(0)} m/s`);
}
const sg12 = gyroscopicStability({ massG: convert(168, 'gr', 'g'), diameterMm: 7.823, lengthMm: 30.9, twistMm: 304.8, velocityMs: 808 });
check('A s 1:12" je tiež stabilná (Sg ≥ 1,3)', sg12 >= 1.3, `Sg ${sg12.toFixed(2)}`);

console.log('--- Odporúčač tvaru ---');
const g7 = ['HPBT', 'BTHP', 'otm', 'VLD', 'Boat-Tail', 'Plastová špička', 'plastova spicka'];
const g1 = ['FMJ', 'FMJ-RN', 'SP', 'JHP', 'LRN', 'Iný', 'iny', 'nezmysel', '', null];
check('G7 tvary', g7.every((s) => recommendDragModel(s).dragModel === 'G7'), g7.map((s) => recommendDragModel(s).shape).join(','));
check('G1 tvary + neznámy → Iný/G1', g1.every((s) => recommendDragModel(s).dragModel === 'G1') && recommendDragModel('nezmysel').shape === 'OTHER');

console.log('--- resolveProfile (fallback) ---');
{
  const r = resolveProfile({}, 'A');
  check('prázdny vstup → všetko NOMINAL_FALLBACK, hodnoty zo šablóny',
    PROFILE_FIELDS.every((f) => r.origin[f] === 'NOMINAL_FALLBACK') && r.profile.bullet.bc === 0.218 && r.profile.status === 'NOMINAL_OVERIT');
  const u = resolveProfile({ bullet: { bc: '0,225', massGr: '' }, muzzleVelocityMs: 795, barrel: { twistMm: '   ' }, zero: { offsetCm: '4' } }, 'A');
  check('čiastočný vstup: USER len pre vyplnené (aj „0,225“)', u.origin['bullet.bc'] === 'USER' && u.profile.bullet.bc === 0.225
    && u.origin['bullet.massGr'] === 'NOMINAL_FALLBACK' && u.profile.bullet.massGr === 168
    && u.origin['barrel.twistMm'] === 'NOMINAL_FALLBACK' && u.profile.zero.offsetCm === 4 && u.profile.status === 'CUSTOM');
  const bad = resolveProfile({ bullet: { bc: NaN, diameterMm: Infinity, lengthMm: -5, dragModel: 'G9' }, muzzleVelocityMs: 'abc', sight: { clickUnit: 'xyz' } }, 'B');
  check('neplatné hodnoty → fallback + varovania, žiadne NaN', !hasBadNumber(bad) && bad.profile.bullet.bc === 0.243
    && bad.profile.muzzleVelocityMs === 930 && bad.origin['bullet.dragModel'] === 'NOMINAL_FALLBACK' && bad.warnings.length === 6, `${bad.warnings.length} varovaní`);
  let threw = false;
  let results = [];
  try {
    results = [resolveProfile(null, null), resolveProfile(undefined, 'Z'), resolveProfile('text', 42), resolveProfile([], {}), resolveProfile({ bullet: 5, barrel: null }, { id: 'C' })];
  } catch { threw = true; }
  check('nezmyselné argumenty → nikdy výnimka ani NaN', !threw && results.every((r) => !hasBadNumber(r) && r.profile.bullet.bc > 0),
    results[1]?.warnings[0]);
  check('C fallback zachová zámernú 155 mm, A má null', resolveProfile({}, 'C').profile.sight.sightRadiusMm === 155 && resolveProfile({}, 'A').profile.sight.sightRadiusMm === null);
  const shape = resolveProfile({ bullet: { shape: 'VLD' } }, 'B');
  check('zmena tvaru nemení krivku/BC, len upozorní', shape.profile.bullet.dragModel === 'G1' && shape.dragModelRecommendation.dragModel === 'G7' && shape.warnings.some((w) => w.includes('G7')));
  check('výsledok je zamknutý', Object.isFrozen(u.profile.bullet));
  const viaResolved = computeTrajectory(toBallisticsInput(u, { distances: [100, 300] }));
  check('resolved profil → ballistics (+4 cm na 100 m)', near(viaResolved.rows[0].dropM, 0.04, 1e-5));
}

console.log('--- Odhad v0 podľa dĺžky hlavne ---');
{
  const off = resolveProfile({ barrel: { lengthMm: 508 } }, 'A');
  check('predvolene vypnutý', off.profile.muzzleVelocityMs === 808 && !off.velocityEstimate.applied);
  const on = resolveProfile({ barrel: { lengthMm: 508 } }, 'A', { estimateBarrelVelocity: true });
  check('zapnutý: 24" → 20" ≈ −30 m/s', on.profile.muzzleVelocityMs === 777.4 && on.origin.muzzleVelocityMs === 'NOMINAL_FALLBACK', `${on.profile.muzzleVelocityMs} m/s`);
  const user = resolveProfile({ barrel: { lengthMm: 508 }, muzzleVelocityMs: 800 }, 'A', { estimateBarrelVelocity: true });
  check('vlastné v0 → odhad sa nepoužije', user.profile.muzzleVelocityMs === 800 && !user.velocityEstimate.applied);
  const ext = estimateVelocityForBarrel('C', 1000, { enabled: true });
  check('extrémna dĺžka → obmedzená na 150 %', ext.clamped && ext.barrelMm === 171 && Number.isFinite(ext.toMs), `${ext.toMs} m/s`);
}

console.log('--- Jednotky ---');
check('168 gr = 10,886 g', near(convert(168, 'gr', 'g'), 10.8862, 1e-4));
check('2650 fps = 807,72 m/s', near(convert(2650, 'fps', 'm/s'), 807.72, 1e-9));
check('100 yd = 91,44 m', near(convert(100, 'yd', 'm'), 91.44, 1e-12));
check('1013,25 hPa = 29,921 inHg', near(convert(1013.25, 'hPa', 'inHg'), 29.921, 1e-3));
check('15 °C = 59 °F, −40 °C = −40 °F', near(convert(15, '°C', '°F'), 59, 1e-12) && near(convert(-40, 'C', 'F'), -40, 1e-12));
check('10 m/s = 36 km/h = 22,369 mph', near(convert(10, 'm/s', 'km/h'), 36, 1e-12) && near(convert(10, 'm/s', 'mph'), 22.3694, 1e-4));
check('1000 J = 737,56 ft·lbf', near(convert(1000, 'J', 'ft-lbf'), 737.562, 1e-3));
check('reťazec s čiarkou „1,5“ in → 38,1 mm', near(convert('1,5', 'in', 'mm'), 38.1, 1e-12));
let errs = 0;
for (const f of [() => convert(1, 'm', 'kg'), () => convert(NaN, 'm', 'cm'), () => convert(1, 'parsec', 'm')]) { try { f(); } catch { errs++; } }
check('nekompatibilné/neplatné → výnimka (nie NaN)', errs === 3);
const sk = getUnits();
check('SK Hybrid predvolené', sk.distance === 'm' && sk.offset === 'cm' && sk.mass === 'gr' && sk.velocity === 'm/s' && sk.energy === 'J' && sk.temperature === '°C' && sk.pressure === 'hPa' && sk.windSpeed === 'm/s');
const skT = getUnits('SK Hybrid', { offset: 'mm', mass: 'g', velocity: 'fps', windSpeed: 'km/h', distance: 'yd' });
check('SK Hybrid prepínače (yd ignorované)', skT.offset === 'mm' && skT.mass === 'g' && skT.velocity === 'fps' && skT.windSpeed === 'km/h' && skT.distance === 'm');
const imp = getUnits('IMPERIAL');
check('Imperiálne', ['yd', 'in', 'fps', 'gr', '°F', 'inHg', 'mph'].every((u) => Object.values(imp).includes(u)));
check('Metrické', getUnits('metric').mass === 'g' && getUnits('metric').distance === 'm');
check('toDisplay: 0,0381 m pokles → 3,81 cm / 1,5 in', near(toDisplay(0.0381, 'offset').value, 3.81, 1e-12) && near(toDisplay(0.0381, 'offset', 'IMPERIAL').value, 1.5, 1e-12));
check('fromDisplay: 300 yd → 274,32 m; 68 °F → 20 °C', near(fromDisplay(300, 'distance', imp), 274.32, 1e-9) && near(fromDisplay(68, 'temperature', 'IMPERIAL'), 20, 1e-12));
check('fromDisplay(toDisplay(x)) = x', [1, 2.5, 853.3].every((x) => near(fromDisplay(toDisplay(x, 'velocity', skT).value, 'velocity', skT), x, 1e-9)));
check('default export obsahuje API', typeof P.resolveProfile === 'function' && typeof P.convert === 'function');

console.log('--- Doplnkové prípady: šablóny ---');
{
  const deepFrozen = (o) => !o || typeof o !== 'object' || (Object.isFrozen(o) && Object.values(o).every(deepFrozen));
  check('PRESETS aj všetky vnorené objekty sú zmrazené', Object.isFrozen(PRESETS) && PRESETS.every(deepFrozen));
  let added = false;
  try { PRESETS.push({ id: 'D' }); added = true; } catch { /* zmrazené pole */ }
  check('do PRESETS nejde pridať šablónu', !added && PRESETS.length === 3);
  check('isLocked: kópia šablóny ani null nie sú zamknuté', !isLocked({ ...A }) && !isLocked(JSON.parse(JSON.stringify(A))) && !isLocked(null) && !isLocked(undefined));
  check('getPreset: malé písmená', getPreset('a') === A && getPreset('c') === C);
  check('getPreset(null/42/{}) → null', getPreset(null) === null && getPreset(42) === null && getPreset({}) === null);
  check('verify zoznamy obsahujú bc a v0', PRESETS.every((p) => p.verify.includes('bullet.bc') && p.verify.includes('muzzleVelocityMs')));
}

console.log('--- Doplnkové prípady: odporúčač tvaru ---');
{
  check('diakritika a veľkosť písmen: „PLASTOVÁ ŠPIČKA“, „boat tail“', recommendDragModel('PLASTOVÁ ŠPIČKA').dragModel === 'G7' && recommendDragModel('boat tail').dragModel === 'G7');
  check('medzery okolo: „  fmj  “ → G1/FMJ', recommendDragModel('  fmj  ').shape === 'FMJ');
  check('neznámy tvar → OTHER/G1 + príznak', (() => { const r = recommendDragModel('xyz123'); return r.shape === 'OTHER' && r.dragModel === 'G1'; })());
  check('nečakané typy (číslo, objekt) → bez výnimky', recommendDragModel(42).dragModel === 'G1' && recommendDragModel({}).dragModel === 'G1');
}

console.log('--- Doplnkové prípady: resolveProfile ---');
{
  const empty = resolveProfile({ bullet: { bc: '', massGr: null, lengthMm: undefined }, muzzleVelocityMs: '  ' }, 'B');
  check('prázdne polia → NOMINAL_FALLBACK bez varovaní', empty.origin['bullet.bc'] === 'NOMINAL_FALLBACK' && empty.origin.muzzleVelocityMs === 'NOMINAL_FALLBACK' && empty.warnings.length === 0);
  const inv = resolveProfile({ bullet: { bc: -1 }, muzzleVelocityMs: 50000 }, 'B');
  check('neplatné (mimo rozsahu) → NOMINAL_FALLBACK + varovanie pre každé pole', inv.origin['bullet.bc'] === 'NOMINAL_FALLBACK' && inv.origin.muzzleVelocityMs === 'NOMINAL_FALLBACK' && inv.warnings.length === 2, inv.warnings.join(' | '));
  const ok = resolveProfile({ bullet: { bc: 0.25, dragModel: 'g7' }, sight: { clickUnit: 'moa', clickValue: '0,25' } }, 'A');
  check('platné hodnoty → USER (aj malé písmená, čiarka)', ok.origin['bullet.bc'] === 'USER' && ok.profile.bullet.dragModel === 'G7' && ok.profile.sight.clickUnit === 'MOA' && ok.profile.sight.clickValue === 0.25);
  check('vstup sa nemení (nemutuje)', (() => { const inp = { bullet: { bc: '0,3' } }; resolveProfile(inp, 'A'); return inp.bullet.bc === '0,3'; })());
  check('rodič podľa ID určuje nominály', resolveProfile({}, 'C').profile.muzzleVelocityMs === 345 && resolveProfile({}, 'b').profile.muzzleVelocityMs === 930);
}

console.log('--- Doplnkové prípady: odhad v0 podľa hlavne ---');
{
  const def = estimateVelocityForBarrel('A', 508);
  check('estimateVelocityForBarrel: predvolene vypnutý', !def.applied && def.toMs === 808);
  const userFirst = estimateVelocityForBarrel('A', 508, { enabled: true, userV0: 790 });
  check('vlastné v0 má prednosť', !userFirst.applied && userFirst.toMs === 790);
  const low = estimateVelocityForBarrel('A', 100, { enabled: true });
  check('clamp dole na 50 % (305 mm)', low.clamped && low.barrelMm === 305 && low.toMs === Math.round((808 + 0.30 * (305 - 610)) * 10) / 10, `${low.barrelMm} mm, ${low.toMs} m/s`);
  const hi = estimateVelocityForBarrel('A', 1400, { enabled: true });
  check('clamp hore na 150 % (915 mm)', hi.clamped && hi.barrelMm === 915, `${hi.toMs} m/s`);
  const same = estimateVelocityForBarrel('B', 406, { enabled: true });
  check('ref. dĺžka → bez zmeny', !same.applied && same.toMs === 930);
  check('neplatná dĺžka → nominálne v0', estimateVelocityForBarrel('A', 'abc', { enabled: true }).toMs === 808);
}

console.log('--- Doplnkové prípady: toBallisticsInput ---');
{
  const inp = toBallisticsInput(A, { distances: [100], zero: { atmosphere: { temperatureC: 5 } } });
  check('gr → g, HOB, stúpanie, smer', near(inp.bullet.massG, 10.886, 1e-3) && inp.sightHeightMm === 45 && inp.twistMm === 254 && inp.twistDirection === 'RH');
  check('zero zlúčené (vzdialenosť zo šablóny + atmosféra z extra)', inp.zero.distanceM === 100 && inp.zero.offsetCm === 0 && inp.zero.atmosphere.temperatureC === 5);
  check('C posiela zámernú, A nie', toBallisticsInput(C).sightRadiusMm === 155 && !('sightRadiusMm' in toBallisticsInput(A)));
  check('neplatný profil → šablóna A', toBallisticsInput(null).muzzleVelocityMs === 808);
  const viaResolved = toBallisticsInput(resolveProfile({ muzzleVelocityMs: 800 }, 'A'));
  check('prijme aj výsledok resolveProfile', viaResolved.muzzleVelocityMs === 800);
}

console.log('--- Doplnkové prípady: jednotky ---');
{
  check('convert: identita a aliasy (C/°C, ft-lbf/ft·lbf)', convert(12, 'm', 'm') === 12 && near(convert(0, 'C', '°F'), 32, 1e-12) && near(convert(1, 'ft-lbf', 'J'), convert(1, 'ft·lbf', 'J'), 1e-12));
  check('convert: K ↔ °C', near(convert(0, '°C', 'K'), 273.15, 1e-9));
  check('getUnits: neznámy profil → SK Hybrid', getUnits('XYZ').distance === 'm' && getUnits('XYZ').mass === 'gr');
  check('getUnits: výsledok je zmrazený', Object.isFrozen(getUnits('METRIC')));
  check('toDisplay: 20 °C → 68 °F, 1013,25 hPa → 29,92 inHg', near(toDisplay(20, 'temperature', 'IMPERIAL').value, 68, 1e-9) && near(toDisplay(1013.25, 'pressure', 'IMPERIAL').value, 29.921, 1e-3));
  check('toDisplay vracia aj jednotku', toDisplay(100, 'distance', 'IMPERIAL').unit === 'yd' && toDisplay(5, 'windSpeed', 'IMPERIAL').unit === 'mph');
  let thrown = 0;
  for (const fn of [() => toDisplay(1, 'nic'), () => fromDisplay(1, 'nic')]) { try { fn(); } catch { thrown++; } }
  check('neznáma veličina → výnimka', thrown === 2);
  check('fromDisplay pri SK Hybrid = identita (m/s)', fromDisplay(808, 'velocity') === 808);
}

console.log(`\n${pass} PASS, ${fail} FAIL`);
if (fail) process.exitCode = 1;
