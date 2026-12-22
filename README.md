# Diablo: The Hell 4 — Web Save Editor

🌐 **Live Online Editor:** https://varok1987.github.io/diablo-th4-save-editor/  
⚔️ **Companion Cheat Table (FearLess Revolution):** https://fearlessrevolution.com/viewtopic.php?f=4&t=37149&start=75

A 100% client-side, browser-native save archive inspector, character editor, stash manager, socket editor, and item forge for **Diablo: The Hell 4 (v0.872)** — featuring all **4,470** authentic in-game item & gem sprites.

All Storm MPQ v1 parsing, PKWARE DCL binary decompression/compression, Diablo 1 SHA-0 codec encryption, grid validation, and `CheckStatsSanitizer` checks run locally in your browser — save files never leave your machine.

---

## Screenshots

### Equipment Paperdoll, Bags, Item Inspector & 6-Socket Gem Editor
![Equipment Paperdoll, Backpack, Belt, Item Inspector and 6-Socket Gem Editor](docs/screenshots/gear-sockets.png)

### 2-Tier Sanctuary Item Forge & Spawner
![Sanctuary Item Forge with 2-Tier Weapon Sub-Tabs and Pre-Socket Configurator](docs/screenshots/item-forge.png)

### Hero Sheet & Live CheckStatsSanitizer Guard
![Hero and Stats Panel with CheckStatsSanitizer Guard and Gold Vault](docs/screenshots/hero-stats.png)

### Spells, Synergies, Perks & GC Traits Builder
![Spells, Synergies, Perks and Game-Changer Traits Editor](docs/screenshots/spells-builds.png)

---

## Features

- **Bit-Exact TH4 Save Engine**: Full browser-native MPQ v1 (`0x68` block/hash tables, 4096B PKWARE DCL sectors), broken Diablo 1 SHA-0 codec (`"xrgyrkj1"`, signed `sar` shift quirk), and lossless round-trip serialization preserving unknown MPQ entries and untouched byte regions.
- **Hero & Stats Editor**: Edit name, all 31 subclasses, 16 game modes, difficulty unlocks (`0..8`), vendor rank, level, 64-bit XP (with level-band sync), base STR/MAG/DEX/VIT, unspent stat points, fixed-point HP/Mana pools, Gold (with automatic backpack gold pile sync for `CalculateGold`), and 15 permanent masteries.
- **Spells & Builds Editor**: Full editor for all **61 Spells** (with subclass legality checks & safe level caps), **4 Synergy / Character Trait slots** (112 TH4 traits), **29 Game-Changer (GC) Traits** (live 64-bit bitmask), and **302 Perks / Synergies / Symptoms** — synced live with `CheckStatsSanitizer` stat-sum caps.
- **Live `CheckStatsSanitizer` Guard**: Real-time verification of subclass per-stat caps, `CheckPlrStats` total base-stat sum limits, XP ceilings, HP/Mana limits, gold stack caps, and spell masks — with 1-click **Clamp to Sanitizer-Safe Caps**.
- **Paperdoll, Bags & 100-Page Stash Vaults**: Interactive 17-slot equipment paperdoll, 4-slot weapon swap, 8-slot belt, `10×7` backpack, `10×7` sigil bag, `10×5` personal stash (`trans`), and 100-page `10×13` shared stash (`spstash`/`mpstash`) with **HTML5 drag-and-drop**, **1-click cross-container transfers**, **rarity-priority Auto-Sort**, bottom-left anchor grid validation, and 1–100 stash tab unlocker.
- **Item Inspector, 6-Socket Gem Editor & Sanctuary Forge**: Inspect authentic magic-blue Unique affixes and emerald Set bonuses in tooltips/cards, edit item properties, insert up to 6 Gems (120 gems across 12 families × Grades I–X with active Weapon vs. Armor bonus previews), and search/spawn by stat keywords & quick filter chips across **2,895 Base Items**, **4,297 True Uniques**, **26 Sets (120 pieces)**, **120 Gems**, and **5 Sigils** (including full-set batch spawning and pre-socketing).

---

## Important: Single-Player "Apply Edits in Town" Rule

When a Single-Player save (`.ssv`) is saved mid-dungeon, TH4 stores an active dungeon snapshot inside the MPQ (`game`, `perml*`, `templ*`). Clicking **Load Game** in TH4 loads the hero from `game` rather than `sphero`.

- By default, the editor enables **"Apply edits in Town (strip SP dungeon snapshot)"** on export when SP session files are detected.
- Stripping `game`, `perml*`, and `templ*` causes TH4 to spawn your edited character cleanly in Town from `sphero` with 100% of your edited stats, gear, stashes, unlocks, perks, and masteries applied immediately.
- Uncheck the toggle if you want to preserve the raw SP dungeon snapshot verbatim.
- **Always back up your original `.ssv` before replacing it in your TH4 save folder.**

---

## Local Development & Testing

Requires Node.js (v20+) and npm.

```bash
npm install
npm run dev        # Start Vite dev server
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm test           # Run Vitest unit & real .ssv round-trip suite
```

---

## Static Hosting Build

`vite.config.ts` is configured with `base: './'` and relative catalog loading (`./data`), so the production bundle in `dist/` deploys directly to **GitHub Pages**, **Cloudflare Pages**, **Vercel**, or any static file server without path configuration:

```bash
npm run build      # Output static bundle to dist/
npm run preview    # Preview production bundle locally
```

---

## Regenerating TH4 Game Catalogs & Item Sprites

The static JSON catalogs in `public/data/` (`items.json`, `uniques.json`, `gems.json`, `classes.json`, `builds.json`) are extracted statically (read-only, Python 3 stdlib only) from `TH4.exe`:

```bash
python scripts/export_catalogs.py --exe "E:\Diablo\TH4.exe"
python scripts/export_builds.py --exe "E:\Diablo\TH4.exe"
```

All **4,470 authentic Diablo/TH4 item sprites** (`public/sprites/atlas_*.webp` + `manifest.json`) can be regenerated as lossless WebP sprite atlases from your local TH4 installation (`TH4data.mor` & `TH4.exe`, read-only):

```bash
python scripts/export_sprites.py "E:\Diablo"
```
