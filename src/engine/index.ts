/**
 * Unified browser-native Diablo: The Hell 4 (v0.869) Save Archive Engine.
 *
 * Exports:
 *   - PKWARE DCL binary `pkwareExplode` / `pkwareImplode`
 *   - Broken D1 SHA-0 + TH4 stream `codecDecode` / `codecEncode`
 *   - Storm MPQ v1 `parseMpq` / `buildMpq` + `stripSpSessionFiles`
 *   - 64B `PkItemStruct` codec, item spawners & 6-socket gem helpers
 *   - `PkPlayerStruct` (`11,817B`) hero codec & 31-subclass mappings
 *   - Personal Stash (`trans`), 100-page Shared Stash, `additionalherodata`, `wpnswp`, `spellhotkeys`
 *   - Bottom-left anchor Grid engine, Atomic Auto-Sort & Gold pile synchronizer
 *   - `CheckStatsSanitizer` / `CheckPlrStats` validator & `clampToSafe`
 *   - Async browser catalog loader (items, uniques, gems, classes, builds) & O(1) lookup maps
 *   - Item display metadata formatter (`describeItem` incl. unique affixes & set bonuses)
 *   - Unified Save Archive facade (`loadSaveArchive`, `exportSaveArchive`, transfer/drag-drop/auto-sort helpers)
 */

export * from './pkware.ts';
export * from './codec.ts';
export * from './mpq.ts';
export * from './pkitem.ts';
export * from './hero.ts';
export * from './stash.ts';
export * from './grid.ts';
export * from './sanitizer.ts';
export * from './catalog.ts';
export * from './itemDisplay.ts';
export * from './savefile.ts';
export * from './sprites.ts';

export interface EngineStatus {
  readonly ready: boolean;
  readonly stage: 'complete';
  readonly message: string;
}

export function getEngineStatus(): EngineStatus {
  return {
    ready: true,
    stage: 'complete',
    message: 'TH4 v0.869 MPQ, codec, hero, item, socket & sanitizer engine ready.',
  };
}
