/* Balistiqs – prednastavené profily, odporúčač tvaru strely, fallback logika a jednotky.
   Čistý ES6 modul bez prístupu k DOM a bez fyziky (tú rieši ballistics.js).

   Uložené hodnoty profilov sú v „modelových“ jednotkách:
     hmotnosť strely v gr (strely sa tak predávajú), dĺžky v mm, rýchlosť v m/s,
     vzdialenosť nastrelenia v m, odchýlka nastrelenia v cm.
   toBallisticsInput() ich prevedie na vstup pre ballistics.computeTrajectory(). */

export const PRESET_STATUS = 'NOMINAL_OVERIT';
export const ORIGIN_USER = 'USER';
export const ORIGIN_FALLBACK = 'NOMINAL_FALLBACK';

const NOMINAL_NOTE = 'Nominálne údaje – nutné overiť podľa výrobcu streliva alebo vlastného merania (chronograf, skutočný pokles).';

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze(o[k]);
  }
  return o;
}

// ---------------------------------------------------------------------------
// 1. Zamknuté východiskové šablóny (presne 3)
// ---------------------------------------------------------------------------
const PRESET_LIST = [
  {
    id: 'A',
    name: 'Profil A: .308 Win – 168 gr HPBT',
    status: PRESET_STATUS,
    locked: true,
    note: NOMINAL_NOTE,
    rangeClass: 'long',
    cartridge: '.308 Win',
    bullet: {
      name: '168 gr HPBT',
      shape: 'HPBT',
      dragModel: 'G7',
      bc: 0.218,            // G7 (lb/in²); G1 ekvivalent ≈ 0,462
      massGr: 168,
      diameterMm: 7.823,    // 0,308"
      lengthMm: 30.9        // ≈ 1,215"
    },
    barrel: {
      lengthMm: 610,        // ref. hlaveň 24"
      twistMm: 254,         // 1:10"
      twistOptionsMm: [254, 304.8], // 1:10" / 1:12"
      twistDirection: 'RH'
    },
    muzzleVelocityMs: 808,  // ≈ 2650 fps z 24"
    velocityPerMmMs: 0.30,  // hrubý odhad ≈ 25 fps / 1"
    sight: { type: 'scope', clickUnit: 'MRAD', clickValue: 0.1, heightMm: 45, sightRadiusMm: null },
    zero: { distanceM: 100, distanceOptionsM: [100], offsetCm: 0 },
    verify: ['bullet.bc', 'bullet.lengthMm', 'muzzleVelocityMs', 'velocityPerMmMs', 'sight.heightMm']
  },
  {
    id: 'B',
    name: 'Profil B: .223 Rem – 55 gr FMJ',
    status: PRESET_STATUS,
    locked: true,
    note: NOMINAL_NOTE,
    rangeClass: 'medium',
    cartridge: '.223 Rem',
    bullet: {
      name: '55 gr FMJ',
      shape: 'FMJ',
      dragModel: 'G1',
      bc: 0.243,            // G1 (lb/in²)
      massGr: 55,
      diameterMm: 5.69,     // 0,224"
      lengthMm: 18.8        // ≈ 0,74"
    },
    barrel: {
      lengthMm: 406,        // ref. hlaveň 16"
      twistMm: 228.6,       // 1:9"
      twistOptionsMm: [203.2, 228.6], // 1:8" / 1:9"
      twistDirection: 'RH'
    },
    muzzleVelocityMs: 930,  // ≈ 3050 fps zo 16"
    velocityPerMmMs: 0.42,  // hrubý odhad ≈ 35 fps / 1"
    sight: { type: 'red_dot_or_lpvo', clickUnit: 'MOA', clickValue: 0.5, heightMm: 65, sightRadiusMm: null },
    zero: { distanceM: 50, distanceOptionsM: [50], offsetCm: 0 },
    verify: ['bullet.bc', 'bullet.lengthMm', 'muzzleVelocityMs', 'velocityPerMmMs', 'sight.heightMm', 'sight.clickUnit', 'sight.clickValue']
  },
  {
    id: 'C',
    name: 'Profil C: 9×19 mm – 124 gr FMJ',
    status: PRESET_STATUS,
    locked: true,
    note: NOMINAL_NOTE,
    rangeClass: 'short',
    cartridge: '9×19 mm',
    bullet: {
      name: '124 gr FMJ',
      shape: 'FMJ',
      dragModel: 'G1',
      bc: 0.150,            // G1 (lb/in²)
      massGr: 124,
      diameterMm: 9.02,     // 0,355"
      lengthMm: 15.5        // ≈ 0,61"
    },
    barrel: {
      lengthMm: 114,        // ref. hlaveň 4,5"
      twistMm: 254,         // 1:10"
      twistOptionsMm: [254],
      twistDirection: 'RH'
    },
    muzzleVelocityMs: 345,  // ≈ 1130 fps zo 4,5"
    velocityPerMmMs: 0.15,  // hrubý odhad ≈ 12 fps / 1"
    sight: { type: 'red_dot_or_iron', clickUnit: 'MOA', clickValue: 1, heightMm: 22, sightRadiusMm: 155 },
    zero: { distanceM: 25, distanceOptionsM: [15, 25], offsetCm: 0 },
    verify: ['bullet.bc', 'bullet.lengthMm', 'muzzleVelocityMs', 'velocityPerMmMs', 'sight.heightMm']
  }
];

export const PRESETS = deepFreeze(PRESET_LIST);
export const DEFAULT_PRESET_ID = 'A';

/** Vráti zamknutú šablónu podľa id ('A' | 'B' | 'C'), inak null. */
export function getPreset(id) {
  const key = String(id ?? '').trim().toUpperCase();
  return PRESETS.find((p) => p.id === key) ?? null;
}

export function isLocked(preset) {
  return Boolean(preset && preset.locked === true && Object.isFrozen(preset));
}

// ---------------------------------------------------------------------------
// 2. Odporúčač tvaru strely (len štítok + výber krivky)
// ---------------------------------------------------------------------------
export const BULLET_SHAPES = deepFreeze([
  { id: 'HPBT', label: 'HPBT / BTHP / OTM', dragModel: 'G7', aliases: ['HPBT', 'BTHP', 'OTM', 'HPBT MATCH'] },
  { id: 'VLD', label: 'VLD / Boat-Tail', dragModel: 'G7', aliases: ['VLD', 'BOAT-TAIL', 'BOATTAIL', 'BOAT TAIL', 'BT'] },
  { id: 'POLY_TIP', label: 'Plastová špička', dragModel: 'G7', aliases: ['POLY_TIP', 'PLASTOVA SPICKA', 'POLYMER TIP', 'BALLISTIC TIP', 'ELD', 'V-MAX'] },
  { id: 'FMJ', label: 'FMJ / FMJ-RN', dragModel: 'G1', aliases: ['FMJ', 'FMJ-RN', 'FMJRN', 'FMJ RN'] },
  { id: 'SP', label: 'SP', dragModel: 'G1', aliases: ['SP', 'SOFT POINT'] },
  { id: 'JHP', label: 'JHP', dragModel: 'G1', aliases: ['JHP', 'HP'] },
  { id: 'LRN', label: 'LRN', dragModel: 'G1', aliases: ['LRN', 'LEAD ROUND NOSE'] },
  { id: 'OTHER', label: 'Iný', dragModel: 'G1', aliases: ['OTHER', 'INY', 'INE'] }
]);

function normalizeKey(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toUpperCase().replace(/\s+/g, ' ');
}

function findShape(shape) {
  const key = normalizeKey(shape);
  if (!key) return null;
  return BULLET_SHAPES.find((s) => s.id === key || s.aliases.includes(key) || normalizeKey(s.label) === key) ?? null;
}

/**
 * Odporučí odporovú krivku podľa tvaru strely. Nemení BC ani rovnice – len štítok.
 * Neznámy tvar → 'Iný' / G1.
 */
export function recommendDragModel(shape) {
  const s = findShape(shape) ?? BULLET_SHAPES.find((x) => x.id === 'OTHER');
  return Object.freeze({ shape: s.id, label: s.label, dragModel: s.dragModel });
}

// ---------------------------------------------------------------------------
// 3. Fallback logika
// ---------------------------------------------------------------------------
const FIELDS = [
  { path: 'name', kind: 'string', maxLength: 80 },
  { path: 'bullet.shape', kind: 'shape' },
  { path: 'bullet.dragModel', kind: 'enum', values: ['G1', 'G7'] },
  { path: 'bullet.bc', kind: 'number', min: 0.01, max: 3 },
  { path: 'bullet.massGr', kind: 'number', min: 1, max: 7700 },
  { path: 'bullet.diameterMm', kind: 'number', min: 1, max: 30 },
  { path: 'bullet.lengthMm', kind: 'number', min: 1, max: 150 },
  { path: 'barrel.lengthMm', kind: 'number', min: 20, max: 1500 },
  { path: 'barrel.twistMm', kind: 'number', min: 50, max: 2000 },
  { path: 'barrel.twistDirection', kind: 'enum', values: ['RH', 'LH'] },
  { path: 'muzzleVelocityMs', kind: 'number', min: 10, max: 2000 },
  { path: 'sight.type', kind: 'enum', values: ['scope', 'red_dot', 'lpvo', 'iron', 'red_dot_or_lpvo', 'red_dot_or_iron'], keepCase: true },
  { path: 'sight.heightMm', kind: 'number', min: 0, max: 300 },
  { path: 'sight.sightRadiusMm', kind: 'number', min: 1, max: 5000, nullable: true },
  { path: 'sight.clickUnit', kind: 'enum', values: ['MRAD', 'MOA', 'IPHY'] },
  { path: 'sight.clickValue', kind: 'number', min: 0.001, max: 10 },
  { path: 'zero.distanceM', kind: 'number', min: 1, max: 3000 },
  { path: 'zero.offsetCm', kind: 'number', min: -200, max: 200 }
];

export const PROFILE_FIELDS = Object.freeze(FIELDS.map((f) => f.path));

function getPath(obj, path) {
  let o = obj;
  for (const k of path.split('.')) {
    if (o === null || typeof o !== 'object') return undefined;
    o = o[k];
  }
  return o;
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!o[keys[i]] || typeof o[keys[i]] !== 'object') o[keys[i]] = {};
    o = o[keys[i]];
  }
  o[keys[keys.length - 1]] = value;
}

function isEmpty(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Pokus o platnú hodnotu poľa; vráti { ok, value } – nikdy nevyhodí výnimku. */
function parseField(field, raw) {
  if (isEmpty(raw)) return { ok: false, empty: true };
  switch (field.kind) {
    case 'number': {
      const n = typeof raw === 'number' ? raw
        : typeof raw === 'string' ? Number(raw.trim().replace(/\s/g, '').replace(',', '.')) : NaN;
      if (!Number.isFinite(n) || n < field.min || n > field.max) return { ok: false };
      return { ok: true, value: n };
    }
    case 'enum': {
      const s = String(raw).trim();
      const hit = field.values.find((v) => (field.keepCase ? v === s.toLowerCase() : v === s.toUpperCase()));
      return hit ? { ok: true, value: hit } : { ok: false };
    }
    case 'shape': {
      const s = findShape(raw);
      return s ? { ok: true, value: s.id } : { ok: false };
    }
    case 'string': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { ok: false };
      const s = String(raw).trim().slice(0, field.maxLength);
      return s ? { ok: true, value: s } : { ok: false };
    }
    default:
      return { ok: false };
  }
}

function resolveBase(basePreset) {
  if (typeof basePreset === 'string') return getPreset(basePreset);
  if (basePreset && typeof basePreset === 'object') {
    return getPreset(basePreset.id) ?? (basePreset.parentId ? getPreset(basePreset.parentId) : null) ?? basePreset;
  }
  return null;
}

/**
 * Hrubý odhad zmeny v0 podľa rozdielu dĺžky hlavne (lineárne m/s na mm).
 * Predvolene vypnutý. Pri zadanom vlastnom v0 (userV0) sa nepoužije nikdy.
 * Dĺžka hlavne sa obmedzí na 50–150 % referenčnej, aby odhad neextrapoloval do nezmyslov.
 */
export function estimateVelocityForBarrel(preset, barrelLengthMm, { enabled = false, userV0 = null } = {}) {
  const base = resolveBase(preset) ?? getPreset(DEFAULT_PRESET_ID);
  const v0 = base.muzzleVelocityMs;
  const refMm = base.barrel.lengthMm;
  const rate = Number.isFinite(base.velocityPerMmMs) ? base.velocityPerMmMs : 0;
  const userV = parseField({ kind: 'number', min: 10, max: 2000 }, userV0);
  const len = parseField({ kind: 'number', min: 20, max: 1500 }, barrelLengthMm);

  const result = { applied: false, reason: '', fromMs: v0, toMs: v0, refBarrelMm: refMm, barrelMm: refMm, rateMsPerMm: rate, clamped: false };
  if (userV.ok) return Object.freeze({ ...result, fromMs: userV.value, toMs: userV.value, reason: 'Zadané vlastné v0 – odhad sa nepoužije.' });
  if (!enabled) return Object.freeze({ ...result, reason: 'Odhad podľa dĺžky hlavne je vypnutý.' });
  if (!len.ok) return Object.freeze({ ...result, reason: 'Chýba platná dĺžka hlavne – ponechané nominálne v0.' });

  const lo = refMm * 0.5;
  const hi = refMm * 1.5;
  const used = Math.min(hi, Math.max(lo, len.value));
  const toMs = Math.max(10, v0 + rate * (used - refMm));
  return Object.freeze({
    ...result,
    applied: used !== refMm,
    reason: 'Hrubý lineárny odhad – overte chronografom.',
    barrelMm: used,
    clamped: used !== len.value,
    toMs: Math.round(toMs * 10) / 10
  });
}

/**
 * Zlúči vlastný profil s rodičovskou šablónou. Prázdne alebo neplatné pole dostane
 * nominálnu hodnotu šablóny. Nikdy nevyhodí výnimku a nevráti NaN.
 * @param {object} customProfile – rovnaká štruktúra ako šablóna (bullet.bc, barrel.lengthMm, …)
 * @param {string|object} basePreset – id ('A'|'B'|'C') alebo objekt šablóny
 * @param {{estimateBarrelVelocity?: boolean}} [options]
 * @returns {{profile, origin: Object<string,'USER'|'NOMINAL_FALLBACK'>, warnings: string[],
 *            dragModelRecommendation, velocityEstimate}}
 */
export function resolveProfile(customProfile, basePreset, options = {}) {
  const warnings = [];
  const custom = customProfile && typeof customProfile === 'object' ? customProfile : {};
  const fallbackPreset = getPreset(DEFAULT_PRESET_ID);
  let base = resolveBase(basePreset);
  if (!base) {
    warnings.push(`Neznáma rodičovská šablóna – použitá ${fallbackPreset.name}.`);
    base = fallbackPreset;
  }

  const profile = {};
  const origin = {};
  for (const field of FIELDS) {
    const user = parseField(field, getPath(custom, field.path));
    if (user.ok) {
      setPath(profile, field.path, user.value);
      origin[field.path] = ORIGIN_USER;
      continue;
    }
    if (!user.empty) warnings.push(`Pole ${field.path}: neplatná hodnota – použitá nominálna.`);
    // Hodnota zo šablóny; ak je neplatná (vlastný objekt ako šablóna), z predvolenej šablóny.
    const rawBase = getPath(base, field.path);
    const fromBase = parseField(field, rawBase);
    let value;
    if (fromBase.ok) value = fromBase.value;
    else if (field.nullable && rawBase === null) value = null;
    else {
      const def = getPath(fallbackPreset, field.path);
      value = def === undefined ? null : def;
    }
    setPath(profile, field.path, value);
    origin[field.path] = ORIGIN_FALLBACK;
  }

  // Doplnkové údaje šablóny, ktoré používateľ nemení.
  profile.id = null;
  profile.parentId = base.id ?? null;
  profile.status = Object.values(origin).includes(ORIGIN_USER) ? 'CUSTOM' : PRESET_STATUS;
  profile.locked = false;
  profile.cartridge = base.cartridge ?? fallbackPreset.cartridge;
  profile.velocityPerMmMs = Number.isFinite(base.velocityPerMmMs) ? base.velocityPerMmMs : 0;
  profile.barrel.refLengthMm = Number.isFinite(base.barrel?.lengthMm) ? base.barrel.lengthMm : fallbackPreset.barrel.lengthMm;
  profile.note = NOMINAL_NOTE;

  // Voliteľný odhad v0 podľa dĺžky hlavne (len ak v0 nie je zadané používateľom).
  const velocityEstimate = estimateVelocityForBarrel(
    { ...fallbackPreset, ...base, muzzleVelocityMs: profile.muzzleVelocityMs, barrel: { lengthMm: profile.barrel.refLengthMm }, velocityPerMmMs: profile.velocityPerMmMs, id: undefined },
    origin['barrel.lengthMm'] === ORIGIN_USER ? profile.barrel.lengthMm : null,
    { enabled: options.estimateBarrelVelocity === true, userV0: origin.muzzleVelocityMs === ORIGIN_USER ? profile.muzzleVelocityMs : null }
  );
  if (velocityEstimate.applied) profile.muzzleVelocityMs = velocityEstimate.toMs;
  if (velocityEstimate.clamped) warnings.push('Dĺžka hlavne je ďaleko od referenčnej – odhad v0 obmedzený na 50–150 % ref. dĺžky.');

  const dragModelRecommendation = recommendDragModel(profile.bullet.shape);
  if (dragModelRecommendation.dragModel !== profile.bullet.dragModel) {
    warnings.push(`Tvar ${dragModelRecommendation.label} zvyčajne zodpovedá krivke ${dragModelRecommendation.dragModel}; `
      + `BC musí byť zadané pre zvolenú krivku ${profile.bullet.dragModel}.`);
  }

  return deepFreeze({ profile, origin, warnings, dragModelRecommendation, velocityEstimate });
}

/**
 * Prevedie profil (šablónu alebo výsledok resolveProfile().profile) na vstup pre
 * ballistics.computeTrajectory(). `extra` (atmosféra, vietor, range, …) sa pridá navrch.
 */
export function toBallisticsInput(profile, extra = {}) {
  const p = profile && profile.profile ? profile.profile : profile;
  const r = p && p.bullet ? p : getPreset(DEFAULT_PRESET_ID);
  return {
    bullet: {
      bc: r.bullet.bc,
      dragModel: r.bullet.dragModel,
      massG: convert(r.bullet.massGr, 'gr', 'g'),
      diameterMm: r.bullet.diameterMm,
      lengthMm: r.bullet.lengthMm
    },
    muzzleVelocityMs: r.muzzleVelocityMs,
    sightHeightMm: r.sight.heightMm,
    twistMm: r.barrel.twistMm,
    twistDirection: r.barrel.twistDirection,
    ...(r.sight.sightRadiusMm != null ? { sightRadiusMm: r.sight.sightRadiusMm } : {}),
    ...extra,
    zero: { distanceM: r.zero.distanceM, offsetCm: r.zero.offsetCm ?? 0, ...(extra.zero ?? {}) }
  };
}

// ---------------------------------------------------------------------------
// 4. Jednotky
// ---------------------------------------------------------------------------
const LINEAR = {
  length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, yd: 0.9144, ft: 0.3048, in: 0.0254 },
  mass: { kg: 1, g: 0.001, gr: 0.00006479891, lb: 0.45359237 },
  velocity: { 'm/s': 1, 'km/h': 1 / 3.6, fps: 0.3048, mph: 0.44704 },
  energy: { J: 1, 'ft·lbf': 1.3558179483314004 },
  pressure: { Pa: 1, hPa: 100, kPa: 1000, inHg: 3386.389, mmHg: 133.322387415 }
};
const TEMPERATURE = ['°C', '°F', 'K'];

const ALIASES = {
  'mps': 'm/s', 'm/sec': 'm/s', 'kmh': 'km/h', 'kph': 'km/h', 'ft/s': 'fps',
  'ftlbf': 'ft·lbf', 'ft-lbf': 'ft·lbf', 'ft lbf': 'ft·lbf', 'ft·lb': 'ft·lbf', 'ftlb': 'ft·lbf',
  'grain': 'gr', 'grains': 'gr', 'mbar': 'hPa', 'hpa': 'hPa', 'inhg': 'inHg', 'mmhg': 'mmHg', 'kpa': 'kPa', 'pa': 'Pa',
  'c': '°C', 'degc': '°C', '°c': '°C', 'f': '°F', 'degf': '°F', '°f': '°F', 'k': 'K', 'j': 'J',
  'inch': 'in', '"': 'in', 'yard': 'yd', 'yards': 'yd', 'meter': 'm'
};

function canonicalUnit(unit) {
  const raw = String(unit ?? '').trim();
  if (TEMPERATURE.includes(raw)) return raw;
  for (const dim of Object.keys(LINEAR)) if (raw in LINEAR[dim]) return raw;
  return ALIASES[raw.toLowerCase()] ?? null;
}

function dimensionOf(unit) {
  if (TEMPERATURE.includes(unit)) return 'temperature';
  for (const dim of Object.keys(LINEAR)) if (unit in LINEAR[dim]) return dim;
  return null;
}

/** Prevod hodnoty medzi jednotkami rovnakej veličiny. Neplatný vstup → TypeError/RangeError. */
export function convert(value, from, to) {
  const v = typeof value === 'string' ? Number(value.trim().replace(',', '.')) : value;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError('Prevod jednotiek: neplatné číslo.');
  const f = canonicalUnit(from);
  const t = canonicalUnit(to);
  if (!f || !t) throw new RangeError(`Neznáma jednotka: ${!f ? from : to}.`);
  const df = dimensionOf(f);
  if (df !== dimensionOf(t)) throw new RangeError(`Nekompatibilné jednotky: ${f} → ${t}.`);
  if (f === t) return v;
  let out;
  if (df === 'temperature') {
    const c = f === '°C' ? v : f === '°F' ? (v - 32) * 5 / 9 : v - 273.15;
    out = t === '°C' ? c : t === '°F' ? c * 9 / 5 + 32 : c + 273.15;
  } else {
    out = (v * LINEAR[df][f]) / LINEAR[df][t];
  }
  return out === 0 ? 0 : out;
}

/** Jednotky, v ktorých pracuje model (ballistics.js). */
export const MODEL_UNITS = Object.freeze({
  distance: 'm', offset: 'm', length: 'mm', mass: 'gr', velocity: 'm/s',
  energy: 'J', temperature: '°C', pressure: 'hPa', windSpeed: 'm/s'
});

export const UNIT_PROFILES = deepFreeze({
  SK_HYBRID: {
    label: 'SK Hybrid',
    units: { distance: 'm', offset: 'cm', length: 'mm', mass: 'gr', velocity: 'm/s', energy: 'J', temperature: '°C', pressure: 'hPa', windSpeed: 'm/s' },
    toggles: { offset: ['cm', 'mm'], mass: ['gr', 'g'], velocity: ['m/s', 'fps'], windSpeed: ['m/s', 'km/h'] }
  },
  METRIC: {
    label: 'Metrické',
    units: { distance: 'm', offset: 'cm', length: 'mm', mass: 'g', velocity: 'm/s', energy: 'J', temperature: '°C', pressure: 'hPa', windSpeed: 'm/s' },
    toggles: { offset: ['cm', 'mm'], windSpeed: ['m/s', 'km/h'] }
  },
  IMPERIAL: {
    label: 'Imperiálne',
    units: { distance: 'yd', offset: 'in', length: 'in', mass: 'gr', velocity: 'fps', energy: 'ft·lbf', temperature: '°F', pressure: 'inHg', windSpeed: 'mph' },
    toggles: {}
  }
});
export const DEFAULT_UNIT_PROFILE = 'SK_HYBRID';

/**
 * Výsledné jednotky pre profil a prepínače (napr. { mass: 'g', velocity: 'fps' }).
 * Neznámy profil → SK Hybrid; nepovolený prepínač sa ignoruje.
 */
export function getUnits(profileId = DEFAULT_UNIT_PROFILE, toggles = {}) {
  const key = String(profileId ?? '').trim().toUpperCase().replace(/[\s-]/g, '_');
  const prof = UNIT_PROFILES[key] ?? UNIT_PROFILES[DEFAULT_UNIT_PROFILE];
  const units = { ...prof.units };
  if (toggles && typeof toggles === 'object') {
    for (const [q, u] of Object.entries(toggles)) {
      const c = canonicalUnit(u);
      if (prof.toggles[q] && prof.toggles[q].includes(c)) units[q] = c;
    }
  }
  return Object.freeze(units);
}

function unitsFor(units) {
  return typeof units === 'string' || units == null ? getUnits(units ?? DEFAULT_UNIT_PROFILE) : units;
}

/** Modelová hodnota → zobrazenie: { value, unit }. */
export function toDisplay(modelValue, quantity, units = DEFAULT_UNIT_PROFILE) {
  const from = MODEL_UNITS[quantity];
  if (!from) throw new RangeError(`Neznáma veličina: ${quantity}.`);
  const unit = unitsFor(units)[quantity] ?? from;
  return Object.freeze({ value: convert(modelValue, from, unit), unit });
}

/** Zadaná hodnota v jednotkách profilu → modelová hodnota. */
export function fromDisplay(displayValue, quantity, units = DEFAULT_UNIT_PROFILE) {
  const to = MODEL_UNITS[quantity];
  if (!to) throw new RangeError(`Neznáma veličina: ${quantity}.`);
  const unit = unitsFor(units)[quantity] ?? to;
  return convert(displayValue, unit, to);
}

// ---------------------------------------------------------------------------
const Presets = Object.freeze({
  PRESET_STATUS, ORIGIN_USER, ORIGIN_FALLBACK, PRESETS, DEFAULT_PRESET_ID, PROFILE_FIELDS,
  BULLET_SHAPES, MODEL_UNITS, UNIT_PROFILES, DEFAULT_UNIT_PROFILE,
  getPreset, isLocked, recommendDragModel, resolveProfile, estimateVelocityForBarrel,
  toBallisticsInput, convert, getUnits, toDisplay, fromDisplay
});

export default Presets;
