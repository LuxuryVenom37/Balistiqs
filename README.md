> **English summary:** Balistiqs is an offline-first PWA ballistic calculator (point-mass 3DOF, RK4, G1/G7 drag) with zeroing, target-correction and profile tools, written in plain JavaScript with no dependencies.
> The UI is in Slovak; all data stays on the device, and every result is a simulation that must be verified by live fire.

# Balistiqs – offline balistická kalkulačka

[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)](#inštalácia-do-telefónu-ios--android)
[![Offline-First](https://img.shields.io/badge/Offline--First-Service%20Worker-34c2a5)](#test-offline-režimu-režim-lietadlo)
[![Vanilla JS](https://img.shields.io/badge/Vanilla%20JS-ES%20modules-F7DF1E?logo=javascript&logoColor=black)](#architektúra)
[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**Živé demo:** `https://LuxuryVenom37.github.io/Balistiqs/`

Balistiqs je inštalovateľná webová aplikácia (PWA). Počíta dráhu strely, korekcie na terč a nastrelenie mieridiel a spravuje profily zbraní. Po prvom načítaní funguje úplne bez internetu. Nemá server, účty ani analytiku, všetky údaje ostávajú v `localStorage` vášho zariadenia.

> ⚠️ **Bezpečnostné upozornenie:** Výsledky sú numerická simulácia, nie záruka zásahu. Pred praktickým použitím ich vždy overte streľbou na známe vzdialenosti. Pozrite si sekciu [Limity simulácie a zodpovednosť](#limity-simulácie-a-zodpovednosť).

---

## Obsah

- [Funkcie](#funkcie)
- [Screenshoty](#screenshoty)
- [Štruktúra priečinka](#štruktúra-priečinka)
- [Fyzikálny model](#fyzikálny-model)
- [Architektúra](#architektúra)
- [Limity simulácie a zodpovednosť](#limity-simulácie-a-zodpovednosť)
- [Lokálne spustenie](#lokálne-spustenie)
- [Nasadenie na GitHub Pages](#nasadenie-na-github-pages)
- [PNG ikony 192×192 a 512×512](#png-ikony-192192-a-512512)
- [Inštalácia do telefónu (iOS / Android)](#inštalácia-do-telefónu-ios--android)
- [Test offline režimu (režim Lietadlo)](#test-offline-režimu-režim-lietadlo)
- [Testy](#testy)
- [Licencia](#licencia)

---

## Funkcie

### 1. Balistika
- Tri zamknuté šablóny (.308 Win, .223 Rem, 9×19 mm) a vlastné profily. Prázdne pole automaticky použije nominálnu hodnotu šablóny. Oranžový štítok ukazuje, ktoré polia bežia na nominále.
- Atmosféra: teplota, vlhkosť, staničný tlak alebo QNH s nadmorskou výškou. Voliteľne aj iné podmienky pri nastreľovaní (Zero Atmosphere).
- Vietor zadaný na interaktívnom SVG ciferníku (hodiny 1–12 alebo 0–360°) a sklon −60° až +60°.
- Pokročilý režim: teplotná citlivosť pušného prachu, gyroskopická stabilita Sg (Miller), spin drift (Litz, RH/LH) a Coriolisov jav.
- DOPE tabuľka s časom letu, rýchlosťou, Machovým číslom, energiou, poklesom, korekciou v MRAD / MOA / klikoch, snosom vetra a spin driftom. Transzonická (Mach 1,2–0,8) a podzvuková zóna sú farebne odlíšené.
- Interaktívny graf dráhy, PBR/GEE (dostrel priamej strely), truing v0 alebo BC.
- Kopírovanie tabuľky, export CSV a tlačová DOPE karta.

### 2. Terč – kalibrácia a nastreľovanie
- **Optika:** kliky 0,1 / 0,05 MRAD, 1 cm/100 m, 1/4, 1/8 a 1/2 MOA alebo vlastná hodnota, s prepínačom True MOA / IPHY. Výstup je presný počet klikov, zaokrúhlené kliky, smer a zvyšková chyba.
- **Kolimátor:** predvoľby a vlastné „X mm na Y m“, rýchle vzdialenosti 7–50 m, upozornenie na vplyv HOB.
- **Mechanické mieridlá:** posun cieľnika alebo mušky na 0,01 mm (podobné trojuholníky), kliky mikrometra, nová výška mušky a schéma pravidla FORS.
- Ťahateľný bod zásahu cez Pointer Events (prst aj myš), tri pozadia terča a cieľová odchýlka.
- Prepočet nastrelenia na inú vzdialenosť cez výpočtové jadro.

### 3. Profily
- Editor všetkých parametrov profilu so štítkami pôvodu VLASTNÉ / NOMINÁL / NEPLATNÉ a stavom overenia `NOMINAL_OVERIT` / `OVERENE_BOX` / `NAMERANE_CHRONO`.
- Odporúčanie krivky G1/G7 podľa tvaru strely a voliteľný hrubý odhad v0 podľa dĺžky hlavne (predvolene vypnutý).
- Vytvorenie, úprava, duplikovanie a vymazanie profilov (CRUD) s počítadlom vlastných a nominálnych polí.
- Truing pomocník navrhne úpravu v0 (bližšie vzdialenosti) alebo BC (dlhšie vzdialenosti).

### 4. Nastavenia
- Export a import celej knižnice v JSON (zlúčiť alebo nahradiť).
- Zdieľanie profilu odkazom `#share=` s Base64 kódovaním. Odkaz sa pri otvorení prísne validuje, text sa vypisuje len cez `textContent` a profil sa uloží až po potvrdení.
- Audit polí, ktoré bežia na nominálnych hodnotách.
- Profil jednotiek SK Hybrid / Metrické / Imperiálne, tmavý a svetlý režim, obnova šablón.
- Verzia Service Workera a tlačidlo „Vynútiť aktualizáciu / Vyčistiť cache“.

---

## Screenshoty

Mobilné zobrazenie (šírka 390 px, tmavý režim):

| Balistika | Terč | Profily | Nastavenia |
|---|---|---|---|
| ![Balistika – korekcia na cieľ a graf dráhy](docs/screenshots/balistika.png) | ![Terč – zásah na terči v režime Optika](docs/screenshots/terc.png) | ![Profily – zamknuté šablóny](docs/screenshots/profily.png) | ![Nastavenia – záloha a zdieľanie](docs/screenshots/nastavenia.png) |

Snímky sú v priečinku [`/docs/screenshots/`](docs/screenshots/). Po zmene vzhľadu ich nahraďte novými s rovnakým názvom.

---

## Štruktúra priečinka

```
Balistiqs/
├── index.html          # rozloženie aplikácie (4 záložky), PWA meta značky
├── styles.css          # mobile-first štýly, tmavá/svetlá téma, tlač
├── app.js              # UI (ES modul): záložky, formuláre, SVG grafy, profily, nastavenia
├── ballistics.js       # výpočtové jadro – čistá fyzika bez DOM
├── presets.js          # 3 zamknuté šablóny, fallback logika, jednotky
├── sw.js               # Service Worker (cache-first, offline)
├── manifest.json       # PWA manifest
├── icon.svg            # vektorová ikona
├── icon-192.png        # PNG ikona 192×192 (Android, iOS)
├── icon-512.png        # PNG ikona 512×512 (Android, maskovateľná)
├── .nojekyll           # GitHub Pages bez Jekyllu
├── LICENSE             # MIT
├── README.md
├── docs/
│   └── screenshots/    # snímky obrazovky do README (balistika, terc, profily, nastavenia .png)
└── tests/
    ├── ballistics.test.mjs   # nezávislé testy fyziky
    └── presets.test.mjs      # testy šablón a fallbackov
```

---

## Fyzikálny model

| Oblasť | Použitý model |
|---|---|
| Pohyb strely | Hmotný bod, 3 stupne voľnosti (3DOF), integrácia **Runge-Kutta 4. rádu**. Krok 1 ms a najviac 0,75 m dráhy, takže pri rýchlostiach nad 750 m/s je krok kratší. |
| Odpor vzduchu | a = (π/8)·ρ·C<sub>d</sub>(M)·\|v−w\|·(v−w) / BC<sub>SI</sub>, kde BC v lb/in² sa prevádza na kg/m² (×703,07). C<sub>d</sub> sa berie zo štandardných tabuliek **G1** a **G7** s monotónnou interpoláciou PCHIP (Fritsch–Carlson). |
| Atmosféra | Hustota vlhkého vzduchu (tlak nasýtených pár podľa Tetens/Magnus) a rýchlosť zvuku z teploty. Tlak staničný alebo QNH prepočítaný na nadmorskú výšku. Hustota sa mení s výškou dráhy (exponenciálny pokles). |
| Vietor | Rozklad na čelnú a bočnú zložku. Smer udáva, odkiaľ vietor fúka (12 h = protivietor, 3 h = sprava). Vietor je pozdĺž celej dráhy konštantný. |
| Sklon | Gravitácia sa otáča priamo v integrácii (sústava zámernej priamky). Vodorovná vzdialenosť d·cos θ. |
| Nastrelenie | Numerické hľadanie uhla nastrelenia s HOB, cieľovou odchýlkou a voliteľnou atmosférou pri nastreľovaní. |
| Stabilita a spin drift | Millerov vzorec pre S<sub>g</sub> (s korekciou na hustotu a rýchlosť), Litzov empirický spin drift podľa smeru drážok RH/LH. |
| Coriolis | a = −2Ω×v (zemepisná šírka a azimut streľby). |
| Truing | Bisekcia v0 alebo BC tak, aby vypočítaný pokles sedel s nameraným. Blízko vzdialenosti nastrelenia sa výsledok označí ako neistý. |
| Uhly | MRAD, True MOA (2,9089 cm/100 m), IPHY / Shooter's MOA (2,7778 cm/100 m), posun mieridiel na 0,01 mm. |

Jadro nikdy nevráti `NaN` ani `Infinity`. Neplatný vstup vyhodí `BallisticsError` so slovenskou správou.

## Architektúra

- **Bez závislostí a bez build kroku.** Čisté ES moduly (`<script type="module">`): `app.js` importuje `ballistics.js` a `presets.js`.
- **Oddelené vrstvy:** `ballistics.js` je čistá fyzika bez DOM, `presets.js` obsahuje dáta a validáciu, `app.js` celé UI. Výpočtové moduly sa dajú testovať samostatne v Node.js.
- **Bezpečnosť:** žiadne `eval` ani `innerHTML` s používateľskými dátami. Všetok text ide cez `textContent`. Importované a zdieľané profily prechádzajú whitelistom kľúčov a kontrolou typov a rozsahov.
- **Offline:** Service Worker s precache všetkých súborov (relatívne cesty `./`, takže funguje aj na podceste GitHub Pages) a stratégiou cache-first. Po každej zmene súborov sa zvyšuje `CACHE_VERSION` v `sw.js`.
- **Údaje:** iba `localStorage` (`balistiqs.*`). Nič sa neodosiela.

---

## Limity simulácie a zodpovednosť

> **Balistiqs je numerická simulácia s obmedzenou presnosťou. Nenahrádza overenie streľbou ani údaje výrobcu streliva a zbrane.**

- Model hmotného bodu (3DOF) nezahŕňa aerodynamický skok, precesiu, nutáciu ani zmenu odporu s uhlom nábehu.
- Krivky G1 a G7 popisujú referenčné strely. Skutočná strela sa od nich líši, takže jej BC sa mení s rýchlosťou a výsledky na dlhé vzdialenosti sa rozchádzajú.
- V **transzonickej zóne** (Mach 1,2–0,8) je výpočet výrazne menej istý a strela môže stratiť stabilitu.
- Hodnoty šablón sú **nominálne** a treba ich overiť (`NOMINAL_OVERIT`).
- Vietor je po celej dráhe rovnaký. Prúdenie, nárazy ani zmena vetra s výškou sa nemodelujú.
- Spin drift (Litz) a stabilita (Miller) sú empirické vzťahy pre bežné strely.
- Teplotná citlivosť v0 a odhad v0 podľa dĺžky hlavne sú lineárne aproximácie.

**Za bezpečné zaobchádzanie so zbraňou, dodržiavanie zákonov a za každý výstrel zodpovedá výlučne používateľ.** Softvér sa poskytuje „tak, ako je“, bez záruky (pozri [LICENSE](./LICENSE)).

---

## Lokálne spustenie

ES moduly a Service Worker **nefungujú cez `file://`**, aplikáciu treba otvoriť cez HTTP server:

```bash
# Python 3
python -m http.server 8000

# alebo Node.js
npx serve .
```

Potom otvorte `http://localhost:8000/`. Na `localhost` funguje Service Worker aj bez HTTPS.

> Server musí pre adresár vracať `index.html` (oba príkazy vyššie to robia). Inak zlyhá precache položky `./` a Service Worker sa nenainštaluje.

## Nasadenie na GitHub Pages

1. Vytvorte verejný repozitár (napr. `Balistiqs`) a nahrajte doň obsah priečinka:
   ```bash
   git init
   git add .
   git commit -m "Balistiqs – prvé vydanie"
   git branch -M main
   git remote add origin https://github.com/LuxuryVenom37/Balistiqs.git
   git push -u origin main
   ```
2. Na GitHube otvorte **Settings → Pages**. V časti **Source** zvoľte *Deploy from a branch*, vetvu `main` a priečinok `/ (root)`, potom kliknite na **Save**.
3. Po 1–2 minútach beží aplikácia na `https://LuxuryVenom37.github.io/Balistiqs/`. Rovnaká adresa je v odkaze na živé demo a v `og:url` / `og:image` v `index.html`.
4. Súbor `.nojekyll` vypína Jekyll, takže sa súbory zverejnia bez úprav.
5. **Pri každej aktualizácii** zvýšte `CACHE_VERSION` v `sw.js` (aktuálne `v7`, ďalšia `v8`), aby si zariadenia stiahli novú verziu. V aplikácii ju možno vynútiť aj tlačidlom *Nastavenia → Vynútiť aktualizáciu / Vyčistiť cache*.

## PNG ikony 192×192 a 512×512

Repozitár už obsahuje `icon-192.png` a `icon-512.png` vygenerované z `icon.svg`. Pri zmene ikony ich vytvorte znova. Pre iOS je dôležité, aby PNG **nemali priehľadné rohy**: iOS si rohy zaobľuje sám a priehľadné miesta vyplní čiernou. Preto pred exportom v kópii SVG zmeňte `rx="112"` na `rx="0"`, aby pozadie siahalo až do rohov. Rovnaký súbor potom poslúži aj ako *maskable* ikona pre Android.

```bash
# Inkscape 1.x
inkscape icon-full.svg -w 192 -h 192 -o icon-192.png
inkscape icon-full.svg -w 512 -h 512 -o icon-512.png

# ImageMagick 7 (s podporou SVG cez rsvg/inkscape)
magick -background none -density 384 icon-full.svg -resize 192x192 icon-192.png
magick -background none -density 384 icon-full.svg -resize 512x512 icon-512.png
```

Bez inštalácie nástrojov: otvorte `icon-full.svg` v prehliadači, vykreslite ho do `<canvas>` s rozmerom 192 alebo 512 px a uložte cez `canvas.toDataURL('image/png')`. Prípadne použite online konvertor SVG → PNG.

Ikony sú prepojené na troch miestach:
- `manifest.json` → `icons` (192 a 512 *any*, 512 *maskable*),
- `index.html` → `<link rel="apple-touch-icon" href="./icon-192.png">`,
- `sw.js` → `PRECACHE_URLS`.

## Inštalácia do telefónu (iOS / Android)

- **Android (Chrome / Edge):** otvorte demo, menu **⋮ → Inštalovať aplikáciu** (alebo *Pridať na plochu*).
- **iOS (Safari):** tlačidlo **Zdieľať → Pridať na plochu**. Na iOS musí ísť o Safari, iné prehliadače na iOS PWA inštalovať nevedia.

## Test offline režimu (režim Lietadlo)

1. Otvorte aplikáciu online a počkajte na hlásenie *„Aplikácia je pripravená na použitie offline.“*
2. V **Nastaveniach** skontrolujte, že *Service Worker* ukazuje aktuálnu verziu (napr. `v7 (aktívny)`) a *Cache* obsahuje `balistiqs-v7`.
3. Uložte si vlastný profil (záložka Profily), aby ste overili aj `localStorage`.
4. Nainštalujte aplikáciu na plochu (pozri vyššie) a úplne ju zatvorte.
5. Zapnite **režim Lietadlo** (vypnite aj Wi-Fi).
6. Spustite aplikáciu z plochy. Musia fungovať všetky 4 záložky aj výpočet tabuľky a uložený profil musí byť v zozname. *Nastavenia → Pripojenie* ukáže `offline`.
7. Vypnite režim Lietadlo. Aplikácia zobrazí *„Pripojenie obnovené.“*

V desktopovom prehliadači to isté overíte cez **DevTools → Application → Service Workers → Offline** (alebo Network → Offline) a obnovením stránky.

## Testy

Výpočtové moduly majú samostatné testy bez závislostí (Node.js 18+, iba `node:assert/strict`):

```bash
node tests/ballistics.test.mjs
node tests/presets.test.mjs
```

Každý test vypíše riadky `PASS` / `FAIL` a súhrn. Pri zlyhaní skončí s kódom 1, takže sa dá použiť aj v CI.

## Licencia

[MIT](./LICENSE) © 2026 `LuxuryVenom37`
