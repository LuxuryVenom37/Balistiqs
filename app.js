/* Balistiqs – hlavná logika UI (ES modul)
   Bez eval() a bez innerHTML pre používateľské vstupy – text sa vkladá cez textContent. */
import {
  computeTrajectory, pointBlankRange, trueMuzzleVelocity, trueBallisticCoefficient,
  windComponents, sightShiftMm, BallisticsError
} from './ballistics.js';
import {
  PRESETS, getPreset, resolveProfile, toBallisticsInput, ORIGIN_FALLBACK, ORIGIN_USER, PROFILE_FIELDS,
  BULLET_SHAPES, recommendDragModel, UNIT_PROFILES, DEFAULT_UNIT_PROFILE, getUnits, toDisplay, convert
} from './presets.js';

const STORAGE_THEME = 'balistiqs.theme';
const STORAGE_TAB = 'balistiqs.tab';
const STORAGE_QUICKSTART = 'balistiqs.quickstartDismissed';
const STORAGE_ADVANCED = 'balistiqs.advanced';
const STORAGE_FORM = 'balistiqs.ballisticsForm.v1';
const THEME_COLORS = { dark: '#1e2226', light: '#ffffff' };
const SVG_NS = 'http://www.w3.org/2000/svg';
const root = document.documentElement;
const $ = (id) => document.getElementById(id);

/* ---------- Bezpečný localStorage ---------- */
const storage = {
  get(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; /* plný alebo zakázaný */ }
  }
};

/* ---------- Toast ---------- */
const toastRegion = $('toast-region');

/**
 * Zobrazí krátke upozornenie.
 * @param {string} message
 * @param {{type?: 'info'|'warn'|'error', duration?: number}} [opts]
 */
function toast(message, opts = {}) {
  if (!toastRegion) return;
  const { type = 'info', duration = 3000 } = opts;
  const el = document.createElement('div');
  el.className = 'toast' + (type !== 'info' ? ' toast--' + type : '');
  el.textContent = String(message);
  toastRegion.appendChild(el);

  const remove = () => {
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400); // poistka pri vypnutých animáciách
  };
  setTimeout(remove, duration);
  el.addEventListener('click', remove, { once: true });
}

/* ---------- Téma ---------- */
function currentTheme() {
  return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function applyTheme(theme, { save = true } = {}) {
  const t = theme === 'light' ? 'light' : 'dark';
  root.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[t]);

  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.checked = input.value === t;
  });
  const toggle = document.querySelector('[data-action="toggle-theme"]');
  if (toggle) {
    toggle.setAttribute('aria-label', t === 'dark' ? 'Prepnúť na svetlý režim' : 'Prepnúť na tmavý režim');
  }
  if (save) storage.set(STORAGE_THEME, t);
}

function initTheme() {
  applyTheme(storage.get(STORAGE_THEME) || 'dark', { save: false });

  document.querySelector('[data-action="toggle-theme"]')?.addEventListener('click', () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    toast(next === 'light' ? 'Režim: priame slnko' : 'Režim: terénny (tmavý)');
  });

  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.addEventListener('change', () => { if (input.checked) applyTheme(input.value); });
  });
}

/* ---------- Záložky ---------- */
const tabs = Array.from(document.querySelectorAll('[role="tab"][data-tab]'));
const tabIds = tabs.map((t) => t.dataset.tab);

function selectTab(name, { focus = false, updateHash = true } = {}) {
  if (!tabIds.includes(name)) name = tabIds[0];

  tabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    if (panel) panel.hidden = !active;
    if (active && focus) tab.focus();
  });

  storage.set(STORAGE_TAB, name);
  if (name === 'target' && targetReady) refreshTargetProfileInfo();
  if (name === 'settings' && settingsReady) { renderAudit(); refreshSwInfo(); }
  if (updateHash && location.hash !== '#' + name) {
    history.replaceState(null, '', '#' + name);
  }
  window.scrollTo({ top: 0 });
}

function initTabs() {
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.tab));
    tab.addEventListener('keydown', (e) => {
      let idx = null;
      if (e.key === 'ArrowRight') idx = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') idx = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') idx = 0;
      else if (e.key === 'End') idx = tabs.length - 1;
      if (idx !== null) {
        e.preventDefault();
        selectTab(tabs[idx].dataset.tab, { focus: true });
      }
    });
  });

  window.addEventListener('hashchange', () => {
    if (takeShareHash()) {
      selectTab('profiles', { updateHash: false });
      if (profilesReady) showIncomingShare();
      return;
    }
    selectTab(location.hash.slice(1), { updateHash: false });
  });

  if (takeShareHash()) { selectTab('profiles', { updateHash: false }); return; }
  const fromHash = location.hash.slice(1);
  selectTab(tabIds.includes(fromHash) ? fromHash : (storage.get(STORAGE_TAB) || tabIds[0]));
}

/** Odkaz „#share=…“ si odloží na spracovanie a z adresy ho odstráni. */
let pendingShare = null;
function takeShareHash() {
  if (!location.hash.startsWith('#share=')) return false;
  pendingShare = location.hash.slice(7);
  history.replaceState(null, '', '#profiles');
  return true;
}

/* =========================================================
   Pomocné funkcie – formátovanie a DOM
   ========================================================= */
const fmtCache = new Map();
function numberFormat(d) {
  if (!fmtCache.has(d)) {
    fmtCache.set(d, new Intl.NumberFormat('sk-SK', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }));
  }
  return fmtCache.get(d);
}

/** Číslo so slovenskou desatinnou čiarkou; nekonečné/chýbajúce → „—“. Bez „−0“. */
function fmt(x, d = 0) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '—';
  const v = Math.abs(x) < 0.5 * 10 ** -d ? 0 : x;
  return numberFormat(d).format(v);
}

function fmtSigned(x, d = 0) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '—';
  const s = fmt(x, d);
  return x > 0 && Math.abs(x) >= 0.5 * 10 ** -d ? '+' + s : s;
}

const fmtTrimFormat = new Intl.NumberFormat('sk-SK', { maximumFractionDigits: 4, useGrouping: false });
function fmtTrim(x) {
  return typeof x === 'number' && Number.isFinite(x) ? fmtTrimFormat.format(x) : '—';
}

function el(tag, { cls, text, attrs } = {}) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = String(text);
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function svgEl(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = String(text);
  return e;
}

function val(id) {
  const e = $(id);
  return e ? String(e.value ?? '').trim() : '';
}

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/* =========================================================
   Vysvetlivky „?“
   ========================================================= */
const HELP = {
  bc: ['BC – balistický koeficient',
    'Hovorí, ako dobre strela prekonáva odpor vzduchu. Čím vyššie číslo, tým pomalšie stráca rýchlosť a menej klesá. BC vždy patrí ku konkrétnej krivke (G1 alebo G7) – čísla z rôznych kriviek sa nedajú zameniť.'],
  g1g7: ['G1 a G7',
    'Sú to referenčné tvary striel, ku ktorým sa vzťahuje BC. G1 je tupá strela s plochým dnom – hodí sa pre FMJ, SP a pištoľové strely. G7 je štíhla strela so zúženou pätkou (boat-tail) – presnejšia pre moderné dlhé strely ako HPBT či VLD.'],
  hob: ['HOB – výška optiky',
    'Height Over Bore: vzdialenosť od stredu hlavne po stred optiky (alebo mieridiel) v milimetroch. Ovplyvňuje hlavne krátke vzdialenosti, kde strela ešte stúpa k zámernej priamke.'],
  sg: ['Sg – gyroskopická stabilita',
    'Počíta sa Millerovým vzorcom zo stúpania drážok, dĺžky a hmotnosti strely, rýchlosti a hustoty vzduchu. Pod 1,0 je strela nestabilná, 1,0 – 1,5 hraničná, nad 1,5 stabilná.'],
  transonic: ['Transzonická zóna',
    'Medzi Mach 1,2 a 0,8 sa strela blíži k rýchlosti zvuku. Odpor sa tu prudko mení a strela môže stratiť stabilitu aj presnosť, preto je výpočet menej istý – overte ho streľbou. Pod Mach 0,8 je strela podzvuková.'],
  truing: ['Truing – doladenie výpočtu',
    'Na dlhšej vzdialenosti (ideálne tesne pred transzonickou zónou) zistíte, akú korekciu ste skutočne potrebovali. Kalkulačka potom navrhne upravenú úsťovú rýchlosť alebo BC, aby výpočet sedel s realitou.'],
  mrad: ['MRAD – miliradián',
    'Uhlová jednotka: 1 MRAD = 10 cm na 100 m (1 cm na každých 10 m). Bežný klik optiky je 0,1 MRAD, teda 1 cm na 100 m.'],
  fors: ['FORS – pravidlo mechanických mieridiel',
    'Front Opposite, Rear Same: mušku (vpredu) posúvate OPAČNE, než chcete posunúť zásah, cieľnik (vzadu) ROVNAKÝM smerom. Príklad: zásah je nízko → cieľnik hore alebo muška dole (nižšia muška). Zásah vľavo → cieľnik vpravo alebo muška vľavo.'],
  moa: ['True MOA vs. IPHY',
    'True MOA je 1/60 stupňa = 2,91 cm na 100 m. IPHY (Shooter\'s MOA) je 1 palec na 100 yardov = 2,78 cm na 100 m. Líšia sa asi o 4,7 % – na 1000 m to môže byť aj vyše 10 cm. Overte, ktorý systém používa vaša optika.']
};

function initHelp() {
  const pop = el('div', { cls: 'help-pop', attrs: { id: 'help-pop', role: 'tooltip' } });
  pop.hidden = true;
  document.body.appendChild(pop);
  let openBtn = null;

  const close = (refocus = false) => {
    if (!openBtn) return;
    openBtn.setAttribute('aria-expanded', 'false');
    openBtn.removeAttribute('aria-describedby');
    if (refocus) openBtn.focus();
    openBtn = null;
    pop.hidden = true;
  };

  const open = (btn) => {
    const entry = HELP[btn.dataset.help];
    if (!entry) return;
    pop.replaceChildren(el('strong', { text: entry[0] }), el('p', { text: entry[1] }));
    pop.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    const left = Math.min(Math.max(8, r.left + window.scrollX + r.width / 2 - w / 2), document.documentElement.clientWidth - w - 8);
    pop.style.left = `${left}px`;
    pop.style.top = `${r.bottom + window.scrollY + 8}px`;
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-describedby', 'help-pop');
    openBtn = btn;
  };

  document.querySelectorAll('.help').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.help');
    if (btn) {
      e.preventDefault();
      const same = btn === openBtn;
      close();
      if (!same) open(btn);
    } else if (!pop.contains(e.target)) {
      close();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(true); });
  window.addEventListener('resize', () => close());
}

/* =========================================================
   Knižnica profilov (localStorage) – spoločná pre všetky záložky
   ========================================================= */
const STORAGE_PROFILES = 'balistiqs.profiles.v1';
const STORAGE_UNITS = 'balistiqs.units';
const MAX_PROFILES = 200;
const VERIFICATION = {
  NOMINAL_OVERIT: { label: 'Nominál – overiť', cls: 'nominal' },
  OVERENE_BOX: { label: 'Overené – krabička', cls: 'box' },
  NAMERANE_CHRONO: { label: 'Namerané – chronograf', cls: 'chrono' }
};
const FIELD_LABELS = {
  name: 'Názov',
  'bullet.shape': 'Typ strely',
  'bullet.dragModel': 'Odporový model',
  'bullet.bc': 'BC',
  'bullet.massGr': 'Hmotnosť strely',
  'bullet.diameterMm': 'Priemer strely',
  'bullet.lengthMm': 'Dĺžka strely',
  'barrel.lengthMm': 'Dĺžka hlavne',
  'barrel.twistMm': 'Stúpanie',
  'barrel.twistDirection': 'Smer vývrtu',
  muzzleVelocityMs: 'v0',
  velocityPerMmMs: 'Odhad v0 na mm hlavne',
  'sight.type': 'Typ mieridiel',
  'sight.heightMm': 'HOB',
  'sight.sightRadiusMm': 'Zámerná dĺžka',
  'sight.clickUnit': 'Jednotka kliku',
  'sight.clickValue': 'Hodnota kliku',
  'zero.distanceM': 'Vzdialenosť nastrelenia',
  'zero.offsetCm': 'Cieľová odchýlka'
};
const SIGHT_TYPES = {
  scope: 'Puškohľad', lpvo: 'LPVO', red_dot: 'Kolimátor', red_dot_or_lpvo: 'Kolimátor / LPVO',
  iron: 'Mechanické mieridlá', red_dot_or_iron: 'Kolimátor / mechanické'
};
/** Polia profilu, ktoré sa počítajú do štítkov pôvodu (názov nie). */
const COUNTED_FIELDS = PROFILE_FIELDS.filter((p) => p !== 'name');
const EXTRA_RANGES = {
  frontSightHeightMm: [0.1, 100],
  tempSens: [-20, 20],
  tempRefC: [-60, 80]
};
const ZERO_ATM_RANGES = {
  temperatureC: [-60, 60],
  pressureHpa: [300, 1200],
  humidityPct: [0, 100],
  altitudeM: [-500, 9000]
};

const library = { profiles: [] };
let unitProfile = DEFAULT_UNIT_PROFILE;
let profilesReady = false;
let settingsReady = false;

function getPathValue(obj, path) {
  let o = obj;
  for (const k of path.split('.')) {
    if (o === null || typeof o !== 'object' || !Object.prototype.hasOwnProperty.call(o, k)) return undefined;
    o = o[k];
  }
  return o;
}

function setPathValue(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!o[keys[i]] || typeof o[keys[i]] !== 'object') o[keys[i]] = {};
    o = o[keys[i]];
  }
  o[keys[keys.length - 1]] = value;
}

const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Bezpečný text: bez riadiacich a obojsmerných znakov, orezaný na dĺžku. */
function cleanText(v, max, { multiline = false } = {}) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  let s = String(v).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
  s = multiline
    ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n')
    : s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ');
  return s.trim().slice(0, max);
}

/** Číslo v rozsahu (aj zo stringu s desatinnou čiarkou), inak null. */
function numIn(v, [min, max]) {
  if (isBlank(v)) return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim().replace(/\s/g, '').replace(',', '.')) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function newId() {
  const rnd = new Uint32Array(1);
  (window.crypto ?? {}).getRandomValues?.(rnd);
  return `p${Date.now().toString(36)}${(rnd[0] || Math.floor(Math.random() * 2 ** 32)).toString(36)}`;
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Prísna validácia profilu (úložisko, import, zdieľaný odkaz). Neznáme kľúče zahodí,
 * hodnoty overí cez presets.resolveProfile (typy a rozsahy). Neplatný vstup → null.
 * @returns {{profile: object, dropped: string[]} | null}
 */
function sanitizeProfile(raw, { keepId = true } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const dropped = [];
  const parent = typeof raw.parentId === 'string' ? getPreset(raw.parentId) : null;
  if (!parent) dropped.push('východisková šablóna (použitá A)');
  const parentId = parent ? parent.id : PRESETS[0].id;

  // Hodnoty polí profilu – len známe cesty, len čísla/texty
  const candidate = {};
  const rawValues = raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values) ? raw.values : {};
  const offered = [];
  for (const path of COUNTED_FIELDS) {
    const v = getPathValue(rawValues, path);
    if (isBlank(v)) continue;
    if (typeof v !== 'number' && typeof v !== 'string') { dropped.push(FIELD_LABELS[path]); continue; }
    setPathValue(candidate, path, typeof v === 'string' ? v.slice(0, 40) : v);
    offered.push(path);
  }
  const resolved = resolveProfile(candidate, parentId);
  const values = {};
  for (const path of offered) {
    if (resolved.origin[path] === ORIGIN_USER) setPathValue(values, path, getPathValue(resolved.profile, path));
    else dropped.push(FIELD_LABELS[path]);
  }

  const rawExtra = raw.extra && typeof raw.extra === 'object' ? raw.extra : {};
  const extra = {};
  for (const [k, range] of Object.entries(EXTRA_RANGES)) {
    const n = numIn(rawExtra[k], range);
    if (n !== null) extra[k] = n;
    else if (!isBlank(rawExtra[k])) dropped.push(k);
  }

  let zeroAtm = null;
  if (raw.zeroAtm && typeof raw.zeroAtm === 'object' && raw.zeroAtm.enabled === true) {
    zeroAtm = { enabled: true, pressureType: raw.zeroAtm.pressureType === 'qnh' ? 'qnh' : 'station' };
    for (const [k, range] of Object.entries(ZERO_ATM_RANGES)) {
      const n = numIn(raw.zeroAtm[k], range);
      if (n !== null) zeroAtm[k] = n;
      else if (!isBlank(raw.zeroAtm[k])) dropped.push(`Zero Atmosphere: ${k}`);
    }
  }

  const now = Date.now();
  const time = (t) => (Number.isFinite(t) && t > 1.5e12 && t < now + 864e5 * 365 ? Math.round(t) : now);
  const id = keepId && typeof raw.id === 'string' && /^[a-z0-9_-]{1,40}$/i.test(raw.id) ? raw.id : newId();
  const name = cleanText(raw.name, 80) || `${parent ? parent.name : PRESETS[0].name} – vlastný`;
  return {
    profile: {
      id,
      parentId,
      name,
      label: cleanText(raw.label, 24),
      note: cleanText(raw.note, 500, { multiline: true }),
      verification: Object.prototype.hasOwnProperty.call(VERIFICATION, raw.verification) ? raw.verification : 'NOMINAL_OVERIT',
      estimateV0: raw.estimateV0 === true,
      values,
      extra,
      zeroAtm,
      created: time(raw.created),
      updated: time(raw.updated)
    },
    dropped
  };
}

function loadLibrary() {
  let data = null;
  try { data = JSON.parse(storage.get(STORAGE_PROFILES) || 'null'); } catch (e) { data = null; }
  const list = data && Array.isArray(data.profiles) ? data.profiles : [];
  const seen = new Set();
  library.profiles = [];
  for (const raw of list.slice(0, MAX_PROFILES)) {
    const s = sanitizeProfile(raw);
    if (!s || seen.has(s.profile.id)) continue;
    seen.add(s.profile.id);
    library.profiles.push(s.profile);
  }
  const u = storage.get(STORAGE_UNITS);
  unitProfile = u && Object.prototype.hasOwnProperty.call(UNIT_PROFILES, u) ? u : DEFAULT_UNIT_PROFILE;
}

function saveLibrary() {
  const ok = storage.set(STORAGE_PROFILES, JSON.stringify({ version: 1, profiles: library.profiles }));
  if (!ok) toast('Profily sa nepodarilo uložiť – úložisko prehliadača je plné alebo zakázané.', { type: 'error', duration: 6000 });
  return ok;
}

/* ---------- Položky výberu (šablóna alebo vlastný profil) ---------- */
const findUser = (id) => library.profiles.find((p) => p.id === id) ?? null;

function presetEntry(p) {
  return { key: p.id, kind: 'preset', id: p.id, name: p.name, parent: p, user: null, values: {}, verification: p.status };
}
function userEntry(u) {
  return { key: `u:${u.id}`, kind: 'user', id: u.id, name: u.name, parent: getPreset(u.parentId) ?? PRESETS[0], user: u, values: u.values, verification: u.verification };
}
function getEntry(key) {
  const k = String(key ?? '');
  if (k.startsWith('u:')) {
    const u = findUser(k.slice(2));
    return u ? userEntry(u) : null;
  }
  const p = getPreset(k);
  return p ? presetEntry(p) : null;
}
function allEntries() {
  return [...PRESETS.map(presetEntry), ...library.profiles.map(userEntry)];
}

/** Zlúči hodnoty profilu s neprázdnymi prepismi (napr. z formulára Balistiky). */
function mergeCustom(base, overrides) {
  const out = JSON.parse(JSON.stringify(base ?? {}));
  for (const path of PROFILE_FIELDS) {
    const v = getPathValue(overrides, path);
    if (!isBlank(v)) setPathValue(out, path, v);
  }
  return out;
}

function resolveEntry(entry, overrides = {}) {
  return resolveProfile(mergeCustom(entry.values, overrides), entry.parent.id, { estimateBarrelVelocity: entry.user?.estimateV0 === true });
}

function originCounts(resolved) {
  let user = 0;
  let fallback = 0;
  for (const p of COUNTED_FIELDS) {
    if (resolved.origin[p] === ORIGIN_USER) user++;
    else fallback++;
  }
  return { user, fallback, total: COUNTED_FIELDS.length };
}

/** Atmosféra pri nastrelení uložená v profile → vstup pre ballistics.js (chýbajúce polia z `current`). */
function profileZeroAtmosphere(entry, current) {
  const z = entry.user?.zeroAtm;
  if (!z || !z.enabled) return undefined;
  return {
    temperatureC: z.temperatureC ?? current.temperatureC,
    pressureHpa: z.pressureHpa ?? current.pressureHpa,
    pressureType: z.pressureType ?? current.pressureType,
    humidityPct: z.humidityPct ?? current.humidityPct,
    altitudeM: z.altitudeM ?? current.altitudeM
  };
}

function verificationChip(v) {
  const info = VERIFICATION[v] ?? VERIFICATION.NOMINAL_OVERIT;
  return el('span', { cls: `vchip vchip--${info.cls}`, text: info.label });
}

/* ---------- Jednotky zobrazenia ---------- */
const UNIT_DIGITS = {
  m: 0, yd: 0, cm: 1, mm: 0, in: 1, 'm/s': 0, fps: 0, J: 0, 'ft·lbf': 0, g: 2, gr: 1,
  '°C': 0, '°F': 0, hPa: 0, inHg: 2, 'km/h': 1, mph: 1
};
function units() { return getUnits(unitProfile); }
/** Hodnota v modelových jednotkách → číslo v jednotkách zvoleného profilu (NaN pri chybe). */
function conv(v, quantity) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return NaN;
  try { return toDisplay(v, quantity, units()).value; } catch (e) { return NaN; }
}
/** Číslo vo zvolených jednotkách (bez jednotky); `digits` prepíše predvolenú presnosť. */
function fmtQ(v, quantity, { signed = false, digits } = {}) {
  const u = units()[quantity];
  const d = digits ?? UNIT_DIGITS[u] ?? 1;
  return signed ? fmtSigned(conv(v, quantity), d) : fmt(conv(v, quantity), d);
}
/** Číslo aj s jednotkou zvoleného profilu, napr. „300 m“ / „328 yd“. */
function qText(v, quantity, opts) {
  return `${fmtQ(v, quantity, opts)} ${units()[quantity]}`;
}
/** Rozmer strely (modelovo mm): v mm presne podľa profilu, v palcoch na 3 desatinné miesta. */
function lenText(mm) {
  return units().length === 'in' ? qText(mm, 'length', { digits: 3 }) : `${fmtTrim(mm)} mm`;
}
function massText(gr) {
  const u = units().mass;
  return u === 'g' ? `${fmt(convert(gr, 'gr', 'g'), 2)} g` : `${fmtTrim(gr)} gr`;
}

/* ---------- Spoločné drobnosti ---------- */
/** Dvojkrokové potvrdenie: prvé ťuknutie tlačidlo „nabije“, druhé do 4 s vykoná akciu. */
function armConfirm(btn, confirmText, action) {
  if (btn.dataset.armed === '1') {
    clearTimeout(Number(btn.dataset.armTimer));
    btn.dataset.armed = '';
    btn.textContent = btn.dataset.label;
    btn.classList.remove('is-armed');
    action();
    return;
  }
  btn.dataset.label = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = confirmText;
  btn.classList.add('is-armed');
  btn.dataset.armTimer = String(setTimeout(() => {
    btn.dataset.armed = '';
    btn.textContent = btn.dataset.label;
    btn.classList.remove('is-armed');
  }, 4000));
  toast('Ťuknite ešte raz pre potvrdenie.', { type: 'warn' });
}

/** Skopíruje text do schránky; pri zlyhaní (alebo zaseknutí) použije záložnú metódu. */
async function copyText(text) {
  const legacyCopy = () => {
    const ta = el('textarea', { attrs: { readonly: '', 'aria-hidden': 'true' } });
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  };
  if (navigator.clipboard && window.isSecureContext) {
    try {
      // Niektoré prehliadače čakajú na povolenie donekonečna – po 1,5 s prejdeme na záložnú metódu.
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500))
      ]);
      return true;
    } catch (e) {
      return legacyCopy();
    }
  }
  return legacyCopy();
}

function downloadFile(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = el('a', { attrs: { href: url, download: name } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const today = () => new Date().toISOString().slice(0, 10);

/* =========================================================
   Záložka Balistika
   ========================================================= */
const RANGE_DEFAULTS = {
  long: { step: 100, max: 1000, target: 300 },
  medium: { step: 50, max: 600, target: 200 },
  short: { step: 10, max: 100, target: 25 }
};
const ANGLE_KEY = { MRAD: 'mrad', MOA: 'moa', IPHY: 'iphy' };
const UNIT_NAME = { MRAD: 'MRAD', MOA: 'MOA', IPHY: 'IPHY' };
const SHORT_RANGE_MAX = 100;
const LONG_RANGE_MAX = 1500;

/** Polia profilu, ktoré sa dajú v tejto záložke prepísať (pre oranžový štítok). */
const OVERRIDABLE = [
  { path: 'bullet.bc', label: 'BC', show: (p) => `${fmt(p.bullet.bc, 3)} (${p.bullet.dragModel})` },
  { path: 'bullet.dragModel', label: 'krivka', show: (p) => p.bullet.dragModel },
  { path: 'muzzleVelocityMs', label: 'v0', show: (p) => qText(p.muzzleVelocityMs, 'velocity') },
  { path: 'sight.heightMm', label: 'HOB', show: (p) => qText(p.sight.heightMm, 'length', { digits: units().length === 'in' ? 2 : 0 }) },
  { path: 'zero.distanceM', label: 'nastrelenie', show: (p) => qText(p.zero.distanceM, 'distance') },
  { path: 'zero.offsetCm', label: 'zásah pri nastrelení', show: (p) => qText(p.zero.offsetCm / 100, 'offset', { signed: true }) },
  { path: 'sight.clickUnit', label: 'jednotka kliku', show: (p) => UNIT_NAME[p.sight.clickUnit] },
  { path: 'sight.clickValue', label: 'hodnota kliku', show: (p) => fmtTrim(p.sight.clickValue) },
  { path: 'barrel.twistMm', label: 'stúpanie', show: (p) => qText(p.barrel.twistMm, 'length', { digits: units().length === 'in' ? 1 : 0 }), adv: true },
  { path: 'barrel.twistDirection', label: 'smer drážok', show: (p) => p.barrel.twistDirection, adv: true }
];
const OVERRIDE_INPUTS = ['bc', 'drag-model', 'mv', 'sight-height', 'zero-distance', 'zero-offset', 'click-unit', 'click-value', 'twist', 'twist-dir'];

const state = {
  windAngle: 90,
  last: null,        // posledný úspešný výpočet
  chart: null,       // stav grafu pre interakciu
  pbr: null,
  truing: null
};

/* ---------- Ukladanie formulára ---------- */
function persistedControls() {
  const form = $('ballistics-form');
  const list = Array.from(form.querySelectorAll('input, select'));
  const tol = $('pbr-tolerance');
  if (tol) list.push(tol);
  return list.filter((c) => c.id);
}

function saveForm() {
  const data = {};
  for (const c of persistedControls()) data[c.id] = c.type === 'checkbox' ? c.checked : c.value;
  storage.set(STORAGE_FORM, JSON.stringify(data));
}

function restoreForm() {
  let data = null;
  try { data = JSON.parse(storage.get(STORAGE_FORM) || 'null'); } catch (e) { data = null; }
  if (!data || typeof data !== 'object') return false;
  for (const c of persistedControls()) {
    if (!(c.id in data)) continue;
    const v = data[c.id];
    if (c.type === 'checkbox') c.checked = v === true;
    else if (typeof v === 'string') c.value = v;
  }
  return true;
}

/* ---------- Profil ---------- */
/** Naplní select šablónami a vlastnými profilmi; zachová výber, ak položka ešte existuje. */
function fillEntrySelect(sel, { presets = true, users = true } = {}) {
  if (!sel) return;
  const prev = sel.value;
  const groups = [];
  if (presets) {
    const g = el('optgroup', { attrs: { label: 'Zamknuté šablóny' } });
    g.append(...PRESETS.map((p) => el('option', { text: p.name, attrs: { value: p.id } })));
    groups.push(g);
  }
  if (users && library.profiles.length) {
    const g = el('optgroup', { attrs: { label: 'Moje profily' } });
    g.append(...library.profiles.map((u) => el('option', { text: u.label ? `${u.name} · ${u.label}` : u.name, attrs: { value: `u:${u.id}` } })));
    groups.push(g);
  }
  sel.replaceChildren(...groups);
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

function fillProfileSelect() {
  fillEntrySelect($('profile'));
}

function currentEntry() {
  return getEntry($('profile').value) ?? presetEntry(PRESETS[0]);
}

function setOptionText(selectId, text) {
  const opt = $(selectId)?.querySelector('option[value=""]');
  if (opt) opt.textContent = text;
}

/** Nastaví placeholdery na hodnoty profilu (šablóna alebo vlastný); voliteľne vymaže prepisy. */
function applyProfile(entry, { reset = false } = {}) {
  const preset = entry.parent;
  const resolved = resolveEntry(entry);
  const p = resolved.profile;
  $('bc').placeholder = fmt(p.bullet.bc, 3);
  $('mv').placeholder = fmt(p.muzzleVelocityMs, 0);
  $('sight-height').placeholder = fmtTrim(p.sight.heightMm);
  $('zero-distance').placeholder = fmtTrim(p.zero.distanceM);
  $('zero-offset').placeholder = fmtTrim(p.zero.offsetCm);
  $('click-value').placeholder = fmtTrim(p.sight.clickValue);
  $('twist').placeholder = fmtTrim(p.barrel.twistMm);
  $('temp-sens').placeholder = fmtTrim(entry.user?.extra?.tempSens ?? 0);
  const refC = entry.user?.extra?.tempRefC;
  $('temp-ref-c').placeholder = refC != null ? fmtTrim(refC) : 'teplota nastrelenia';
  updateZeroProfileNote(entry);
  setOptionText('drag-model', `z profilu (${p.bullet.dragModel})`);
  setOptionText('click-unit', `z profilu (${UNIT_NAME[p.sight.clickUnit]})`);
  setOptionText('twist-dir', `z profilu (${p.barrel.twistDirection})`);

  const note = $('profile-note');
  const info = VERIFICATION[entry.verification] ?? VERIFICATION.NOMINAL_OVERIT;
  const tag = el('span', { cls: `status-tag status-tag--${info.cls}`, text: info.label.toUpperCase() });
  if (entry.kind === 'preset') {
    const twistsIn = preset.barrel.twistOptionsMm.map((mm) => `1:${fmtTrim(Math.round((mm / 25.4) * 10) / 10)}"`).join(' / ');
    note.replaceChildren(tag, el('span', { text: ` ${preset.note} Ref. hlaveň ${fmtTrim(preset.barrel.lengthMm)} mm, stúpanie ${twistsIn}, ${massText(preset.bullet.massGr)}.` }));
  } else {
    const c = originCounts(resolved);
    const parts = [` Vlastný profil zo šablóny ${preset.id}: ${c.user} vlastných, ${c.fallback} nominálnych polí.`];
    if (entry.user.label) parts.push(` Označenie: ${entry.user.label}.`);
    if (entry.user.note) parts.push(` ${entry.user.note}`);
    note.replaceChildren(tag, el('span', { text: parts.join('') }));
  }

  if (reset) {
    for (const id of OVERRIDE_INPUTS) $(id).value = '';
    const d = RANGE_DEFAULTS[preset.rangeClass] ?? RANGE_DEFAULTS.long;
    $('table-step').value = String(d.step);
    $('table-max').value = String(d.max);
    $('target-distance').value = String(d.target);
  }
}

/* ---------- Vstup pre výpočet ---------- */
function tableRange() {
  const step = Number($('table-step').value) || 100;
  const limit = step <= 10 ? SHORT_RANGE_MAX : LONG_RANGE_MAX;
  const raw = Number(val('table-max').replace(',', '.'));
  let max = Number.isFinite(raw) && raw > 0 ? raw : (step <= 10 ? SHORT_RANGE_MAX : 1000);
  let note = null;
  if (max > limit) {
    note = `Pri kroku ${step} m je tabuľka obmedzená na ${limit} m.`;
    max = limit;
  }
  max = Math.max(step, max);
  const distances = [];
  for (let d = step; d <= max + 1e-9; d += step) distances.push(Math.round(d * 1000) / 1000);
  return { step, max, distances, note };
}

function buildInput() {
  const adv = $('advanced-toggle').checked;
  const entry = currentEntry();
  const preset = { id: entry.kind === 'preset' ? entry.id : 'vlastny', name: entry.name, entry };
  const custom = {
    bullet: { bc: val('bc'), dragModel: val('drag-model') },
    muzzleVelocityMs: val('mv'),
    sight: { heightMm: val('sight-height'), clickUnit: val('click-unit'), clickValue: val('click-value') },
    zero: { distanceM: val('zero-distance'), offsetCm: val('zero-offset') },
    barrel: adv ? { twistMm: val('twist'), twistDirection: val('twist-dir') } : {}
  };
  const resolved = resolveEntry(entry, custom);
  const extra = entry.user?.extra ?? {};

  const atmosphere = {
    temperatureC: val('temperature'),
    humidityPct: val('humidity') || '50',
    pressureHpa: val('pressure'),
    pressureType: $('pressure-type').value,
    altitudeM: val('altitude')
  };
  let zeroAtmosphere;
  if (adv && !$('zero-same').checked) {
    zeroAtmosphere = {
      temperatureC: val('zero-temperature') || atmosphere.temperatureC,
      humidityPct: val('zero-humidity') || atmosphere.humidityPct,
      pressureHpa: val('zero-pressure') || atmosphere.pressureHpa,
      pressureType: $('zero-pressure-type').value === 'qnh' ? 'qnh' : 'station',
      altitudeM: val('zero-altitude') || atmosphere.altitudeM
    };
  } else {
    zeroAtmosphere = profileZeroAtmosphere(entry, atmosphere);
  }

  const range = tableRange();
  const targetRaw = Number(val('target-distance').replace(',', '.'));
  const target = Number.isFinite(targetRaw) && targetRaw > 0 ? Math.min(targetRaw, LONG_RANGE_MAX) : range.max;
  const notes = range.note ? [range.note] : [];
  if (Number.isFinite(targetRaw) && targetRaw > LONG_RANGE_MAX) {
    notes.push(`Vzdialenosť cieľa ${fmtTrim(targetRaw)} m presahuje maximum ${LONG_RANGE_MAX} m – výpočet je pre ${LONG_RANGE_MAX} m.`);
  }
  const distances = Array.from(new Set([...range.distances, target])).sort((a, b) => a - b);
  const refRaw = adv ? val('temp-ref-c') : '';

  const input = toBallisticsInput(resolved, {
    atmosphere,
    wind: { speedMs: val('wind-speed'), angleDeg: state.windAngle },
    inclineDeg: val('incline'),
    distances,
    spinDrift: adv && $('spin-drift').checked,
    coriolis: { enabled: adv && $('coriolis').checked, latitudeDeg: val('latitude'), azimuthDeg: val('azimuth') },
    velocityTempSensitivity: adv && val('temp-sens') !== '' ? val('temp-sens') : (extra.tempSens ?? 0),
    ...(refRaw !== '' ? { velocityTempRefC: refRaw } : extra.tempRefC != null ? { velocityTempRefC: extra.tempRefC } : {}),
    zero: { atmosphere: zeroAtmosphere }
  });
  return { input, resolved, range, target, adv, preset, notes };
}

function clicksOf(angles, sight) {
  const key = ANGLE_KEY[sight.clickUnit] ?? 'mrad';
  return Math.round(angles[key] / sight.clickValue);
}

/* ---------- Výpočet ---------- */
function setStatus(message) {
  const s = $('form-status');
  s.textContent = message || '';
  s.hidden = !message;
}

function calculate({ notify = false } = {}) {
  try {
    const ctx = buildInput();
    const result = computeTrajectory(ctx.input);
    const denseStep = Math.max(1, ctx.range.max / 240);
    const dense = computeTrajectory({ ...ctx.input, distances: undefined, range: { startM: 0, stepM: denseStep, maxM: Math.max(ctx.range.max, ctx.target) } });

    const tableSet = new Set(ctx.range.distances);
    const tableRows = result.rows.filter((r) => tableSet.has(r.distanceM));
    const targetRow = result.rows.find((r) => r.distanceM === ctx.target) ?? null;
    state.last = { ctx, result, dense, tableRows, targetRow };

    renderSolution(state.last);
    renderFallbackBadge(ctx);
    renderTable(state.last);
    renderChart(state.last);
    renderStability(result);
    renderPrintHeader(state.last);
    setStatus('');
    if (notify) toast('Tabuľka prepočítaná.');
    return true;
  } catch (e) {
    const msg = e instanceof BallisticsError ? e.message : 'Výpočet zlyhal – skontrolujte vstupy.';
    if (!(e instanceof BallisticsError)) console.error(e);
    setStatus(msg);
    if (notify) toast(msg, { type: 'error', duration: 5000 });
    return false;
  }
}

/* ---------- Výstup: korekcia na cieľ ---------- */
function stat(label, main, sub, cls) {
  const box = el('div', { cls: 'stat' + (cls ? ' ' + cls : '') });
  box.append(el('dt', { text: label }));
  const dd = el('dd');
  dd.append(el('span', { cls: 'stat-main', text: main }));
  if (sub) dd.append(el('span', { cls: 'stat-sub', text: sub }));
  box.append(dd);
  return box;
}

function zoneOf(mach) {
  if (mach < 0.8) return 'sub';
  if (mach < 1.2) return 'trans';
  return null;
}

function renderSolution({ ctx, result, targetRow }) {
  const sight = ctx.resolved.profile.sight;
  const unit = UNIT_NAME[sight.clickUnit];
  const U = units();
  $('solution-distance').textContent = U.distance === 'm' ? `${fmtTrim(ctx.target)} m` : `${fmtTrim(ctx.target)} m (${fmtQ(ctx.target, 'distance')} ${U.distance})`;
  const box = $('solution');
  const warnings = [...ctx.resolved.warnings, ...result.warnings, ...ctx.notes];

  if (!targetRow) {
    box.replaceChildren(stat('Korekcia', '—', 'Strela nedoletí na zadanú vzdialenosť.'));
  } else {
    const r = targetRow;
    const ec = clicksOf(r.elevation, sight);
    const wc = clicksOf(r.windage, sight);
    const zone = zoneOf(r.mach);
    box.replaceChildren(
      stat('Elevácia', `${fmtSigned(r.elevation.mrad, 2)} MRAD`, `${fmtSigned(r.elevation.moa, 2)} MOA · ${fmtSigned(ec, 0)} klikov (${fmtTrim(sight.clickValue)} ${unit})`, 'stat--primary'),
      stat('Bočná korekcia', `${fmtSigned(r.windage.mrad, 2)} MRAD`, `${fmtSigned(r.windage.moa, 2)} MOA · ${fmtSigned(wc, 0)} klikov`, 'stat--primary'),
      stat('Pokles / zdvih', `${fmtQ(r.dropM, 'offset', { signed: true })} ${U.offset}`, `snos ${fmtQ(r.windageM, 'offset', { signed: true })} ${U.offset}`),
      stat('Čas letu', `${fmt(r.timeS, 3)} s`, `${fmtQ(r.velocityMs, 'velocity')} ${U.velocity} · Mach ${fmt(r.mach, 2)}`, zone ? `stat--${zone}` : ''),
      stat('Energia', r.energyJ == null ? '—' : `${fmtQ(r.energyJ, 'energy')} ${U.energy}`, `nastrelenie ${fmt(result.zero.angle.mrad, 2)} MRAD`)
    );
    if (zone === 'trans') warnings.push('Cieľ je v transzonickej zóne – výpočet je menej istý.');
    if (zone === 'sub') warnings.push('Strela je na cieli podzvuková.');
  }
  const list = $('result-warnings');
  list.replaceChildren(...warnings.map((w) => el('li', { text: w })));
}

/* ---------- Oranžový štítok fallbackov ---------- */
function renderFallbackBadge(ctx) {
  const { profile, origin } = ctx.resolved;
  const items = OVERRIDABLE.filter((f) => origin[f.path] === ORIGIN_FALLBACK && (!f.adv || ctx.adv));
  const badge = $('fallback-badge');
  if (!items.length) {
    badge.hidden = true;
    badge.replaceChildren();
    return;
  }
  const list = el('ul', { cls: 'fallback-list' });
  for (const f of items) {
    const li = el('li');
    li.append(el('span', { cls: 'fallback-name', text: f.label }), el('span', { text: ` ${f.show(profile)}` }));
    list.append(li);
  }
  const b = profile.bullet;
  badge.replaceChildren(
    el('strong', { text: 'Chýba – použitý nominál:' }),
    list,
    el('p', { cls: 'fallback-extra', text: `Ďalšie nominály profilu: hmotnosť ${massText(b.massGr)}, priemer ${lenText(b.diameterMm)}, dĺžka ${lenText(b.lengthMm)}.` })
  );
  badge.hidden = false;
}

/* ---------- DOPE tabuľka ---------- */
function tableColumns(last) {
  const { ctx, result } = last;
  const sight = ctx.resolved.profile.sight;
  const clickUnit = `kliky ${fmtTrim(sight.clickValue)} ${UNIT_NAME[sight.clickUnit]}`;
  const spin = ctx.adv && ctx.input.spinDrift && result.stability !== null;
  const cor = ctx.adv && ctx.input.coriolis.enabled;
  const U = units();
  const off = (m) => fmtQ(m, 'offset', { signed: true });
  return [
    { h: 'Vzdial.', u: 'm', v: (r) => fmt(r.distanceM, 0) },
    U.distance !== 'm' && { h: 'Vzdial.', u: U.distance, v: (r) => fmtQ(r.distanceM, 'distance') },
    { h: 'Čas', u: 's', v: (r) => fmt(r.timeS, 3) },
    { h: 'Rýchl.', u: U.velocity, v: (r) => fmtQ(r.velocityMs, 'velocity') },
    { h: 'Mach', u: '', v: (r) => fmt(r.mach, 2), zone: true },
    { h: 'Energia', u: U.energy, v: (r) => (r.energyJ == null ? '—' : fmtQ(r.energyJ, 'energy')) },
    { h: 'Pokles', u: U.offset, v: (r) => off(r.dropM) },
    { h: 'Elev.', u: 'MRAD', v: (r) => fmtSigned(r.elevation.mrad, 2), key: true },
    { h: 'Elev.', u: 'MOA', v: (r) => fmtSigned(r.elevation.moa, 2) },
    { h: 'Elev.', u: clickUnit, v: (r) => fmtSigned(clicksOf(r.elevation, sight), 0), key: true },
    { h: 'Snos vetra', u: U.offset, v: (r) => off(r.windDriftM) },
    spin && { h: 'Spin drift', u: U.offset, v: (r) => off(r.spinDriftM) },
    cor && { h: 'Coriolis', u: U.offset, v: (r) => `${off(r.coriolisHorizontalM)} / ${off(r.coriolisVerticalM)}` },
    { h: 'Bočná kor.', u: 'MRAD', v: (r) => fmtSigned(r.windage.mrad, 2), key: true },
    { h: 'Bočná kor.', u: 'MOA', v: (r) => fmtSigned(r.windage.moa, 2) },
    { h: 'Bočná kor.', u: clickUnit, v: (r) => fmtSigned(clicksOf(r.windage, sight), 0), key: true }
  ].filter(Boolean);
}

function renderTable(last) {
  const cols = tableColumns(last);
  const headRow = el('tr');
  for (const c of cols) {
    const th = el('th', { text: c.h, attrs: { scope: 'col' } });
    if (c.u) th.append(el('br'), el('span', { cls: 'unit', text: c.u }));
    headRow.append(th);
  }
  $('dope-head').replaceChildren(headRow);

  const body = $('dope-body');
  if (!last.tableRows.length) {
    const tr = el('tr', { cls: 'empty-row' });
    tr.append(el('td', { text: 'Strela nedoletí na žiadnu vzdialenosť tabuľky.', attrs: { colspan: cols.length } }));
    body.replaceChildren(tr);
    return;
  }
  const rows = last.tableRows.map((r) => {
    const zone = zoneOf(r.mach);
    const tr = el('tr', { cls: zone ? `is-${zone === 'sub' ? 'subsonic' : 'transonic'}` : '' });
    if (r.distanceM === last.ctx.target) tr.classList.add('is-target');
    cols.forEach((c, i) => {
      const cell = el(i === 0 ? 'th' : 'td', { text: c.v(r), attrs: i === 0 ? { scope: 'row' } : undefined });
      if (c.key) cell.classList.add('col-key');
      if (c.zone && zone) cell.append(el('span', { cls: `zone-tag zone-tag--${zone}`, text: zone === 'sub' ? 'podz.' : 'trans.' }));
      tr.append(cell);
    });
    return tr;
  });
  body.replaceChildren(...rows);
}

function tableAsText(sep) {
  const last = state.last;
  if (!last || !last.tableRows.length) return null;
  const cols = tableColumns(last);
  const esc = (s) => (sep === ';' && /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = [...cols.map((c) => (c.u ? `${c.h} [${c.u}]` : c.h)), 'Zóna'];
  const lines = [header.map(esc).join(sep)];
  for (const r of last.tableRows) {
    const z = zoneOf(r.mach);
    lines.push([...cols.map((c) => c.v(r)), z === 'sub' ? 'podzvuková' : z === 'trans' ? 'transzonická' : 'nadzvuková'].map(esc).join(sep));
  }
  return lines.join('\r\n');
}

async function copyTable() {
  const text = tableAsText('\t');
  if (!text) { toast('Najprv vypočítajte tabuľku.', { type: 'warn' }); return; }
  const ok = await copyText(text);
  if (ok) toast('Tabuľka skopírovaná do schránky.');
  else toast('Kopírovanie sa nepodarilo – použite Export CSV.', { type: 'error' });
}

function exportCsv() {
  const text = tableAsText(';');
  if (!text) { toast('Najprv vypočítajte tabuľku.', { type: 'warn' }); return; }
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { attrs: { href: url, download: `balistiqs-dope-${state.last.ctx.preset.id}-${new Date().toISOString().slice(0, 10)}.csv` } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('CSV súbor bol stiahnutý.');
}

function printCard() {
  if (!state.last) { toast('Najprv vypočítajte tabuľku.', { type: 'warn' }); return; }
  toast('Otváram tlačovú kartu…');
  setTimeout(() => window.print(), 50);
}

function renderPrintHeader({ ctx, result }) {
  const p = ctx.resolved.profile;
  const a = result.atmosphere;
  const w = result.wind;
  const box = $('print-header');
  const hobDigits = units().length === 'in' ? 2 : 0;
  box.replaceChildren(
    el('strong', { text: `Balistiqs – DOPE karta · ${ctx.preset.name}` }),
    el('span', { text: `v0 ${qText(result.muzzleVelocityMs, 'velocity')} · BC ${fmt(p.bullet.bc, 3)} ${p.bullet.dragModel} · HOB ${qText(p.sight.heightMm, 'length', { digits: hobDigits })} · nastrelenie ${qText(p.zero.distanceM, 'distance')} · klik ${fmtTrim(p.sight.clickValue)} ${UNIT_NAME[p.sight.clickUnit]}` }),
    el('span', { text: `${qText(a.temperatureC, 'temperature')} · ${qText(a.stationPressureHpa, 'pressure')} (tlak stanice) · ${fmt(a.humidityPct, 0)} % · vietor ${qText(w.speedMs, 'windSpeed', { digits: 1 })} z ${hourLabel(w.directionDeg)} · sklon ${fmt(result.inclineDeg, 0)}° · ${new Date().toLocaleDateString('sk-SK')}` })
  );
}

/* ---------- Stabilita ---------- */
function renderStability(result) {
  const out = $('sg-out');
  out.classList.remove('sg--stable', 'sg--marginal', 'sg--unstable');
  if (!result.stability) {
    out.textContent = '— (chýbajú údaje strely)';
    return;
  }
  const { sg, status } = result.stability;
  const label = { stable: 'stabilná', marginal: 'hraničná', unstable: 'nestabilná' }[status];
  out.textContent = `${fmt(sg, 2)} – ${label}`;
  out.classList.add(`sg--${status}`);
}

/* ---------- Graf trajektórie ---------- */
function niceTicks(min, max, count) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const ticks = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-9; t += step) ticks.push(Math.round(t / step) * step);
  return ticks;
}

const CH = { W: 640, H: 300, L: 54, R: 14, T: 16, B: 40 };

function renderChart({ dense, ctx }) {
  const svg = $('trajectory-chart');
  svg.replaceChildren();
  // Na úzkom displeji menší viewBox, aby text v grafe zostal čitateľný.
  const boxW = svg.parentElement?.clientWidth || 640;
  CH.W = boxW < 520 ? 400 : 640;
  CH.H = boxW < 520 ? 280 : 300;
  CH.L = boxW < 520 ? 46 : 54;
  svg.setAttribute('viewBox', `0 0 ${CH.W} ${CH.H}`);
  const rows = dense.rows;
  if (rows.length < 2) {
    svg.append(svgEl('text', { x: CH.W / 2, y: CH.H / 2, 'text-anchor': 'middle', class: 'chart-label' }, 'Nedostatok údajov pre graf.'));
    state.chart = null;
    return;
  }
  const pw = CH.W - CH.L - CH.R;
  const ph = CH.H - CH.T - CH.B;
  const maxD = rows[rows.length - 1].distanceM;
  // Os y v jednotkách odchýlky profilu (cm / mm / in), os x v jednotkách vzdialenosti (m / yd).
  const U = units();
  const kD = conv(1, 'distance');
  const ys = rows.map((r) => conv(r.dropM, 'offset'));
  const offDigits = UNIT_DIGITS[U.offset] ?? 1;
  let yMin = Math.min(0, ...ys);
  let yMax = Math.max(0, ...ys);
  const span = yMax - yMin || 1;
  yMin -= span * 0.08;
  yMax += span * 0.14;
  const sx = (d) => CH.L + (d / maxD) * pw;
  const sy = (y) => CH.T + ((yMax - y) / (yMax - yMin)) * ph;

  // Zóny rýchlosti
  const iT = rows.findIndex((r) => r.mach < 1.2);
  const iS = rows.findIndex((r) => r.mach < 0.8);
  if (iT >= 0) {
    const x1 = sx(rows[iT].distanceM);
    const x2 = iS >= 0 ? sx(rows[iS].distanceM) : CH.L + pw;
    svg.append(svgEl('rect', { x: x1, y: CH.T, width: Math.max(0, x2 - x1), height: ph, class: 'chart-zone chart-zone--trans' }));
    svg.append(svgEl('text', { x: x1 + 4, y: CH.T + 12, class: 'chart-zone-label' }, 'transzonická'));
  }
  if (iS >= 0) {
    const x1 = sx(rows[iS].distanceM);
    svg.append(svgEl('rect', { x: x1, y: CH.T, width: Math.max(0, CH.L + pw - x1), height: ph, class: 'chart-zone chart-zone--sub' }));
    svg.append(svgEl('text', { x: x1 + 4, y: CH.T + 24, class: 'chart-zone-label' }, 'podzvuková'));
  }

  // Mriežka a osi
  for (const t of niceTicks(0, maxD * kD, 6)) {
    const xt = sx(t / kD);
    svg.append(svgEl('line', { x1: xt, x2: xt, y1: CH.T, y2: CH.T + ph, class: 'chart-grid' }));
    svg.append(svgEl('text', { x: xt, y: CH.T + ph + 16, 'text-anchor': 'middle', class: 'chart-label' }, fmt(t, 0)));
  }
  for (const t of niceTicks(yMin, yMax, 5)) {
    svg.append(svgEl('line', { x1: CH.L, x2: CH.L + pw, y1: sy(t), y2: sy(t), class: 'chart-grid' }));
    svg.append(svgEl('text', { x: CH.L - 6, y: sy(t) + 4, 'text-anchor': 'end', class: 'chart-label' }, fmt(t, Math.abs(t) < 10 && t % 1 ? 1 : 0)));
  }
  svg.append(svgEl('text', { x: CH.L + pw, y: CH.H - 6, 'text-anchor': 'end', class: 'chart-axis' }, `vzdialenosť [${U.distance}]`));
  svg.append(svgEl('text', { x: 6, y: CH.T + 4, class: 'chart-axis' }, U.offset));
  svg.append(svgEl('rect', { x: CH.L, y: CH.T, width: pw, height: ph, class: 'chart-frame' }));

  // Zámerná priamka
  svg.append(svgEl('line', { x1: CH.L, x2: CH.L + pw, y1: sy(0), y2: sy(0), class: 'chart-los' }));
  svg.append(svgEl('text', { x: CH.L + pw - 4, y: sy(0) - 5, 'text-anchor': 'end', class: 'chart-los-label' }, 'zámerná'));

  // Cieľ
  if (ctx.target <= maxD) {
    svg.append(svgEl('line', { x1: sx(ctx.target), x2: sx(ctx.target), y1: CH.T, y2: CH.T + ph, class: 'chart-target' }));
  }

  // Dráha
  const d = rows.map((r, i) => `${i ? 'L' : 'M'}${sx(r.distanceM).toFixed(2)},${sy(ys[i]).toFixed(2)}`).join('');
  svg.append(svgEl('path', { d, class: 'chart-path' }));

  // Priesečníky so zámernou (popisky striedavo nižšie, aby sa neprekrývali)
  let crossings = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = ys[i - 1];
    const b = ys[i];
    if ((a < 0 && b >= 0) || (a >= 0 && b < 0 && i > 1)) {
      const x = rows[i - 1].distanceM + ((0 - a) / (b - a)) * (rows[i].distanceM - rows[i - 1].distanceM);
      svg.append(svgEl('circle', { cx: sx(x), cy: sy(0), r: 4.5, class: 'chart-cross' }));
      svg.append(svgEl('text', { x: sx(x), y: sy(0) + 18 + (crossings % 2) * 14, 'text-anchor': 'middle', class: 'chart-mark-label' }, qText(x, 'distance')));
      crossings++;
    }
  }

  // Vrchol
  let iMax = 0;
  ys.forEach((y, i) => { if (y > ys[iMax]) iMax = i; });
  if (iMax > 0 && iMax < rows.length - 1) {
    const r = rows[iMax];
    svg.append(svgEl('circle', { cx: sx(r.distanceM), cy: sy(ys[iMax]), r: 4.5, class: 'chart-apex' }));
    svg.append(svgEl('text', { x: sx(r.distanceM), y: sy(ys[iMax]) - 9, 'text-anchor': 'middle', class: 'chart-mark-label' },
      `max ${fmtSigned(ys[iMax], offDigits)} ${U.offset} @ ${qText(r.distanceM, 'distance')}`));
  }

  // Kurzor
  const cursor = svgEl('g', { class: 'chart-cursor', visibility: 'hidden' });
  const cLine = svgEl('line', { y1: CH.T, y2: CH.T + ph, class: 'chart-cursor-line' });
  const cDot = svgEl('circle', { r: 5, class: 'chart-cursor-dot' });
  const cBg = svgEl('rect', { rx: 6, class: 'chart-tip-bg', height: 22 });
  const cText = svgEl('text', { class: 'chart-tip' });
  cursor.append(cLine, cDot, cBg, cText);
  svg.append(cursor);

  state.chart = { rows, ys, sx, sy, maxD, pw, cursor, cLine, cDot, cBg, cText, index: -1, sight: ctx.resolved.profile.sight };
}

function showChartAt(index) {
  const c = state.chart;
  if (!c) return;
  const i = Math.max(0, Math.min(c.rows.length - 1, index));
  c.index = i;
  const r = c.rows[i];
  const x = c.sx(r.distanceM);
  const y = c.sy(c.ys[i]);
  const U = units();
  const drop = `${fmtQ(r.dropM, 'offset', { signed: true })} ${U.offset}`;
  c.cLine.setAttribute('x1', x);
  c.cLine.setAttribute('x2', x);
  c.cDot.setAttribute('cx', x);
  c.cDot.setAttribute('cy', y);
  const label = `${qText(r.distanceM, 'distance')} · ${drop} · ${fmtSigned(r.elevation.mrad, 2)} MRAD`;
  c.cText.textContent = label;
  const w = label.length * 6.6 + 14;
  const tx = Math.min(Math.max(CH.L, x - w / 2), CH.W - CH.R - w);
  const ty = y > CH.T + 40 ? y - 34 : y + 12;
  c.cBg.setAttribute('x', tx);
  c.cBg.setAttribute('y', ty);
  c.cBg.setAttribute('width', w);
  c.cText.setAttribute('x', tx + 7);
  c.cText.setAttribute('y', ty + 15);
  c.cursor.setAttribute('visibility', 'visible');
  const zone = zoneOf(r.mach);
  $('chart-readout').textContent = `${qText(r.distanceM, 'distance')}: pokles ${drop}, korekcia ${fmtSigned(r.elevation.mrad, 2)} MRAD `
    + `(${fmtSigned(clicksOf(r.elevation, c.sight), 0)} klikov), ${qText(r.velocityMs, 'velocity')}, Mach ${fmt(r.mach, 2)}`
    + (zone === 'trans' ? ' – transzonická zóna' : zone === 'sub' ? ' – podzvuková' : '');
}

function initChart() {
  const svg = $('trajectory-chart');
  const fromEvent = (e) => {
    const c = state.chart;
    if (!c) return;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * CH.W;
    const d = ((x - CH.L) / c.pw) * c.maxD;
    let best = 0;
    for (let i = 1; i < c.rows.length; i++) {
      if (Math.abs(c.rows[i].distanceM - d) < Math.abs(c.rows[best].distanceM - d)) best = i;
    }
    showChartAt(best);
  };
  svg.addEventListener('pointerdown', (e) => {
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* pointer už nie je aktívny */ }
    fromEvent(e);
  });
  svg.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.buttons) fromEvent(e);
  });
  svg.addEventListener('keydown', (e) => {
    const c = state.chart;
    if (!c) return;
    const stepIdx = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowRight') showChartAt((c.index < 0 ? 0 : c.index) + stepIdx);
    else if (e.key === 'ArrowLeft') showChartAt((c.index < 0 ? 0 : c.index) - stepIdx);
    else if (e.key === 'Home') showChartAt(0);
    else if (e.key === 'End') showChartAt(c.rows.length - 1);
    else return;
    e.preventDefault();
  });
}

/* ---------- Ciferník vetra ---------- */
const DIAL = { cx: 110, cy: 110, r: 96 };

function hourLabel(deg) {
  const h = deg / 30;
  if (Math.abs(h - Math.round(h)) < 1e-9) return `${Math.round(h) % 12 || 12} h`;
  return `≈ ${fmt(h || 12, 1)} h`;
}

function polar(deg, radius) {
  const a = (deg * Math.PI) / 180;
  return { x: DIAL.cx + radius * Math.sin(a), y: DIAL.cy - radius * Math.cos(a) };
}

function buildDial() {
  const svg = $('wind-dial');
  const defs = svgEl('defs');
  const marker = svgEl('marker', { id: 'dial-arrowhead', viewBox: '0 0 10 10', refX: 7, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
  marker.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: 'dial-arrowhead' }));
  defs.append(marker);
  svg.append(defs);
  svg.append(svgEl('circle', { cx: DIAL.cx, cy: DIAL.cy, r: DIAL.r, class: 'dial-face' }));
  svg.append(svgEl('circle', { cx: DIAL.cx, cy: DIAL.cy, r: DIAL.r - 30, class: 'dial-inner' }));
  for (let m = 0; m < 60; m++) {
    const big = m % 5 === 0;
    const p1 = polar(m * 6, DIAL.r - 2);
    const p2 = polar(m * 6, DIAL.r - (big ? 10 : 5));
    svg.append(svgEl('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: big ? 'dial-tick dial-tick--big' : 'dial-tick' }));
  }
  for (let h = 1; h <= 12; h++) {
    const p = polar(h * 30, DIAL.r - 21);
    svg.append(svgEl('text', { x: p.x, y: p.y + 5, 'text-anchor': 'middle', class: 'dial-hour', 'data-hour': h }, h));
  }
  svg.append(svgEl('text', { x: DIAL.cx, y: DIAL.cy - 40, 'text-anchor': 'middle', class: 'dial-caption' }, 'cieľ ↑'));
  svg.append(svgEl('line', { id: 'dial-arrow', class: 'dial-arrow', 'marker-end': 'url(#dial-arrowhead)' }));
  svg.append(svgEl('circle', { cx: DIAL.cx, cy: DIAL.cy, r: 5, class: 'dial-center' }));

  const setFromPointer = (e) => {
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 220 - DIAL.cx;
    const y = ((e.clientY - rect.top) / rect.height) * 220 - DIAL.cy;
    if (Math.hypot(x, y) < 12) return;
    const deg = (Math.atan2(x, -y) * 180) / Math.PI;
    setWindAngle(((Math.round(deg / 30) * 30) % 360 + 360) % 360, { fromDial: true });
  };
  svg.addEventListener('click', setFromPointer);
  svg.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 5 : 30;
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = state.windAngle + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = state.windAngle - step;
    else if (e.key === 'Home') next = 0;
    if (next === null) return;
    e.preventDefault();
    setWindAngle(((next % 360) + 360) % 360, { fromDial: true });
  });
}

function updateDial() {
  const deg = state.windAngle;
  const speed = Number(val('wind-speed').replace(',', '.')) || 0;
  const from = polar(deg, DIAL.r - 36);
  const to = polar(deg + 180, DIAL.r - 36);
  const arrow = $('dial-arrow');
  arrow.setAttribute('x1', from.x);
  arrow.setAttribute('y1', from.y);
  arrow.setAttribute('x2', to.x);
  arrow.setAttribute('y2', to.y);
  arrow.classList.toggle('is-calm', speed <= 0);
  document.querySelectorAll('#wind-dial .dial-hour').forEach((t) => {
    t.classList.toggle('is-active', Number(t.dataset.hour) * 30 % 360 === deg);
  });

  let desc;
  try {
    const w = windComponents({ speedMs: speed, angleDeg: deg });
    const cross = w.crossMs === 0 ? 'bez bočnej zložky' : `bočný ${fmt(Math.abs(w.crossMs), 1)} m/s ${w.crossMs > 0 ? 'sprava' : 'zľava'}`;
    const head = w.headMs === 0 ? '' : ` · ${w.headMs > 0 ? 'protivietor' : 'zadný'} ${fmt(Math.abs(w.headMs), 1)} m/s`;
    desc = speed > 0 ? `${hourLabel(deg)} · ${fmt(deg, 0)}° – ${cross}${head}` : `${hourLabel(deg)} · ${fmt(deg, 0)}° – bezvetrie`;
  } catch (e) {
    desc = `${hourLabel(deg)} · ${fmt(deg, 0)}°`;
  }
  $('wind-readout').textContent = desc;
  const svg = $('wind-dial');
  svg.setAttribute('aria-valuenow', String(Math.round(deg)));
  svg.setAttribute('aria-valuetext', desc);
}

function setWindAngle(deg, { fromDial = false } = {}) {
  state.windAngle = deg;
  if (fromDial) $('wind-angle').value = String(deg);
  updateDial();
  if (fromDial) {
    saveForm();
    scheduleCalc();
  }
}

/* ---------- PBR / GEE ---------- */
function runPbr(e) {
  e.preventDefault();
  try {
    const { input } = buildInput();
    const tol = val('pbr-tolerance') || '4';
    const p = pointBlankRange(input, tol);
    state.pbr = p;
    const out = $('pbr-out');
    const U = units();
    const dist = (m) => qText(m, 'distance');
    out.replaceChildren(
      stat('Odporúčané nastrelenie (GEE)', dist(p.farZeroM), `uhol ${fmt(p.zeroAngle.mrad, 2)} MRAD`, 'stat--primary'),
      stat(`Rozsah zóny ±${fmtQ(p.toleranceM, 'offset')} ${U.offset}`, `${fmtQ(p.startM, 'distance')} – ${dist(p.endM)}`, `dĺžka ${dist(p.lengthM)}`),
      stat('Blízky nulový bod', dist(p.nearZeroM), `vrchol ${qText(p.apexHeightM, 'offset', { signed: true })} @ ${dist(p.apexM)}`),
      stat(`Kontrola na ${U.distance === 'm' ? dist(100) : `100 m (${dist(100)})`}`, p.heightAt100Cm == null ? '—' : qText(p.heightAt100Cm / 100, 'offset', { signed: true }), 'zásah nad zámerným bodom')
    );
    out.hidden = false;
    $('pbr-apply').hidden = false;
    saveForm();
    toast(`PBR: ${fmtQ(p.startM, 'distance')}–${dist(p.endM)}, nastrelenie ${dist(p.farZeroM)}.`);
  } catch (err) {
    const msg = err instanceof BallisticsError ? err.message : 'PBR sa nepodarilo vypočítať.';
    if (!(err instanceof BallisticsError)) console.error(err);
    toast(msg, { type: 'error', duration: 5000 });
  }
}

function applyPbr() {
  if (!state.pbr) return;
  $('zero-distance').value = String(Math.round(state.pbr.farZeroM));
  $('zero-offset').value = '0';
  saveForm();
  calculate();
  toast(`Nastrelenie nastavené na ${fmt(Math.round(state.pbr.farZeroM), 0)} m.`);
}

/* ---------- Truing ---------- */
function runTruing(e) {
  e.preventDefault();
  const kind = e.submitter?.value === 'bc' ? 'bc' : 'v0';
  const distance = val('truing-distance');
  const corr = val('truing-correction');
  if (!distance || !corr) {
    toast('Zadajte vzdialenosť aj skutočnú korekciu.', { type: 'warn' });
    return;
  }
  try {
    const { input, resolved } = buildInput();
    const obs = { distanceM: distance, observedCorrection: { value: Number(corr.replace(',', '.')), unit: 'mrad' } };
    const r = kind === 'v0' ? trueMuzzleVelocity(input, obs) : trueBallisticCoefficient(input, obs);
    const p = resolved.profile;
    const text = kind === 'v0'
      ? `Navrhovaná v0: ${qText(r.muzzleVelocityMs, 'velocity', { digits: 1 })} (teraz ${qText(p.muzzleVelocityMs, 'velocity', { digits: 1 })}).`
      : `Navrhované BC: ${fmt(r.bc, 3)} ${p.bullet.dragModel} (teraz ${fmt(p.bullet.bc, 3)}).`;
    const out = $('truing-out');
    out.textContent = text + (r.lowSensitivity ? ' Pozor: vzdialenosť je blízko nastrelenia, výsledok je neistý.' : '');
    out.hidden = false;
    state.truing = { kind, value: kind === 'v0' ? r.muzzleVelocityMs : r.bc, dragModel: p.bullet.dragModel };
    $('truing-apply').hidden = false;
    toast(text);
  } catch (err) {
    const msg = err instanceof BallisticsError ? err.message : 'Truing sa nepodaril.';
    if (!(err instanceof BallisticsError)) console.error(err);
    toast(msg, { type: 'error', duration: 5000 });
  }
}

function applyTruing() {
  const t = state.truing;
  if (!t) return;
  if (t.kind === 'v0') {
    $('mv').value = String(Math.round(t.value * 10) / 10);
  } else {
    $('bc').value = String(Math.round(t.value * 1000) / 1000);
    $('drag-model').value = t.dragModel;
  }
  saveForm();
  calculate();
  toast(t.kind === 'v0' ? 'Upravená v0 použitá.' : 'Upravené BC použité.');
}

/* ---------- Režimy a rýchly štart ---------- */
function applyAdvanced(on) {
  document.querySelectorAll('[data-adv]').forEach((n) => { n.hidden = !on; });
}

function applyZeroSame() {
  $('zero-atm-fields').hidden = $('zero-same').checked;
  updateZeroProfileNote(currentEntry());
}

/** Oznam, že pri „Rovnaká ako aktuálna“ sa aj tak použijú podmienky nastrelenia uložené v profile. */
function updateZeroProfileNote(entry) {
  const note = $('zero-profile-note');
  if (!note) return;
  const z = entry?.user?.zeroAtm;
  const show = $('zero-same').checked && z?.enabled === true;
  note.hidden = !show;
  if (!show) { note.textContent = ''; return; }
  const parts = [];
  if (z.temperatureC != null) parts.push(qText(z.temperatureC, 'temperature'));
  if (z.pressureHpa != null) parts.push(`${qText(z.pressureHpa, 'pressure')} (${z.pressureType === 'qnh' ? 'QNH' : 'stanica'})`);
  if (z.humidityPct != null) parts.push(`${fmt(z.humidityPct, 0)} %`);
  if (z.altitudeM != null) parts.push(`${fmtTrim(z.altitudeM)} m n. m.`);
  note.textContent = `Profil „${entry.name}“ má uložené podmienky nastrelenia${parts.length ? ` (${parts.join(', ')})` : ''} – používajú sa tie, nie aktuálna atmosféra. Ak ich chcete prepísať, odškrtnite túto voľbu a zadajte vlastné.`;
}

let calcTimer = null;
function scheduleCalc() {
  clearTimeout(calcTimer);
  calcTimer = setTimeout(() => calculate(), 300);
}

function initBallistics() {
  if (!$('ballistics-form')) return;
  fillProfileSelect();
  buildDial();
  initChart();
  initHelp();

  const restored = restoreForm();
  if (!getEntry($('profile').value)) $('profile').value = PRESETS[0].id;
  applyProfile(currentEntry(), { reset: !restored });
  const angle = Number(val('wind-angle').replace(',', '.'));
  state.windAngle = Number.isFinite(angle) && val('wind-angle') !== '' ? ((angle % 360) + 360) % 360 : 90;
  $('wind-angle').value = String(state.windAngle);
  updateDial();

  const adv = storage.get(STORAGE_ADVANCED) === '1';
  $('advanced-toggle').checked = adv;
  applyAdvanced(adv);
  applyZeroSame();

  const qs = $('quickstart');
  qs.hidden = storage.get(STORAGE_QUICKSTART) === '1';

  // Udalosti formulára
  const form = $('ballistics-form');
  const onEdit = debounce(() => saveForm(), 200);
  form.addEventListener('input', (e) => {
    if (e.target.id === 'wind-angle') {
      const v = Number(val('wind-angle').replace(',', '.'));
      if (Number.isFinite(v) && v >= 0 && v <= 360) setWindAngle(v % 360);
    }
    if (e.target.id === 'wind-speed') updateDial();
    onEdit();
    scheduleCalc();
  });
  form.addEventListener('change', (e) => {
    if (e.target.id === 'profile') {
      const p = currentEntry();
      applyProfile(p, { reset: true });
      state.pbr = null;
      $('pbr-out').hidden = true;
      $('pbr-apply').hidden = true;
      saveForm();
      calculate();
      toast(`Načítaný ${p.name}. Vlastné hodnoty boli vymazané.`);
      return;
    }
    if (e.target.id === 'zero-same') applyZeroSame();
    saveForm();
    scheduleCalc();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(calcTimer);
    saveForm();
    calculate({ notify: true });
  });

  $('advanced-toggle').addEventListener('change', (e) => {
    const on = e.target.checked;
    storage.set(STORAGE_ADVANCED, on ? '1' : '0');
    applyAdvanced(on);
    calculate();
    toast(on ? 'Pokročilé meteo a korekcie zapnuté.' : 'Základný režim – pokročilé korekcie sa nepočítajú.');
  });

  document.querySelector('[data-action="close-quickstart"]').addEventListener('click', () => {
    qs.hidden = true;
    storage.set(STORAGE_QUICKSTART, '1');
    toast('Rýchly štart skrytý – nájdete ho pod tlačidlom „Rýchly štart“.');
  });
  document.querySelector('[data-action="show-quickstart"]').addEventListener('click', () => {
    qs.hidden = false;
    storage.set(STORAGE_QUICKSTART, '0');
    qs.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Rýchly štart zobrazený.');
  });

  document.querySelector('[data-action="copy-table"]').addEventListener('click', copyTable);
  document.querySelector('[data-action="export-csv"]').addEventListener('click', exportCsv);
  document.querySelector('[data-action="print-card"]').addEventListener('click', printCard);
  $('pbr-form').addEventListener('submit', runPbr);
  $('pbr-apply').addEventListener('click', applyPbr);
  $('truing-form').addEventListener('submit', runTruing);
  $('truing-apply').addEventListener('click', applyTruing);
  $('pbr-tolerance').addEventListener('change', saveForm);
  window.addEventListener('resize', debounce(() => { if (state.last) renderChart(state.last); }, 200));

  calculate();
}

/* =========================================================
   Záložka Terč – kalibrácia a nastreľovanie
   ========================================================= */
const STORAGE_TARGET = 'balistiqs.target.v1';
const MOA_RAD = Math.PI / 10800;       // True MOA
const IPHY_RAD = 0.0254 / 91.44;       // Shooter's MOA
const TG_HALF = 100;                    // polovičná šírka terča v jednotkách SVG
const TG_SPANS = [5, 10, 15, 25, 50, 100, 200, 500];
const TG_EPS_CM = 0.05;                 // menší posun sa považuje za nulový

let targetReady = false;
const tg = { mode: 'optic', bg: 'grid', poi: { x: 0, y: 0 }, autoSpan: 10, dragging: false, transferAim: null };

const tgEl = (id) => document.getElementById(id);
function tgNum(id, def) {
  const raw = val(id);
  const n = Number(raw.replace(',', '.'));
  return raw !== '' && Number.isFinite(n) ? n : def;
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const round1 = (x) => Math.round(x * 10) / 10;

function tgRadio(name) {
  return document.querySelector(`#panel-target input[name="${name}"]:checked`)?.value;
}

function tgDistance() {
  return clamp(tgNum('tg-distance', 100), 1, 1500);
}

function tgAim() {
  return clamp(tgNum('tg-aim', 0), -100, 100);
}

/** Slovenský tvar slova „klik“. */
function clicksWord(n) {
  const a = Math.abs(n);
  if (a === 1) return 'klik';
  if (a >= 2 && a <= 4) return 'kliky';
  return 'klikov';
}

/* ---------- Hodnota kliku ---------- */
function parseClickSpec(spec, moaType) {
  const [kind, a, b] = String(spec).split(':');
  const v = Number(a);
  if (kind === 'mrad' && v > 0) return { rad: v * 1e-3, label: `${fmtTrim(v)} MRAD` };
  if (kind === 'moa' && v > 0) {
    const iphy = moaType === 'iphy';
    return { rad: v * (iphy ? IPHY_RAD : MOA_RAD), label: `${fmtTrim(v)} ${iphy ? 'IPHY' : 'MOA'}` };
  }
  if (kind === 'mm' && v > 0 && Number(b) > 0) {
    return { rad: Math.atan(v / 1000 / Number(b)), label: v % 10 === 0 ? `${fmtTrim(v / 10)} cm / ${fmtTrim(Number(b))} m` : `${fmtTrim(v)} mm / ${fmtTrim(Number(b))} m` };
  }
  return null;
}

function currentClick() {
  const moaType = tgRadio('tgMoa') || 'moa';
  if (tg.mode === 'optic') {
    const sel = tgEl('tg-optic-click').value;
    if (sel !== 'custom') return parseClickSpec(sel, moaType);
    return parseClickSpec(`${tgEl('tg-optic-unit').value}:${tgNum('tg-optic-value', NaN)}`, moaType);
  }
  if (tg.mode === 'dot') {
    const sel = tgEl('tg-dot-click').value;
    if (sel !== 'custom') return parseClickSpec(sel, moaType);
    return parseClickSpec(`mm:${tgNum('tg-dot-mm', NaN)}:${tgNum('tg-dot-m', NaN)}`, moaType);
  }
  return null;
}

function sightRadius() {
  const sel = tgEl('tg-radius').value;
  const r = sel === 'custom' ? tgNum('tg-radius-custom', NaN) : Number(sel);
  return Number.isFinite(r) && r >= 20 && r <= 2000 ? r : null;
}

/* ---------- Výpočty korekcie ---------- */
/** Požadovaný posun zásahu (cm) a zodpovedajúce uhly. */
function tgCorrection() {
  const D = tgDistance();
  const aim = tgAim();
  const dx = -tg.poi.x;
  const dy = aim - tg.poi.y;
  return { D, aim, dx, dy, angV: Math.atan2(dy / 100, D), angH: Math.atan2(dx / 100, D) };
}

function clickSolution(deltaCm, D, click) {
  const angle = Math.atan2(deltaCm / 100, D);
  const exact = angle / click.rad;
  const rounded = Math.round(exact);
  const achievedCm = D * 100 * Math.tan(rounded * click.rad);
  return { angle, exact, rounded, residualCm: deltaCm - achievedCm };
}

const dirV = (d) => (d > 0 ? 'HORE' : 'DOLE');
const dirH = (d) => (d > 0 ? 'VPRAVO' : 'VĽAVO');

/** Mechanické mieridlá: posun časti mieridiel (mm) pre posun zásahu deltaCm na D m. */
function ironSolution(deltaCm, D, R, part, axis) {
  const exactMm = (R * (deltaCm / 100)) / D;      // podobnosť trojuholníkov, + = v smere posunu zásahu
  const shown = sightShiftMm(deltaCm / 100, D, R); // zaokrúhlené na 0,01 mm
  const poiDir = axis === 'v' ? dirV(deltaCm) : dirH(deltaCm);
  const oppDir = axis === 'v' ? dirV(-deltaCm) : dirH(-deltaCm);
  return {
    exactMm,
    mm: Math.abs(shown),
    rearDir: poiDir,                 // Rear Same
    frontDir: oppDir,                // Front Opposite
    partDir: part === 'front' ? oppDir : poiDir
  };
}

/** Krátky textový opis korekcie v aktuálnom režime (pre prepočet). */
function describeShift(deltaCm, D, axis) {
  if (Math.abs(deltaCm) < TG_EPS_CM) return 'bez korekcie';
  if (tg.mode === 'iron') {
    const R = sightRadius();
    if (!R) return '— (zadajte zámernú dĺžku)';
    const part = tgRadio('tgIronPart') || 'rear';
    const s = ironSolution(deltaCm, D, R, part, axis);
    return `${part === 'front' ? 'muška' : 'cieľnik'} ${s.partDir} ${fmt(s.mm, 2)} mm`;
  }
  const click = currentClick();
  if (!click) return '— (zadajte hodnotu kliku)';
  const c = clickSolution(deltaCm, D, click);
  const dir = axis === 'v' ? dirV(deltaCm) : dirH(deltaCm);
  return `${dir} ${Math.abs(c.rounded)} ${clicksWord(c.rounded)} (presne ${fmt(Math.abs(c.exact), 2)})`;
}

/* ---------- Výstup korekcie ---------- */
function tgBlock(title, main, subs, cls) {
  const box = el('div', { cls: 'tg-block' + (cls ? ' ' + cls : '') });
  box.append(el('span', { cls: 'tg-block-title', text: title }), el('strong', { cls: 'tg-block-main', text: main }));
  for (const s of subs.filter(Boolean)) box.append(el('span', { cls: 'tg-block-sub', text: s }));
  return box;
}

function renderTargetResults() {
  const out = tgEl('tg-results');
  const c = tgCorrection();
  const blocks = [];
  const pill = tgEl('tg-click-label');

  if (tg.mode === 'iron') {
    const R = sightRadius();
    const part = tgRadio('tgIronPart') || 'rear';
    pill.textContent = R ? `Zámerná ${fmtTrim(R)} mm` : 'Zámerná —';
    if (!R) {
      out.replaceChildren(tgBlock('Chyba', 'Zadajte zámernú dĺžku 20–2000 mm', [], 'tg-block--warn'));
      renderFors(c, null);
      return;
    }
    const per = tgNum('tg-micro', NaN);
    const frontH = tgNum('tg-front-height', NaN);
    for (const [axis, delta, title] of [['v', c.dy, 'Výška'], ['h', c.dx, 'Strana']]) {
      if (Math.abs(delta) < TG_EPS_CM) {
        blocks.push(tgBlock(title, 'Bez korekcie', [], 'tg-block--ok'));
        continue;
      }
      const s = ironSolution(delta, c.D, R, part, axis);
      const partName = part === 'front' ? 'Muška' : 'Cieľnik';
      const otherName = part === 'front' ? 'cieľnik' : 'muška';
      const subs = [
        `Zásah posunúť ${axis === 'v' ? dirV(delta) : dirH(delta)} o ${fmt(Math.abs(delta), 1)} cm · presne ${fmt(Math.abs(s.exactMm), 3)} mm`,
        `Alternatíva: ${otherName} ${part === 'front' ? s.rearDir : s.frontDir} ${fmt(s.mm, 2)} mm`
      ];
      if (per > 0) {
        const exact = Math.abs(s.exactMm) / per;
        const n = Math.round(exact);
        const residualCm = ((Math.abs(s.exactMm) - n * per) / R) * c.D * 100 * Math.sign(delta);
        subs.push(`Mikrometer: ${n} ${clicksWord(n)} po ${fmtTrim(per)} mm (presne ${fmt(exact, 2)}) · zvyšková chyba ${fmtSigned(residualCm, 1)} cm`);
      }
      if (axis === 'v' && part === 'front' && frontH > 0) {
        const newH = frontH - s.exactMm;
        subs.push(newH > 0
          ? `Nová výška mušky: ${fmt(newH, 2)} mm (${s.exactMm > 0 ? 'znížiť' : 'zvýšiť'} o ${fmt(s.mm, 2)} mm)`
          : `Muška by musela byť nižšia ako 0 mm – korigujte cieľnikom.`);
      }
      blocks.push(tgBlock(title, `${partName} ${s.partDir} ${fmt(s.mm, 2)} mm`, subs, 'tg-block--primary'));
    }
    out.replaceChildren(...blocks);
    renderFors(c, part);
    return;
  }

  const click = currentClick();
  pill.textContent = click ? `Klik: ${click.label}` : 'Klik: —';
  if (!click) {
    out.replaceChildren(tgBlock('Chyba', 'Zadajte platnú hodnotu kliku', [], 'tg-block--warn'));
    return;
  }
  for (const [axis, delta, title] of [['v', c.dy, 'Výška'], ['h', c.dx, 'Strana']]) {
    if (Math.abs(delta) < TG_EPS_CM) {
      blocks.push(tgBlock(title, 'Bez korekcie', [], 'tg-block--ok'));
      continue;
    }
    const s = clickSolution(delta, c.D, click);
    const dir = axis === 'v' ? dirV(delta) : dirH(delta);
    const n = Math.abs(s.rounded);
    blocks.push(tgBlock(title, `${dir} ${n} ${clicksWord(n)}`, [
      `presne ${fmt(Math.abs(s.exact), 2)} kliku · posun ${fmt(Math.abs(delta), 1)} cm`,
      `${fmt(Math.abs(s.angle) * 1000, 2)} MRAD · ${fmt(Math.abs(s.angle) / MOA_RAD, 2)} MOA · ${fmt(Math.abs(s.angle) / IPHY_RAD, 2)} IPHY`,
      n === 0 ? 'Posun je menší ako pol kliku.' : `zvyšková chyba po zaokrúhlení: ${fmtSigned(s.residualCm, 1)} cm`
    ], 'tg-block--primary'));
  }
  out.replaceChildren(...blocks);
}

/* ---------- Schéma FORS ---------- */
function renderFors(c, part) {
  const svg = tgEl('fors-svg');
  if (!svg) return;
  svg.replaceChildren();
  const defs = svgEl('defs');
  const m = svgEl('marker', { id: 'fors-arrowhead', viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
  m.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: 'fors-head' }));
  defs.append(m);
  svg.append(defs);

  const y0 = 75;
  const s = Math.abs(c.dy) < TG_EPS_CM ? 0 : Math.sign(c.dy); // +1 = zásah treba posunúť hore
  // Zámerná priamka, oko, cieľnik, muška, terč
  svg.append(svgEl('line', { x1: 24, y1: y0, x2: 336, y2: y0, class: 'fors-los' }));
  svg.append(svgEl('circle', { cx: 22, cy: y0, r: 9, class: 'fors-eye' }));
  svg.append(svgEl('circle', { cx: 25, cy: y0, r: 3.5, class: 'fors-pupil' }));
  const rearCls = part === 'rear' ? 'fors-part is-active' : 'fors-part';
  const frontCls = part === 'front' ? 'fors-part is-active' : 'fors-part';
  svg.append(svgEl('rect', { x: 72, y: y0 - 16, width: 7, height: 32, class: rearCls }));
  svg.append(svgEl('rect', { x: 85, y: y0 - 16, width: 7, height: 32, class: rearCls }));
  svg.append(svgEl('rect', { x: 196, y: y0 - 2, width: 7, height: 36, class: frontCls }));
  svg.append(svgEl('rect', { x: 330, y: 22, width: 10, height: 106, class: 'fors-target' }));
  svg.append(svgEl('line', { x1: 326, y1: y0, x2: 344, y2: y0, class: 'fors-center' }));
  // Popisky častí vždy na strane opačnej k šípke, aby sa neprekrývali
  svg.append(svgEl('text', { x: 82, y: s >= 0 ? y0 + 34 : y0 - 22, 'text-anchor': 'middle', class: 'fors-label' }, 'cieľnik (R)'));
  svg.append(svgEl('text', { x: 200, y: s > 0 ? y0 - 10 : y0 + 50, 'text-anchor': 'middle', class: 'fors-label' }, 'muška (F)'));
  svg.append(svgEl('text', { x: 335, y: 145, 'text-anchor': 'middle', class: 'fors-label' }, 'terč'));

  const desc = tgEl('fors-desc');
  if (s === 0) {
    svg.append(svgEl('circle', { cx: 335, cy: y0, r: 5, class: 'fors-poi' }));
    svg.append(svgEl('text', { x: 140, y: 22, 'text-anchor': 'middle', class: 'fors-note' }, 'Výška sedí – bez posunu'));
    desc.textContent = 'FORS – Front Opposite, Rear Same: mušku posúvajte opačne, cieľnik rovnakým smerom, ako chcete posunúť zásah.'
      + (Math.abs(c.dx) >= TG_EPS_CM ? ` Do strany: cieľnik ${dirH(c.dx)}, muška ${dirH(-c.dx)}.` : '');
    return;
  }
  // Zásah je na opačnej strane, než kam ho treba posunúť.
  const poiY = y0 + 30 * s;
  svg.append(svgEl('circle', { cx: 335, cy: poiY, r: 5, class: 'fors-poi' }));
  svg.append(svgEl('line', { x1: 318, y1: poiY, x2: 318, y2: y0 + 6 * s, class: 'fors-arrow fors-arrow--poi', 'marker-end': 'url(#fors-arrowhead)' }));
  svg.append(svgEl('line', { x1: 82, y1: y0 - 20 * s, x2: 82, y2: y0 - 52 * s, class: 'fors-arrow fors-arrow--rear' + (part === 'rear' ? ' is-active' : ''), 'marker-end': 'url(#fors-arrowhead)' }));
  svg.append(svgEl('line', { x1: 200, y1: s > 0 ? y0 + 38 : y0 - 6, x2: 200, y2: s > 0 ? y0 + 58 : y0 - 32, class: 'fors-arrow fors-arrow--front' + (part === 'front' ? ' is-active' : ''), 'marker-end': 'url(#fors-arrowhead)' }));
  // Popisy smeru pri hrotoch šípok
  svg.append(svgEl('text', { x: 94, y: y0 - 52 * s + 4, class: 'fors-note' }, `${dirV(c.dy)} (rovnako)`));
  svg.append(svgEl('text', { x: 212, y: (s > 0 ? y0 + 58 : y0 - 32) + 4, class: 'fors-note' }, `${dirV(-c.dy)} (opačne)`));
  desc.textContent = `FORS – Front Opposite, Rear Same. Zásah treba posunúť ${dirV(c.dy)}: cieľnik posuňte ${dirV(c.dy)}, `
    + `alebo mušku ${dirV(-c.dy)}${c.dy > 0 ? ' (nižšia muška)' : ' (vyššia muška)'}.`
    + (Math.abs(c.dx) >= TG_EPS_CM ? ` Do strany: cieľnik ${dirH(c.dx)}, muška ${dirH(-c.dx)}.` : '');
}

/* ---------- Interaktívny terč ---------- */
function tgSpan() {
  const v = tgEl('tg-span').value;
  return v === 'auto' ? tg.autoSpan : Number(v);
}

function computeAutoSpan() {
  const D = tgDistance();
  const base = clamp(D * 0.1, 5, 50);
  const need = Math.max(base, 1.25 * Math.max(Math.abs(tg.poi.x), Math.abs(tg.poi.y), Math.abs(tgAim())));
  return TG_SPANS.find((s) => s >= need) ?? TG_SPANS[TG_SPANS.length - 1];
}

function pickStep(steps, unitsPerStep, minUnits) {
  return steps.find((s) => s * unitsPerStep >= minUnits) ?? steps[steps.length - 1];
}

function renderTargetBackground() {
  const g = tgEl('tg-bg');
  if (!g) return;
  g.replaceChildren();
  const span = tgSpan();
  const k = TG_HALF / span; // SVG jednotky na cm
  const D = tgDistance();
  g.append(svgEl('rect', { x: -TG_HALF, y: -TG_HALF, width: TG_HALF * 2, height: TG_HALF * 2, class: 'tg-paper' }));

  if (tg.bg === 'grid') {
    const step = pickStep([1, 2, 5, 10, 20, 50, 100], k, 4.5);
    const n = Math.floor(span / step);
    for (let i = -n; i <= n; i++) {
      const p = i * step * k;
      const major = i % 5 === 0;
      const cls = i === 0 ? 'tg-line tg-line--axis' : major ? 'tg-line tg-line--major' : 'tg-line';
      g.append(svgEl('line', { x1: p, y1: -TG_HALF, x2: p, y2: TG_HALF, class: cls }));
      g.append(svgEl('line', { x1: -TG_HALF, y1: p, x2: TG_HALF, y2: p, class: cls }));
      if (major && i !== 0) {
        // Štítky pri okraji zarovnať dovnútra, aby sa neorezali (napr. „10“ na pravom okraji).
        const edge = TG_HALF - Math.abs(p) < 8;
        const anchor = !edge ? 'middle' : p > 0 ? 'end' : 'start';
        const tx = !edge ? p : p > 0 ? TG_HALF - 1.5 : -TG_HALF + 1.5;
        g.append(svgEl('text', { x: tx, y: TG_HALF - 3, 'text-anchor': anchor, class: 'tg-tick' }, fmtTrim(i * step)));
      }
    }
    g.append(svgEl('text', { x: -TG_HALF + 3, y: -TG_HALF + 9, class: 'tg-tick' }, `mriežka ${fmtTrim(step)} cm`));
  } else if (tg.bg === 'rings') {
    const ring = pickStep([1, 2, 2.5, 5, 10, 20, 25, 50, 100], 1, span / 6);
    const count = Math.ceil((span * Math.SQRT2) / ring);
    for (let i = count; i >= 1; i--) {
      const r = i * ring * k;
      g.append(svgEl('circle', { cx: 0, cy: 0, r, class: i <= 2 ? 'tg-ring tg-ring--black' : 'tg-ring' }));
      // Skóre 10…1 len pre 10 vnútorných kruhov; vonkajšie kruhy štítok nemajú (žiadne opakované „1“).
      if (i <= 10 && r < TG_HALF - 4) g.append(svgEl('text', { x: r - 2, y: -2, 'text-anchor': 'end', class: i <= 2 ? 'tg-tick tg-tick--inv' : 'tg-tick' }, fmtTrim(11 - i)));
    }
    g.append(svgEl('text', { x: -TG_HALF + 3, y: -TG_HALF + 9, class: 'tg-tick' }, `kruhy po ${fmtTrim(ring)} cm`));
  } else {
    // Uhlová mriežka: MRAD čiary + MOA značky na okrajoch
    const moaType = tgRadio('tgMoa') || 'moa';
    const moaRad = moaType === 'iphy' ? IPHY_RAD : MOA_RAD;
    const cmPerMrad = D * 0.1;
    const sMrad = pickStep([0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20], cmPerMrad * k, 7);
    const nM = Math.floor(span / (sMrad * cmPerMrad));
    for (let i = -nM; i <= nM; i++) {
      const p = Math.tan(i * sMrad * 1e-3) * D * 100 * k;
      if (Math.abs(p) > TG_HALF) continue;
      const cls = i === 0 ? 'tg-line tg-line--axis' : 'tg-line tg-line--mrad';
      g.append(svgEl('line', { x1: p, y1: -TG_HALF, x2: p, y2: TG_HALF, class: cls }));
      g.append(svgEl('line', { x1: -TG_HALF, y1: p, x2: TG_HALF, y2: p, class: cls }));
      if (i !== 0 && i % 2 === 0) g.append(svgEl('text', { x: p, y: -TG_HALF + 9, 'text-anchor': 'middle', class: 'tg-tick tg-tick--mrad' }, fmtTrim(Math.round(i * sMrad * 100) / 100)));
    }
    const cmPerMoa = Math.tan(moaRad) * D * 100;
    const sMoa = pickStep([0.25, 0.5, 1, 2, 5, 10, 20, 50], cmPerMoa * k, 7);
    const nA = Math.floor(span / (sMoa * cmPerMoa));
    for (let i = -nA; i <= nA; i++) {
      if (i === 0) continue;
      const p = Math.tan(i * sMoa * moaRad) * D * 100 * k;
      if (Math.abs(p) > TG_HALF) continue;
      g.append(svgEl('line', { x1: p, y1: TG_HALF, x2: p, y2: TG_HALF - 6, class: 'tg-moa' }));
      g.append(svgEl('line', { x1: TG_HALF, y1: p, x2: TG_HALF - 6, y2: p, class: 'tg-moa' }));
      if (i % 2 === 0) g.append(svgEl('text', { x: p, y: TG_HALF - 8, 'text-anchor': 'middle', class: 'tg-tick tg-tick--moa' }, fmtTrim(Math.round(i * sMoa * 100) / 100)));
    }
    g.append(svgEl('text', { x: -TG_HALF + 3, y: TG_HALF - 3, class: 'tg-tick tg-tick--mrad' }, `MRAD ${fmtTrim(sMrad)}`));
    g.append(svgEl('text', { x: -TG_HALF + 3, y: TG_HALF - 12, class: 'tg-tick tg-tick--moa' }, `${moaType === 'iphy' ? 'IPHY' : 'MOA'} ${fmtTrim(sMoa)}`));
  }

  // Zámerný bod (POA)
  g.append(svgEl('line', { x1: -TG_HALF, y1: 0, x2: TG_HALF, y2: 0, class: 'tg-poa' }));
  g.append(svgEl('line', { x1: 0, y1: -TG_HALF, x2: 0, y2: TG_HALF, class: 'tg-poa' }));
  g.append(svgEl('text', { x: TG_HALF - 3, y: -TG_HALF + 9, 'text-anchor': 'end', class: 'tg-tick' }, `± ${fmtTrim(span)} cm · ${fmtTrim(D)} m`));
}

function renderTargetForeground() {
  const g = tgEl('tg-fg');
  if (!g) return;
  g.replaceChildren();
  const span = tgSpan();
  const k = TG_HALF / span;
  const c = tgCorrection();
  const toSvg = (x, y) => ({ x: clamp(x * k, -TG_HALF + 3, TG_HALF - 3), y: clamp(-y * k, -TG_HALF + 3, TG_HALF - 3) });
  const want = toSvg(0, c.aim);
  const poi = toSvg(tg.poi.x, tg.poi.y);
  const outside = Math.abs(tg.poi.x) > span || Math.abs(tg.poi.y) > span;

  g.append(svgEl('circle', { cx: want.x, cy: want.y, r: 7, class: 'tg-want' }));
  g.append(svgEl('circle', { cx: want.x, cy: want.y, r: 1.8, class: 'tg-want-dot' }));
  if (c.aim !== 0) g.append(svgEl('text', { x: want.x + 9, y: want.y - 6, class: 'tg-label' }, `cieľ ${fmtSigned(c.aim, 1)} cm`));

  const dist = Math.hypot(want.x - poi.x, want.y - poi.y);
  if (dist > 10 && (Math.abs(c.dx) >= TG_EPS_CM || Math.abs(c.dy) >= TG_EPS_CM)) {
    // Šípka: kam treba posunúť zásah (skrátená, aby nezakryla značky)
    const ux = (want.x - poi.x) / dist;
    const uy = (want.y - poi.y) / dist;
    g.append(svgEl('line', { x1: poi.x + ux * 8, y1: poi.y + uy * 8, x2: want.x - ux * 9, y2: want.y - uy * 9, class: 'tg-arrow', 'marker-end': 'url(#tg-arrowhead)' }));
    // Zložky smeru
    if (Math.abs(c.dy) >= TG_EPS_CM) {
      g.append(svgEl('line', { x1: poi.x, y1: poi.y, x2: poi.x, y2: want.y, class: 'tg-arrow tg-arrow--part', 'marker-end': 'url(#tg-arrowhead-part)' }));
    }
    if (Math.abs(c.dx) >= TG_EPS_CM) {
      g.append(svgEl('line', { x1: poi.x, y1: want.y, x2: want.x, y2: want.y, class: 'tg-arrow tg-arrow--part', 'marker-end': 'url(#tg-arrowhead-part)' }));
    }
    const labels = [];
    if (Math.abs(c.dy) >= TG_EPS_CM) labels.push(`${dirV(c.dy)} ${fmt(Math.abs(c.dy), 1)} cm`);
    if (Math.abs(c.dx) >= TG_EPS_CM) labels.push(`${dirH(c.dx)} ${fmt(Math.abs(c.dx), 1)} cm`);
    const lx = clamp(poi.x + 10, -TG_HALF + 4, TG_HALF - 62);
    const ly = clamp(poi.y + (poi.y > want.y ? 16 : -14), -TG_HALF + 12, TG_HALF - 16);
    labels.forEach((t, i) => g.append(svgEl('text', { x: lx, y: ly + i * 10, class: 'tg-label tg-label--dir' }, t)));
  }

  g.append(svgEl('circle', { cx: poi.x, cy: poi.y, r: 11, class: 'tg-poi-halo' }));
  g.append(svgEl('circle', { cx: poi.x, cy: poi.y, r: 5.5, class: 'tg-poi' + (outside ? ' is-outside' : '') }));
  const svg = tgEl('tg-svg');
  svg.setAttribute('aria-valuetext', `Zásah ${fmtSigned(tg.poi.x, 1)} cm vodorovne, ${fmtSigned(tg.poi.y, 1)} cm zvislo`);
}

function renderTarget({ background = true } = {}) {
  if (!tg.dragging) tg.autoSpan = computeAutoSpan();
  if (background) renderTargetBackground();
  renderTargetForeground();
  renderTargetResults();
}

function setPoi(x, y, { syncInputs = true, round = false } = {}) {
  const r = round ? round1 : (v) => v; // ťahanie/šípky zaokrúhlia na 0,1 cm, zadané číslo ostane presné
  tg.poi = { x: r(clamp(x, -500, 500)), y: r(clamp(y, -500, 500)) };
  if (syncInputs) {
    tgEl('tg-poi-x').value = String(tg.poi.x);
    tgEl('tg-poi-y').value = String(tg.poi.y);
  }
}

function initTargetSvg() {
  const svg = tgEl('tg-svg');
  const defs = svgEl('defs');
  for (const [id, cls] of [['tg-arrowhead', 'tg-head'], ['tg-arrowhead-part', 'tg-head tg-head--part']]) {
    const m = svgEl('marker', { id, viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse' });
    m.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: cls }));
    defs.append(m);
  }
  svg.append(defs, svgEl('g', { id: 'tg-bg' }), svgEl('g', { id: 'tg-fg' }));

  const fromEvent = (e) => {
    const m = svg.getScreenCTM();
    if (!m) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(m.inverse());
    const span = tgSpan();
    const k = TG_HALF / span;
    setPoi(clamp(p.x / k, -span, span), clamp(-p.y / k, -span, span), { round: true });
    renderTarget({ background: false });
  };
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* pointer už nie je aktívny */ }
    tg.dragging = true;
    svg.classList.add('is-dragging');
    fromEvent(e);
  });
  svg.addEventListener('pointermove', (e) => { if (tg.dragging) fromEvent(e); });
  const end = () => {
    if (!tg.dragging) return;
    tg.dragging = false;
    svg.classList.remove('is-dragging');
    const before = tg.autoSpan;
    renderTarget({ background: computeAutoSpan() !== before });
    saveTarget();
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('lostpointercapture', end);
  svg.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.1 : 0.5;
    const moves = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] };
    const mv = moves[e.key];
    if (!mv) return;
    e.preventDefault();
    setPoi(tg.poi.x + mv[0], tg.poi.y + mv[1], { round: true });
    renderTarget();
    saveTarget();
  });
}

/* ---------- Režimy a viditeľnosť ---------- */
function customSelected(kind) {
  if (kind === 'optic') return tgEl('tg-optic-click').value === 'custom';
  if (kind === 'dot') return tgEl('tg-dot-click').value === 'custom';
  if (kind === 'iron') return tgEl('tg-radius').value === 'custom';
  return true;
}

function applyTargetVisibility() {
  const panel = tgEl('panel-target');
  panel.querySelectorAll('[data-mode]').forEach((n) => {
    n.hidden = !n.dataset.mode.split(' ').includes(tg.mode);
  });
  panel.querySelectorAll('[data-custom]').forEach((n) => {
    const sel = customSelected(n.dataset.custom);
    n.hidden = n.dataset.mode ? (n.hidden || !sel) : !sel;
  });
  const front = (tgRadio('tgIronPart') || 'rear') === 'front';
  panel.querySelectorAll('[data-iron-part="front"]').forEach((n) => { n.hidden = !front; });
  panel.querySelectorAll('.seg-mini-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bg === tg.bg)));
  panel.querySelectorAll('.chip-btn[data-dist]').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.dist) === tgDistance()));
}

/* ---------- Profil z Balistiky ---------- */
function refreshTargetProfileInfo() {
  try {
    const { resolved, preset } = buildInput();
    const hob = resolved.profile.sight.heightMm;
    tgEl('tg-transfer-profile').textContent = `Používa profil a podmienky zo záložky Balistika: ${preset.name}, HOB ${fmtTrim(hob)} mm, v0 ${fmt(resolved.profile.muzzleVelocityMs, 0)} m/s.`;
    tgEl('tg-hob-info').textContent = `Aktívny profil má HOB ${fmtTrim(hob)} mm – na ${fmtTrim(tgDistance())} m to môže znamenať zásah o niekoľko cm nižšie než na nastrelenej vzdialenosti.`;
  } catch (e) {
    tgEl('tg-transfer-profile').textContent = 'Profil zo záložky Balistika má neplatné vstupy – opravte ich pre prepočet.';
    tgEl('tg-hob-info').textContent = '';
  }
}

/* ---------- Prepočet nastrelenia na inú vzdialenosť ---------- */
function runTransfer(e) {
  e.preventDefault();
  const D2 = tgNum('tg-transfer-distance', NaN);
  if (!(D2 >= 1 && D2 <= 1500)) {
    toast('Zadajte inú vzdialenosť 1–1500 m.', { type: 'warn' });
    return;
  }
  const D = tgDistance();
  const aim = tgAim();
  try {
    const ctx = buildInput();
    const base = {
      ...ctx.input,
      wind: { speedMs: 0 },
      inclineDeg: 0,
      spinDrift: false,
      coriolis: { enabled: false }
    };
    // A) Zbraň nastrelená na D m (zásah = aim) → kde bude zásah na D2?
    const a = computeTrajectory({ ...base, zero: { ...base.zero, distanceM: D, offsetCm: aim }, distances: [D2] });
    // B) Chcem nastrelenie na D2 m (stred) → aký zásah mám mať pri nastreľovaní na D m?
    const b = computeTrajectory({ ...base, zero: { ...base.zero, distanceM: D2, offsetCm: 0 }, distances: [D] });
    const rowA = a.rows[0];
    const rowB = b.rows[0];
    if (!rowA || !rowB) throw new BallisticsError('Strela nedoletí na zadanú vzdialenosť.');
    const yA = rowA.dropM * 100;
    const yB = rowB.dropM * 100;
    const where = (y) => (Math.abs(y) < TG_EPS_CM ? 'na stred' : `${fmt(Math.abs(y), 1)} cm ${y > 0 ? 'nad' : 'pod'} stredom`);

    const out = tgEl('tg-transfer-out');
    const p1 = el('p');
    p1.append(el('strong', { text: `Na ${fmtTrim(D2)} m: ` }), document.createTextNode(`zásah bude ${where(yA)} (pri nastrelení na ${fmtTrim(D)} m${aim ? `, ${fmtSigned(aim, 1)} cm` : ''}).`));
    const p2 = el('p', { text: `Korekcia na stred pri ${fmtTrim(D2)} m: ${describeShift(-yA, D2, 'v')}.` });
    const p3 = el('p');
    p3.append(el('strong', { text: `Nastrelenie na ${fmtTrim(D2)} m pri streľbe na ${fmtTrim(D)} m: ` }), document.createTextNode(`nastreľte tak, aby bol zásah ${where(yB)}.`));
    const apply = el('button', { cls: 'btn btn-ghost btn-sm', text: `Použiť ${fmtSigned(round1(yB), 1)} cm ako požadovaný zásah`, attrs: { type: 'button' } });
    apply.addEventListener('click', () => {
      tgEl('tg-aim').value = String(round1(yB));
      renderTarget();
      saveTarget();
      toast(`Požadovaný zásah nastavený na ${fmtSigned(round1(yB), 1)} cm.`);
    });
    const meta = el('p', { cls: 'muted small', text: `${ctx.preset.name} · HOB ${fmtTrim(ctx.resolved.profile.sight.heightMm)} mm · v0 ${fmt(a.muzzleVelocityMs, 0)} m/s · bez vetra a sklonu.` });
    out.replaceChildren(p1, p2, p3, apply, meta);
    out.hidden = false;
    saveTarget();
    toast(`Nastrelenie prepočítané na ${fmtTrim(D2)} m.`);
  } catch (err) {
    const msg = err instanceof BallisticsError ? err.message : 'Prepočet zlyhal.';
    if (!(err instanceof BallisticsError)) console.error(err);
    toast(`${msg} Skontrolujte vstupy v záložke Balistika.`, { type: 'error', duration: 5000 });
  }
}

/* ---------- Ukladanie ---------- */
function saveTarget() {
  const data = { mode: tg.mode, bg: tg.bg, poi: tg.poi, fields: {} };
  tgEl('panel-target').querySelectorAll('input, select').forEach((c) => {
    if (!c.id) return;
    data.fields[c.id] = c.type === 'checkbox' ? c.checked : c.value;
  });
  for (const name of ['tgMoa', 'tgIronPart']) data.fields[`radio:${name}`] = tgRadio(name);
  storage.set(STORAGE_TARGET, JSON.stringify(data));
}

function restoreTarget() {
  let data = null;
  try { data = JSON.parse(storage.get(STORAGE_TARGET) || 'null'); } catch (e) { data = null; }
  if (!data || typeof data !== 'object') return;
  if (['optic', 'dot', 'iron'].includes(data.mode)) tg.mode = data.mode;
  if (['grid', 'rings', 'angular'].includes(data.bg)) tg.bg = data.bg;
  const f = data.fields && typeof data.fields === 'object' ? data.fields : {};
  tgEl('panel-target').querySelectorAll('input, select').forEach((c) => {
    if (!c.id || !(c.id in f)) return;
    if (c.type === 'checkbox') c.checked = f[c.id] === true;
    else if (typeof f[c.id] === 'string' && c.type !== 'radio') c.value = f[c.id];
  });
  for (const name of ['tgMoa', 'tgIronPart']) {
    const v = f[`radio:${name}`];
    const r = v && document.querySelector(`#panel-target input[name="${name}"][value="${CSS.escape(v)}"]`);
    if (r) r.checked = true;
  }
  if (data.poi && Number.isFinite(data.poi.x) && Number.isFinite(data.poi.y)) setPoi(data.poi.x, data.poi.y);
}

function initTarget() {
  const panel = tgEl('panel-target');
  if (!panel || !tgEl('tg-svg')) return;
  initTargetSvg();
  restoreTarget();
  const modeInput = panel.querySelector(`input[name="tgMode"][value="${tg.mode}"]`);
  if (modeInput) modeInput.checked = true;
  setPoi(tgNum('tg-poi-x', 0), tgNum('tg-poi-y', 0));
  applyTargetVisibility();

  const MODE_NAMES = { optic: 'Optika', dot: 'Kolimátor', iron: 'Mechanické mieridlá' };
  panel.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'tgMode') {
      tg.mode = t.value;
      applyTargetVisibility();
      renderTarget();
      saveTarget();
      toast(`Režim: ${MODE_NAMES[tg.mode]}.`);
      return;
    }
    applyTargetVisibility();
    renderTarget();
    saveTarget();
  });
  panel.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'tg-poi-x' || t.id === 'tg-poi-y') {
      setPoi(tgNum('tg-poi-x', 0), tgNum('tg-poi-y', 0), { syncInputs: false });
    }
    if (t.id === 'tg-distance') {
      applyTargetVisibility();
      refreshTargetProfileInfo();
    }
    renderTarget();
    saveTarget();
  });
  ['tg-form', 'tg-settings'].forEach((id) => tgEl(id).addEventListener('submit', (e) => e.preventDefault()));
  tgEl('tg-transfer-form').addEventListener('submit', runTransfer);

  panel.querySelectorAll('.seg-mini-btn').forEach((b) => b.addEventListener('click', () => {
    tg.bg = b.dataset.bg;
    applyTargetVisibility();
    renderTarget();
    saveTarget();
    toast(`Pozadie: ${b.textContent}.`);
  }));
  panel.querySelectorAll('.chip-btn[data-dist]').forEach((b) => b.addEventListener('click', () => {
    tgEl('tg-distance').value = b.dataset.dist;
    applyTargetVisibility();
    refreshTargetProfileInfo();
    renderTarget();
    saveTarget();
    toast(`Vzdialenosť terča: ${b.dataset.dist} m.`);
  }));
  panel.querySelector('[data-action="tg-reset"]').addEventListener('click', () => {
    setPoi(0, 0);
    renderTarget();
    saveTarget();
    toast('Zásah vynulovaný.');
  });

  targetReady = true;
  refreshTargetProfileInfo();
  renderTarget();
}

/* =========================================================
   Záložka Profily
   ========================================================= */
const pr = { editing: null, incoming: null, truing: null };

/** Po zmene knižnice obnoví všetky výbery, zoznamy a (ak treba) výpočet v Balistike. */
function refreshProfileViews({ recalc = true } = {}) {
  fillProfileSelect();
  if (!getEntry($('profile').value)) {
    $('profile').value = PRESETS[0].id;
    applyProfile(currentEntry(), { reset: true });
    saveForm();
  } else {
    applyProfile(currentEntry());
  }
  if (recalc) calculate();
  fillEntrySelect($('pr-truing-profile'));
  fillEntrySelect($('st-share-profile'), { presets: false });
  renderProfileList();
  if (settingsReady) {
    renderAudit();
    updateShareAvailability();
  }
  if (targetReady) refreshTargetProfileInfo();
}

/** Vyberie profil v záložke Balistika a prepne na ňu. */
function useEntry(key) {
  const entry = getEntry(key);
  if (!entry) return;
  fillProfileSelect();
  $('profile').value = entry.key;
  applyProfile(entry, { reset: true });
  saveForm();
  calculate();
  selectTab('ballistics');
  toast(`Používa sa ${entry.name}.`);
}

/* ---------- Šablóny ---------- */
function renderPresetCards() {
  const box = $('pr-presets');
  box.replaceChildren(...PRESETS.map((p) => {
    const card = el('div', { cls: 'preset-card' });
    const head = el('div', { cls: 'preset-card-head' });
    head.append(el('strong', { text: p.name }), el('span', { cls: 'lock-tag', text: 'zamknutá' }), verificationChip(p.status));
    const facts = el('p', {
      cls: 'muted small',
      text: `${p.bullet.name} · ${p.bullet.dragModel} BC ${fmt(p.bullet.bc, 3)} · v0 ${fmt(p.muzzleVelocityMs, 0)} m/s · hlaveň ${fmtTrim(p.barrel.lengthMm)} mm · HOB ${fmtTrim(p.sight.heightMm)} mm · nastrelenie ${p.zero.distanceOptionsM.map(fmtTrim).join('/')} m`
    });
    const btns = el('div', { cls: 'btn-row' });
    btns.append(
      el('button', { cls: 'btn btn-primary btn-sm', text: 'Použiť', attrs: { type: 'button', 'data-pr': 'use', 'data-key': p.id } }),
      el('button', { cls: 'btn btn-ghost btn-sm', text: 'Upraviť a uložiť ako vlastný profil', attrs: { type: 'button', 'data-pr': 'copy-preset', 'data-key': p.id } })
    );
    card.append(head, facts, btns);
    return card;
  }));
}

/* ---------- Moje profily ---------- */
function originBar(c) {
  const wrap = el('div', { cls: 'origin-bar' });
  const chips = el('div', { cls: 'origin-chips' });
  chips.append(
    el('span', { cls: 'origin-chip origin-chip--user', text: `VLASTNÉ ${c.user}` }),
    el('span', { cls: 'origin-chip origin-chip--fallback', text: `NOMINÁL ${c.fallback}` })
  );
  const meter = el('div', { cls: 'origin-meter', attrs: { role: 'img', 'aria-label': `${c.user} z ${c.total} polí vlastných` } });
  const fill = el('span');
  fill.style.width = `${Math.round((c.user / c.total) * 100)}%`;
  meter.append(fill);
  wrap.append(chips, meter);
  return wrap;
}

function renderProfileList() {
  const list = $('pr-list');
  $('pr-count').textContent = String(library.profiles.length);
  if (!library.profiles.length) {
    list.replaceChildren(el('li', { cls: 'list-empty', text: 'Zatiaľ nemáte uložený žiadny profil. Začnite tlačidlom „Upraviť a uložiť ako vlastný profil“ pri šablóne alebo „Nový profil“.' }));
    return;
  }
  const dateFmt = new Intl.DateTimeFormat('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' });
  list.replaceChildren(...library.profiles.map((u) => {
    const entry = userEntry(u);
    const resolved = resolveEntry(entry);
    const p = resolved.profile;
    const li = el('li', { cls: 'profile-item' });
    if ($('profile').value === entry.key) li.classList.add('is-active');
    const head = el('div', { cls: 'profile-item-head' });
    head.append(el('strong', { cls: 'profile-name', text: u.name }));
    if (u.label) head.append(el('span', { cls: 'label-tag', text: u.label }));
    head.append(verificationChip(u.verification));
    const meta = el('p', {
      cls: 'muted small',
      text: `Šablóna ${entry.parent.id} (${entry.parent.cartridge}) · ${p.bullet.dragModel} BC ${fmt(p.bullet.bc, 3)} · v0 ${fmt(p.muzzleVelocityMs, 0)} m/s · ${massText(p.bullet.massGr)} · upravené ${dateFmt.format(new Date(u.updated))}`
    });
    const btns = el('div', { cls: 'btn-row' });
    const b = (act, text, cls = 'btn-ghost') => el('button', { cls: `btn ${cls} btn-sm`, text, attrs: { type: 'button', 'data-pr': act, 'data-key': entry.key } });
    btns.append(b('use', 'Použiť', 'btn-primary'), b('edit', 'Upraviť'), b('duplicate', 'Duplikovať'), b('share', 'Zdieľať'), b('delete', 'Vymazať', 'btn-danger'));
    li.append(head, meta, originBar(originCounts(resolved)), btns);
    if (u.note) li.insertBefore(el('p', { cls: 'profile-note-text small', text: u.note }), li.children[2]);
    return li;
  }));
}

function duplicateProfile(id) {
  const u = findUser(id);
  if (!u) return;
  if (library.profiles.length >= MAX_PROFILES) { toast(`Maximum je ${MAX_PROFILES} profilov.`, { type: 'warn' }); return; }
  const now = Date.now();
  const copy = { ...JSON.parse(JSON.stringify(u)), id: newId(), name: cleanText(`${u.name} (kópia)`, 80), created: now, updated: now };
  library.profiles.splice(library.profiles.indexOf(u) + 1, 0, copy);
  saveLibrary();
  refreshProfileViews({ recalc: false });
  toast(`Vytvorená kópia „${copy.name}“.`);
}

function deleteProfile(id) {
  const u = findUser(id);
  if (!u) return;
  library.profiles = library.profiles.filter((p) => p.id !== id);
  saveLibrary();
  if (pr.editing && pr.editing.id === id) closeEditor();
  const wasActive = $('profile').value === `u:${id}`;
  refreshProfileViews();
  toast(wasActive ? `Profil „${u.name}“ vymazaný – Balistika prepnutá na ${PRESETS[0].name}.` : `Profil „${u.name}“ vymazaný.`);
}

/* ---------- Editor ---------- */
const editorForm = () => $('pr-editor');

/**
 * Otvorí editor.
 * @param {{mode: 'new'|'edit', id?: string, parentId?: string, source?: object, focusPath?: string}} opts
 */
function openEditor({ mode, id = null, parentId = PRESETS[0].id, source = null, focusPath = null }) {
  const u = mode === 'edit' ? findUser(id) : null;
  if (mode === 'edit' && !u) return;
  const data = u ?? source ?? { parentId, values: {}, extra: {}, zeroAtm: null, verification: 'NOMINAL_OVERIT' };
  pr.editing = { mode, id: u ? u.id : null, created: u ? u.created : null };
  const form = editorForm();
  form.reset();

  const parentSel = $('pe-parent');
  parentSel.replaceChildren(...PRESETS.map((p) => el('option', { text: p.name, attrs: { value: p.id } })));
  parentSel.value = getPreset(data.parentId)?.id ?? PRESETS[0].id;

  const shapeSel = $('pe-shape');
  shapeSel.replaceChildren(el('option', { text: 'zo šablóny', attrs: { value: '' } }), ...BULLET_SHAPES.map((s) => el('option', { text: `${s.label} (odporúčané ${s.dragModel})`, attrs: { value: s.id } })));

  form.querySelectorAll('[data-path]').forEach((c) => {
    const v = c.dataset.path === 'name' ? (u ? u.name : (source?.name ?? '')) : getPathValue(data.values ?? {}, c.dataset.path);
    c.value = isBlank(v) ? '' : String(v);
  });
  $('pe-label').value = data.label ?? '';
  $('pe-note').value = data.note ?? '';
  $('pe-verification').value = VERIFICATION[data.verification] ? data.verification : 'NOMINAL_OVERIT';
  $('pe-estimate').checked = data.estimateV0 === true;
  form.querySelectorAll('[data-extra]').forEach((c) => {
    const v = data.extra?.[c.dataset.extra];
    c.value = v == null ? '' : String(v);
  });
  const za = data.zeroAtm;
  $('pe-zero-atm').checked = Boolean(za && za.enabled);
  form.querySelectorAll('[data-zero]').forEach((c) => {
    const v = za?.[c.dataset.zero];
    if (c.tagName === 'SELECT') c.value = v === 'qnh' ? 'qnh' : 'station';
    else c.value = v == null ? '' : String(v);
  });

  const parent = getPreset(parentSel.value);
  $('pr-editor-title').textContent = mode === 'edit' ? `Upraviť: ${u.name}` : `Nový profil zo šablóny ${parent.id}`;
  updateEditor();
  $('pr-editor-card').hidden = false;
  $('profiles-layout').classList.add('has-editor');

  const target = focusPath ? form.querySelector(`[data-path="${CSS.escape(focusPath)}"]`) ?? (focusPath === 'velocityPerMmMs' ? $('pe-estimate') : null) : null;
  const card = $('pr-editor-card');
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (target) {
    setTimeout(() => {
      target.focus({ preventScroll: false });
      target.closest('.field, .switch')?.classList.add('is-highlight');
      setTimeout(() => target.closest('.field, .switch')?.classList.remove('is-highlight'), 2200);
    }, 250);
  }
}

function closeEditor() {
  pr.editing = null;
  $('pr-editor-card').hidden = true;
  $('profiles-layout').classList.remove('has-editor');
}

/** Načíta formulár editora do surového objektu profilu (pred validáciou). */
function readEditor() {
  const form = editorForm();
  const values = {};
  let name = '';
  form.querySelectorAll('[data-path]').forEach((c) => {
    const v = c.value.trim();
    if (c.dataset.path === 'name') name = v;
    else if (v !== '') setPathValue(values, c.dataset.path, v);
  });
  const extra = {};
  form.querySelectorAll('[data-extra]').forEach((c) => { if (c.value.trim() !== '') extra[c.dataset.extra] = c.value.trim(); });
  const zeroAtm = { enabled: $('pe-zero-atm').checked };
  form.querySelectorAll('[data-zero]').forEach((c) => { if (c.value.trim() !== '') zeroAtm[c.dataset.zero] = c.value.trim(); });
  return {
    id: pr.editing?.id ?? undefined,
    parentId: $('pe-parent').value,
    name,
    label: $('pe-label').value,
    note: $('pe-note').value,
    verification: $('pe-verification').value,
    estimateV0: $('pe-estimate').checked,
    values,
    extra,
    zeroAtm,
    created: pr.editing?.created ?? Date.now(),
    updated: Date.now()
  };
}

function inchTwist(mm) {
  return `1:${fmtTrim(Math.round((mm / 25.4) * 10) / 10)}"`;
}

/** Živá aktualizácia editora: placeholdery šablóny, štítky pôvodu, odporúčač, odhad v0. */
function updateEditor() {
  const form = editorForm();
  const raw = readEditor();
  const parent = getPreset(raw.parentId) ?? PRESETS[0];
  const resolved = resolveProfile(mergeCustom({}, raw.values), parent.id, { estimateBarrelVelocity: raw.estimateV0 });
  const p = resolved.profile;
  const invalid = [];

  // Placeholdery = nominálne hodnoty šablóny
  form.querySelectorAll('[data-path]').forEach((c) => {
    const nominal = c.dataset.path === 'name' ? `${parent.name} – vlastný` : getPathValue(parent, c.dataset.path);
    if (c.tagName === 'SELECT') {
      const opt = c.querySelector('option[value=""]');
      const shown = c.dataset.path === 'sight.type' ? SIGHT_TYPES[nominal] : c.dataset.path === 'bullet.shape' ? BULLET_SHAPES.find((s) => s.id === nominal)?.label : nominal;
      if (opt) opt.textContent = `zo šablóny (${shown ?? '—'})`;
    } else {
      c.placeholder = nominal == null ? '—' : typeof nominal === 'number' ? fmtTrim(nominal) : String(nominal);
    }
  });

  // Štítky pôvodu
  form.querySelectorAll('[data-origin-for]').forEach((chip) => {
    const path = chip.dataset.originFor;
    const input = form.querySelector(`[data-path="${CSS.escape(path)}"], [data-extra="${CSS.escape(path.replace('extra.', ''))}"]`);
    const filled = input && input.value.trim() !== '';
    let state2;
    if (path.startsWith('extra.')) {
      const k = path.slice(6);
      state2 = !filled ? 'empty' : numIn(input.value, EXTRA_RANGES[k]) !== null ? 'user' : 'invalid';
    } else if (path === 'name') {
      state2 = filled ? 'user' : 'fallback';
    } else {
      state2 = resolved.origin[path] === ORIGIN_USER ? 'user' : filled ? 'invalid' : 'fallback';
    }
    chip.className = `origin-chip origin-chip--${state2}`;
    chip.textContent = { user: 'VLASTNÉ', fallback: 'NOMINÁL', invalid: 'NEPLATNÉ', empty: '' }[state2];
    if (input) input.setAttribute('aria-invalid', String(state2 === 'invalid'));
    if (state2 === 'invalid') invalid.push(FIELD_LABELS[path] ?? 'Výška mušky');
  });
  form.querySelectorAll('[data-extra="tempSens"], [data-extra="tempRefC"], [data-zero]').forEach((c) => {
    if (c.tagName === 'SELECT') return;
    const range = c.dataset.extra ? EXTRA_RANGES[c.dataset.extra] : ZERO_ATM_RANGES[c.dataset.zero];
    const bad = c.value.trim() !== '' && numIn(c.value, range) === null;
    c.setAttribute('aria-invalid', String(bad));
    if (bad) invalid.push(c.closest('.field')?.querySelector('label')?.textContent.trim() ?? 'pole');
  });

  // Súhrn
  const c = originCounts(resolved);
  $('pr-editor-summary').textContent = `${c.user} vlastných · ${c.fallback} nominál`;

  // Hlaveň a stúpanie
  const ownLen = resolved.origin['barrel.lengthMm'] === ORIGIN_USER ? `${fmtTrim(p.barrel.lengthMm)} mm` : '— (nominál)';
  $('pe-barrel-ref').textContent = `Referenčná (šablóna): ${fmtTrim(parent.barrel.lengthMm)} mm · vlastná: ${ownLen}`;
  $('pe-twist-hint').textContent = `${fmtTrim(p.barrel.twistMm)} mm = ${inchTwist(p.barrel.twistMm)} · šablóna povoľuje ${parent.barrel.twistOptionsMm.map(inchTwist).join(' / ')}`;
  const est = resolved.velocityEstimate;
  $('pe-estimate-out').textContent = !raw.estimateV0
    ? 'Vypnuté (predvolené) – použije sa v0 zo šablóny alebo vaša hodnota.'
    : est.applied
      ? `v0 ≈ ${fmt(est.toMs, 1)} m/s (ref. ${fmt(est.fromMs, 0)} m/s pri ${fmtTrim(est.refBarrelMm)} mm, ${fmt(est.rateMsPerMm, 2)} m/s na mm). ${est.reason}${est.clamped ? ' Dĺžka obmedzená na 50–150 % referenčnej.' : ''}`
      : est.reason;

  // Odporúčač krivky
  const rec = resolved.dragModelRecommendation;
  const recEl = $('pe-shape-rec');
  const mismatch = rec.dragModel !== p.bullet.dragModel;
  recEl.textContent = `Pre tvar ${rec.label} sa odporúča krivka ${rec.dragModel}${mismatch ? ` – zvolená je ${p.bullet.dragModel}, BC musí patriť k ${p.bullet.dragModel}.` : '.'} G7 = štíhla strela so zúženou pätkou, G1 = tupá strela s plochým dnom.`;
  recEl.classList.toggle('hint--warn', mismatch);
  $('pe-mass-hint').textContent = `${fmt(convert(p.bullet.massGr, 'gr', 'g'), 2)} g`;

  $('pe-zero-atm-fields').hidden = !$('pe-zero-atm').checked;
  const warn = resolved.warnings.filter((w) => !w.startsWith('Pole '));
  if (invalid.length) warn.unshift(`Neplatné alebo mimo rozsahu: ${[...new Set(invalid)].join(', ')}.`);
  $('pr-editor-warnings').replaceChildren(...warn.map((w) => el('li', { text: w })));
  return { invalid, resolved };
}

function saveEditor(e) {
  e.preventDefault();
  if (!pr.editing) return;
  const { invalid } = updateEditor();
  if (invalid.length) {
    toast(`Opravte polia: ${[...new Set(invalid)].join(', ')}.`, { type: 'error', duration: 5000 });
    editorForm().querySelector('[aria-invalid="true"]')?.focus();
    return;
  }
  const s = sanitizeProfile(readEditor());
  if (!s) { toast('Profil sa nepodarilo uložiť.', { type: 'error' }); return; }
  const prof = s.profile;
  if (pr.editing.mode === 'edit') {
    const i = library.profiles.findIndex((p) => p.id === pr.editing.id);
    if (i < 0) { toast('Profil medzitým zmizol.', { type: 'error' }); return; }
    library.profiles[i] = prof;
  } else {
    if (library.profiles.length >= MAX_PROFILES) { toast(`Maximum je ${MAX_PROFILES} profilov.`, { type: 'warn' }); return; }
    library.profiles.push(prof);
  }
  if (!saveLibrary()) return;
  const wasNew = pr.editing.mode !== 'edit';
  closeEditor();
  refreshProfileViews();
  const c = originCounts(resolveEntry(userEntry(prof)));
  toast(`${wasNew ? 'Uložený nový profil' : 'Profil uložený'} „${prof.name}“ – ${c.user} vlastných, ${c.fallback} nominálnych polí.`);
}

/* ---------- Truing pomocník ---------- */
function runProfileTruing(e) {
  e.preventDefault();
  const entry = getEntry(val('pr-truing-profile'));
  const D = numIn(val('pr-truing-distance'), [1, 1500]);
  const value = numIn(val('pr-truing-value'), [-1000, 1000]);
  const kind = $('pr-truing-kind').value;
  if (!entry) { toast('Vyberte profil.', { type: 'warn' }); return; }
  if (D === null || value === null) { toast('Zadajte vzdialenosť (1–1500 m) aj nameranú hodnotu.', { type: 'warn' }); return; }
  const out = $('pr-truing-out');
  try {
    const resolved = resolveEntry(entry);
    const p = resolved.profile;
    let atmosphere = {};
    try { atmosphere = buildInput().input.atmosphere; } catch (err) { atmosphere = {}; }
    const extra = entry.user?.extra ?? {};
    const input = toBallisticsInput(resolved, {
      atmosphere,
      wind: { speedMs: 0 },
      inclineDeg: 0,
      spinDrift: false,
      coriolis: { enabled: false },
      distances: [D],
      velocityTempSensitivity: extra.tempSens ?? 0,
      ...(extra.tempRefC != null ? { velocityTempRefC: extra.tempRefC } : {}),
      zero: { atmosphere: profileZeroAtmosphere(entry, atmosphere) }
    });
    const now = computeTrajectory(input);
    const row = now.rows[0];
    if (!row) throw new BallisticsError(`Strela nedoletí na ${fmtTrim(D)} m.`);
    const obs = kind === 'cm'
      ? { distanceM: D, observedDropM: -value / 100 }
      : { distanceM: D, observedCorrection: { value, unit: kind } };

    const muzzleMach = now.muzzleVelocityMs / now.atmosphere.speedOfSoundMs;
    const auto = row.mach >= 1.6 || (muzzleMach < 1.3 && D <= 50) ? 'v0' : 'bc';
    const chosen = $('pr-truing-target').value === 'auto' ? auto : $('pr-truing-target').value;
    const tryRun = (fn) => { try { return { ok: true, r: fn(input, obs) }; } catch (err) { return { ok: false, msg: err instanceof BallisticsError ? err.message : 'Výpočet zlyhal.' }; } };
    const v0 = tryRun(trueMuzzleVelocity);
    const bc = tryRun(trueBallisticCoefficient);
    const main = chosen === 'v0' ? v0 : bc;

    const obsDropCm = kind === 'cm' ? -value : null;
    const lines = [];
    const measured = obsDropCm !== null
      ? ` Namerané: ${qText(obsDropCm / 100, 'offset', { signed: true })}.`
      : ` Namerané: ${fmtSigned(value, 2)} ${kind === 'mrad' ? 'MRAD' : 'MOA'}.`;
    lines.push(el('p', { text: `Výpočet teraz na ${qText(D, 'distance')}: ${qText(row.dropM, 'offset', { signed: true })} (${fmtSigned(row.elevation.mrad, 2)} MRAD), Mach ${fmt(row.mach, 2)}.${measured}` }));
    const reason = chosen === auto && $('pr-truing-target').value === 'auto'
      ? (auto === 'v0' ? 'Strela je na tejto vzdialenosti ešte rýchla (Mach ≥ 1,6) – pokles určuje hlavne v0.' : 'Strela sa blíži k transzonickej zóne – pokles určuje hlavne BC.')
      : 'Zvolené ručne.';
    lines.push(el('p', { cls: 'muted small', text: reason }));

    pr.truing = null;
    const result = el('div', { cls: 'truing-result' });
    if (main.ok) {
      const isV0 = chosen === 'v0';
      const newVal = isV0 ? Math.round(main.r.muzzleVelocityMs * 10) / 10 : Math.round(main.r.bc * 1000) / 1000;
      result.append(el('strong', {
        text: isV0
          ? `Navrhovaná v0: ${qText(newVal, 'velocity', { digits: 1 })} (teraz ${qText(p.muzzleVelocityMs, 'velocity', { digits: 1 })}, ${qText(newVal - p.muzzleVelocityMs, 'velocity', { signed: true, digits: 1 })})`
          : `Navrhované BC: ${fmt(newVal, 3)} ${p.bullet.dragModel} (teraz ${fmt(p.bullet.bc, 3)}, ${fmtSigned(((newVal / p.bullet.bc) - 1) * 100, 1)} %)`
      }));
      if (main.r.lowSensitivity) result.append(el('p', { cls: 'hint hint--warn', text: 'Pozor: vzdialenosť je blízko nastrelenia, pokles je tu málo citlivý – výsledok je neistý. Merajte ďalej.' }));
      pr.truing = { key: entry.key, kind: chosen, value: newVal, dragModel: p.bullet.dragModel };
      const apply = el('button', {
        cls: 'btn btn-primary btn-sm',
        text: entry.kind === 'user' ? `Uložiť do profilu „${entry.name}“` : 'Uložiť ako nový vlastný profil',
        attrs: { type: 'button', 'data-pr': 'truing-apply' }
      });
      result.append(apply);
    } else {
      result.append(el('strong', { text: main.msg }));
    }
    const other = chosen === 'v0' ? bc : v0;
    if (other.ok) {
      result.append(el('p', {
        cls: 'muted small',
        text: chosen === 'v0'
          ? `Pre porovnanie – úprava cez BC: ${fmt(other.r.bc, 3)} ${p.bullet.dragModel}.`
          : `Pre porovnanie – úprava cez v0: ${qText(other.r.muzzleVelocityMs, 'velocity', { digits: 1 })}.`
      }));
    }
    out.replaceChildren(...lines, result);
    out.hidden = false;
    toast(main.ok ? 'Návrh truingu pripravený.' : main.msg, { type: main.ok ? 'info' : 'error' });
  } catch (err) {
    const msg = err instanceof BallisticsError ? err.message : 'Truing zlyhal.';
    if (!(err instanceof BallisticsError)) console.error(err);
    toast(msg, { type: 'error', duration: 5000 });
  }
}

function applyProfileTruing() {
  const t = pr.truing;
  if (!t) return;
  const entry = getEntry(t.key);
  if (!entry) return;
  const path = t.kind === 'v0' ? 'muzzleVelocityMs' : 'bullet.bc';
  let target;
  if (entry.kind === 'user') {
    target = entry.user;
  } else {
    if (library.profiles.length >= MAX_PROFILES) { toast(`Maximum je ${MAX_PROFILES} profilov.`, { type: 'warn' }); return; }
    const now = Date.now();
    target = sanitizeProfile({ parentId: entry.id, name: `${entry.name} – truing`, values: {}, created: now, updated: now }).profile;
    library.profiles.push(target);
  }
  setPathValue(target.values, path, t.value);
  if (t.kind === 'bc') setPathValue(target.values, 'bullet.dragModel', t.dragModel);
  target.updated = Date.now();
  if (!saveLibrary()) return;
  pr.truing = null;
  $('pr-truing-out').hidden = true;
  refreshProfileViews();
  $('pr-truing-profile').value = `u:${target.id}`;
  toast(`${t.kind === 'v0' ? `v0 ${fmt(t.value, 1)} m/s` : `BC ${fmt(t.value, 3)}`} uložené do profilu „${target.name}“.`);
}

/* ---------- Prijatý zdieľaný profil ---------- */
function showIncomingShare() {
  const raw = pendingShare;
  pendingShare = null;
  if (raw == null) return;
  const decoded = decodeSharedProfile(raw);
  const card = $('pr-incoming');
  if (!decoded) {
    pr.incoming = null;
    card.hidden = true;
    toast('Odkaz na profil je neplatný alebo poškodený – nič sa neuložilo.', { type: 'error', duration: 6000 });
    return;
  }
  const { profile, dropped } = decoded;
  profile.verification = 'NOMINAL_OVERIT';
  pr.incoming = profile;
  const resolved = resolveEntry(userEntry(profile));
  const dl = el('dl', { cls: 'kv' });
  const row = (k, v) => dl.append(el('dt', { text: k }), el('dd', { text: v }));
  row('Názov', profile.name);
  if (profile.label) row('Označenie', profile.label);
  row('Šablóna', getPreset(profile.parentId).name);
  for (const path of COUNTED_FIELDS) {
    if (resolved.origin[path] !== ORIGIN_USER) continue;
    const v = getPathValue(resolved.profile, path);
    row(FIELD_LABELS[path], typeof v === 'number' ? fmtTrim(v) : String(v));
  }
  if (profile.note) row('Poznámka', profile.note);
  const c = originCounts(resolved);
  const body = $('pr-incoming-body');
  body.replaceChildren(dl, originBar(c));
  if (dropped.length) body.append(el('p', { cls: 'hint hint--warn', text: `Neplatné hodnoty boli zahodené: ${dropped.join(', ')}.` }));
  card.hidden = false;
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast(`Prijatý profil „${profile.name}“ – skontrolujte a uložte.`);
}

function saveIncoming() {
  const p = pr.incoming;
  if (!p) return;
  if (library.profiles.length >= MAX_PROFILES) { toast(`Maximum je ${MAX_PROFILES} profilov.`, { type: 'warn' }); return; }
  const now = Date.now();
  p.id = newId();
  p.created = now;
  p.updated = now;
  library.profiles.push(p);
  if (!saveLibrary()) return;
  pr.incoming = null;
  $('pr-incoming').hidden = true;
  refreshProfileViews({ recalc: false });
  toast(`Profil „${p.name}“ uložený medzi vaše profily.`);
}

function initProfiles() {
  const panel = $('panel-profiles');
  if (!panel) return;
  renderPresetCards();
  fillEntrySelect($('pr-truing-profile'));
  renderProfileList();

  panel.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pr]');
    if (btn) {
      const key = btn.dataset.key;
      const id = key?.startsWith('u:') ? key.slice(2) : null;
      switch (btn.dataset.pr) {
        case 'use': useEntry(key); break;
        case 'copy-preset': openEditor({ mode: 'new', parentId: key }); toast('Úprava šablóny – uloží sa ako nový vlastný profil.'); break;
        case 'edit': openEditor({ mode: 'edit', id }); break;
        case 'duplicate': duplicateProfile(id); break;
        case 'share': selectTab('settings'); $('st-share-profile').value = key; shareProfile(); break;
        case 'delete': armConfirm(btn, 'Naozaj vymazať?', () => deleteProfile(id)); break;
        case 'truing-apply': applyProfileTruing(); break;
        default: break;
      }
      return;
    }
    const act = e.target.closest('[data-action]')?.dataset.action;
    if (act === 'pr-new') { openEditor({ mode: 'new', parentId: getEntry($('profile').value)?.parent.id ?? 'A' }); toast('Nový profil – prázdne polia použijú nominál šablóny.'); }
    else if (act === 'pr-cancel') { closeEditor(); toast('Úprava zrušená, nič sa neuložilo.'); }
    else if (act === 'pr-incoming-save') saveIncoming();
    else if (act === 'pr-incoming-drop') { pr.incoming = null; $('pr-incoming').hidden = true; toast('Zdieľaný profil zahodený.'); }
  });

  const form = editorForm();
  form.addEventListener('input', debounce(() => updateEditor(), 120));
  form.addEventListener('change', (e) => {
    if (e.target.id === 'pe-parent' && pr.editing?.mode !== 'edit') {
      $('pr-editor-title').textContent = `Nový profil zo šablóny ${e.target.value}`;
    }
    if (e.target.id === 'pe-estimate') toast(e.target.checked ? 'Hrubý odhad v0 podľa hlavne zapnutý – len ak nezadáte vlastnú v0.' : 'Odhad v0 podľa hlavne vypnutý.');
    updateEditor();
  });
  form.addEventListener('submit', saveEditor);
  $('pr-truing-form').addEventListener('submit', runProfileTruing);

  profilesReady = true;
  if (pendingShare != null) showIncomingShare();
}

/* =========================================================
   Záložka Nastavenia – záloha, zdieľanie, audit, jednotky
   ========================================================= */
const LIBRARY_FORMAT = 'balistiqs-library';
const SHARE_FORMAT = 'balistiqs-profile';
const MAX_SHARE_CHARS = 8000;
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/* ---------- Base64 URL (UTF-8) ---------- */
function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Profil bez interných údajov (id, časy) – na zdieľanie. */
function shareablePayload(u) {
  const { id, created, updated, ...rest } = u;
  return { f: SHARE_FORMAT, v: 1, p: rest };
}

/** Bezpečné dekódovanie odkazu: dĺžka, znaky, UTF-8, JSON, formát a prísna validácia profilu. */
function decodeSharedProfile(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_SHARE_CHARS) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const data = JSON.parse(fromBase64Url(raw));
    if (!data || typeof data !== 'object' || data.f !== SHARE_FORMAT || data.v !== 1) return null;
    return sanitizeProfile(data.p, { keepId: false });
  } catch (e) {
    return null;
  }
}

function updateShareAvailability() {
  const has = library.profiles.length > 0;
  $('st-share-profile').disabled = !has;
  document.querySelector('[data-action="st-share"]').disabled = !has;
  if (!has) {
    $('st-share-profile').replaceChildren(el('option', { text: 'Najprv si uložte vlastný profil', attrs: { value: '' } }));
  }
}

async function shareProfile() {
  const entry = getEntry(val('st-share-profile'));
  if (!entry || entry.kind !== 'user') { toast('Vyberte vlastný profil na zdieľanie.', { type: 'warn' }); return; }
  const code = toBase64Url(JSON.stringify(shareablePayload(entry.user)));
  if (code.length > MAX_SHARE_CHARS) { toast('Profil je na odkaz príliš dlhý – skráťte poznámku.', { type: 'error' }); return; }
  const url = `${location.origin}${location.pathname}#share=${code}`;
  $('st-share-url').value = url;
  $('st-share-out').hidden = false;
  const ok = await copyText(url);
  if (ok) toast(`Odkaz na „${entry.name}“ skopírovaný do schránky.`);
  else {
    $('st-share-url').select();
    toast('Kopírovanie zlyhalo – odkaz je označený nižšie, skopírujte ho ručne.', { type: 'warn', duration: 5000 });
  }
}

/* ---------- Export / import ---------- */
function exportLibrary() {
  const data = {
    format: LIBRARY_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: { theme: currentTheme(), units: unitProfile },
    profiles: library.profiles
  };
  downloadFile(`balistiqs-profily-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
  toast(`Exportovaných ${library.profiles.length} profilov a nastavenia.`);
}

function importLibrary(e) {
  e.preventDefault();
  const file = $('st-import-file').files?.[0];
  if (!file) { toast('Vyberte súbor JSON.', { type: 'warn' }); return; }
  if (file.size > MAX_IMPORT_BYTES) { toast('Súbor je príliš veľký (max. 2 MB).', { type: 'error' }); return; }
  const mode = document.querySelector('input[name="stImportMode"]:checked')?.value === 'replace' ? 'replace' : 'merge';
  if (mode === 'replace') armConfirm($('st-import-btn'), 'Naozaj nahradiť knižnicu?', () => doImport(file, mode));
  else doImport(file, mode);
}

async function doImport(file, mode) {
  const out = $('st-import-out');
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (err) {
    toast('Súbor nie je platný JSON.', { type: 'error' });
    return;
  }
  if (!data || typeof data !== 'object' || data.format !== LIBRARY_FORMAT || !Array.isArray(data.profiles)) {
    toast('Súbor nie je záloha Balistiqs.', { type: 'error' });
    return;
  }
  const incoming = [];
  let invalid = 0;
  let partial = 0;
  const seen = new Set();
  for (const raw of data.profiles.slice(0, MAX_PROFILES)) {
    const s = sanitizeProfile(raw);
    if (!s) { invalid++; continue; }
    if (seen.has(s.profile.id)) s.profile.id = newId();
    seen.add(s.profile.id);
    if (s.dropped.length) partial++;
    incoming.push(s.profile);
  }
  if (data.profiles.length > MAX_PROFILES) invalid += data.profiles.length - MAX_PROFILES;

  let added = 0;
  let updated = 0;
  let skipped = 0;
  if (mode === 'replace') {
    library.profiles = incoming;
    added = incoming.length;
  } else {
    for (const p of incoming) {
      const i = library.profiles.findIndex((x) => x.id === p.id);
      if (i < 0) {
        if (library.profiles.length >= MAX_PROFILES) { skipped++; continue; }
        library.profiles.push(p);
        added++;
      } else if (p.updated > library.profiles[i].updated && !sameJson(p, library.profiles[i])) {
        library.profiles[i] = p;
        updated++;
      } else {
        skipped++;
      }
    }
  }

  const s = data.settings && typeof data.settings === 'object' ? data.settings : {};
  const applied = [];
  if (s.theme === 'dark' || s.theme === 'light') { applyTheme(s.theme); applied.push('téma'); }
  if (typeof s.units === 'string' && Object.prototype.hasOwnProperty.call(UNIT_PROFILES, s.units)) { setUnits(s.units, { notify: false }); applied.push('jednotky'); }

  if (!saveLibrary()) return;
  if (pr.editing && pr.editing.id && !findUser(pr.editing.id)) closeEditor();
  refreshProfileViews();
  $('st-import-file').value = '';

  const summary = mode === 'replace'
    ? `Knižnica nahradená: ${added} profilov.`
    : `Zlúčené: ${added} nových, ${updated} aktualizovaných, ${skipped} bez zmeny.`;
  const extra = [];
  if (invalid) extra.push(`${invalid} neplatných preskočených`);
  if (partial) extra.push(`${partial} s opravenými poľami`);
  if (applied.length) extra.push(`nastavenia: ${applied.join(', ')}`);
  out.textContent = summary + (extra.length ? ` (${extra.join('; ')})` : '');
  out.hidden = false;
  toast(summary);
}

/* ---------- Audit nominálnych hodnôt ---------- */
function auditChip(text, cls, key, path, kind) {
  return el('button', { cls: `audit-chip audit-chip--${cls}`, text, attrs: { type: 'button', 'data-audit': kind, 'data-key': key, 'data-path': path } });
}

function renderAudit() {
  const box = $('st-audit');
  let total = 0;
  const items = allEntries().map((entry) => {
    const item = el('div', { cls: 'audit-item' });
    const head = el('div', { cls: 'audit-head' });
    head.append(el('strong', { text: entry.name }), verificationChip(entry.verification));
    const body = el('div', { cls: 'audit-chips' });
    let note = '';
    if (entry.kind === 'preset') {
      note = `Šablóna – všetkých ${COUNTED_FIELDS.length} polí je nominálnych (NOMINAL_OVERIT). Najmä overte:`;
      for (const path of entry.parent.verify) {
        body.append(auditChip(FIELD_LABELS[path] ?? path, 'overit', entry.key, path, 'preset'));
        total++;
      }
    } else {
      const resolved = resolveEntry(entry);
      const fb = COUNTED_FIELDS.filter((p) => resolved.origin[p] === ORIGIN_FALLBACK);
      for (const path of fb) {
        body.append(auditChip(`${FIELD_LABELS[path]}: nominál`, 'fallback', entry.key, path, 'user'));
        total++;
      }
      if (entry.verification === 'NOMINAL_OVERIT') {
        const own = COUNTED_FIELDS.filter((p) => resolved.origin[p] === ORIGIN_USER);
        for (const path of own) {
          body.append(auditChip(`${FIELD_LABELS[path]}: neoverené`, 'overit', entry.key, path, 'user'));
          total++;
        }
      }
      note = !fb.length && entry.verification !== 'NOMINAL_OVERIT'
        ? 'Všetky polia sú vlastné a profil je overený.'
        : `${fb.length} polí na NOMINAL_FALLBACK${entry.verification === 'NOMINAL_OVERIT' ? ', profil je označený NOMINAL_OVERIT' : ''}.`;
    }
    item.append(head, el('p', { cls: 'muted small', text: note }), body);
    if (!body.children.length) item.classList.add('audit-item--ok');
    return item;
  });
  box.replaceChildren(...items);
  $('st-audit-count').textContent = `${total} na overenie`;
}

function openFromAudit(btn) {
  const entry = getEntry(btn.dataset.key);
  if (!entry) return;
  selectTab('profiles');
  if (entry.kind === 'preset') {
    openEditor({ mode: 'new', parentId: entry.id, focusPath: btn.dataset.path });
    toast(`Šablóna je zamknutá – ${FIELD_LABELS[btn.dataset.path] ?? 'pole'} upravíte v novom vlastnom profile.`);
  } else {
    openEditor({ mode: 'edit', id: entry.id, focusPath: btn.dataset.path });
    toast(`Upravte pole ${FIELD_LABELS[btn.dataset.path] ?? ''}.`);
  }
}

/* ---------- Jednotky ---------- */
function unitsHint() {
  const u = getUnits(unitProfile);
  return `Výsledky: vzdialenosť ${u.distance}, odchýlky ${u.offset}, rýchlosť ${u.velocity}, energia ${u.energy}, hmotnosť ${u.mass}. Vstupy vo formulároch ostávajú metrické (m, mm, m/s, °C, hPa).`;
}

function setUnits(id, { notify = true } = {}) {
  if (!Object.prototype.hasOwnProperty.call(UNIT_PROFILES, id)) return;
  unitProfile = id;
  storage.set(STORAGE_UNITS, id);
  document.querySelectorAll('input[name="units"]').forEach((r) => { r.checked = r.value === id; });
  if ($('st-units-hint')) $('st-units-hint').textContent = unitsHint();
  if (state.last) calculate();
  if (profilesReady) renderProfileList();
  if (notify) toast(`Jednotky: ${UNIT_PROFILES[id].label}.`);
}

/* ---------- Service Worker a cache ---------- */
function askSwVersion(worker) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 1500);
    ch.port1.onmessage = (ev) => {
      clearTimeout(t);
      resolve(ev.data && typeof ev.data.version === 'string' ? ev.data : null);
    };
    try { worker.postMessage({ type: 'GET_VERSION' }, [ch.port2]); } catch (e) { clearTimeout(t); resolve(null); }
  });
}

async function refreshSwInfo() {
  const out = $('st-sw-version');
  const cacheOut = $('st-cache-info');
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') {
    out.textContent = 'nepodporovaný (prehliadač alebo otvorené zo súboru)';
  } else {
    const ctrl = navigator.serviceWorker.controller;
    if (!ctrl) out.textContent = 'neaktívny – aktivuje sa po obnovení stránky';
    else {
      const info = await askSwVersion(ctrl);
      out.textContent = info ? `${info.version} (aktívny)` : 'aktívny, verziu nevrátil (staršia verzia)';
    }
  }
  if ('caches' in window) {
    try {
      const keys = (await caches.keys()).filter((k) => k.startsWith('balistiqs-'));
      cacheOut.textContent = keys.length ? keys.join(', ') : 'prázdna';
    } catch (e) { cacheOut.textContent = 'nedostupná'; }
  } else cacheOut.textContent = 'nepodporovaná';
}

async function forceUpdate() {
  toast('Čistím cache a odregistrujem Service Worker…');
  try {
    if ('caches' in window) {
      for (const k of await caches.keys()) if (k.startsWith('balistiqs-')) await caches.delete(k);
    }
    if ('serviceWorker' in navigator) {
      for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister();
    }
  } catch (e) {
    toast('Cache sa nepodarilo úplne vyčistiť – obnovte stránku ručne.', { type: 'error' });
    return;
  }
  toast('Hotovo – načítavam najnovšiu verziu…');
  setTimeout(() => location.reload(), 900);
}

function restoreTemplates() {
  for (const id of OVERRIDE_INPUTS) $(id).value = '';
  fillProfileSelect();
  $('profile').value = PRESETS[0].id;
  applyProfile(currentEntry(), { reset: true });
  saveForm();
  calculate();
  if (profilesReady) renderProfileList();
  if (targetReady) refreshTargetProfileInfo();
  toast('Šablóny A, B, C obnovené – prepisy v Balistike zrušené, vybraný Profil A.');
}

function initSettings() {
  const panel = $('panel-settings');
  if (!panel) return;
  fillEntrySelect($('st-share-profile'), { presets: false });
  updateShareAvailability();
  document.querySelectorAll('input[name="units"]').forEach((r) => { r.checked = r.value === unitProfile; });
  $('st-units-hint').textContent = unitsHint();

  panel.addEventListener('click', (e) => {
    const chip = e.target.closest('button[data-audit]');
    if (chip) { openFromAudit(chip); return; }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.dataset.action) {
      case 'st-export': exportLibrary(); break;
      case 'st-share': shareProfile(); break;
      case 'st-restore': armConfirm(btn, 'Naozaj obnoviť?', restoreTemplates); break;
      case 'st-force-update': forceUpdate(); break;
      default: break;
    }
  });
  panel.addEventListener('change', (e) => {
    if (e.target.name === 'units') setUnits(e.target.value);
    if (e.target.name === 'stImportMode') {
      $('st-import-hint').textContent = e.target.value === 'replace'
        ? 'Nahradiť: všetky súčasné vlastné profily sa zmažú a nahradia profilmi zo súboru. Odporúčame najprv exportovať zálohu.'
        : 'Zlúčiť: pridá nové profily a aktualizuje tie s rovnakým ID, ak sú v súbore novšie.';
      $('st-import-btn').textContent = e.target.value === 'replace' ? 'Importovať a nahradiť' : 'Importovať';
      toast(e.target.value === 'replace' ? 'Režim importu: Nahradiť.' : 'Režim importu: Zlúčiť.');
    }
  });
  $('st-import-form').addEventListener('submit', importLibrary);
  $('st-share-url').addEventListener('focus', (e) => e.target.select());
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('controllerchange', () => refreshSwInfo());

  settingsReady = true;
  renderAudit();
  refreshSwInfo();
}

/* ---------- Online / offline ---------- */
function updateOnlineStatus(notify) {
  const el2 = $('offline-status');
  const online = navigator.onLine;
  if (el2) el2.textContent = online ? 'online' : 'offline';
  if (notify) toast(online ? 'Pripojenie obnovené.' : 'Ste offline – aplikácia funguje ďalej.', { type: online ? 'info' : 'warn' });
}

/* ---------- Service Worker ---------- */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol === 'file:') return;

  const hadController = Boolean(navigator.serviceWorker.controller);

  const register = () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'activated' && !hadController) {
              toast('Aplikácia je pripravená na použitie offline.');
            }
          });
        });
      })
      .catch(() => toast('Offline režim sa nepodarilo aktivovať.', { type: 'error' }));
  };
  // Modul sa môže spustiť až po udalosti load.
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('Aplikácia bola aktualizovaná. Obnovte stránku pre novú verziu.', { duration: 6000 });
  });
}

/* ---------- Štart ---------- */
initTheme();
loadLibrary();
initTabs();
initBallistics();
initTarget();
initProfiles();
initSettings();
updateOnlineStatus(false);
window.addEventListener('online', () => updateOnlineStatus(true));
window.addEventListener('offline', () => updateOnlineStatus(true));
registerServiceWorker();

// Verejné API pre ďalšie moduly
window.App = Object.freeze({ toast, selectTab, applyTheme, setUnits });
