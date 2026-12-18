/**
 * Inventory, Sigil, Personal Stash, and Shared Stash 2D grid engine for Diablo: The Hell 4.
 *
 * Exact TH4 grid convention (`AutoPlaceSlot` `0x01E1FA20`, `ValidateInvGrid` `0x01FE26E2`):
 * - Cell index = `row * cols + col` (row 0 = top, col 0 = left).
 * - Empty cell = `0`.
 * - For item at `List[k]` (1-based `id = k + 1`) occupying `w x h` at top-left `(col, row)`:
 *   - Bottom-left anchor cell `(row + h - 1, col)` = **`+id`**.
 *   - All other `w * h - 1` cells of the rectangle = **`-id`**.
 * - Post-load validator `0x01FE26E2` deletes any `InvList`/`SigilList` item whose `+id` anchor
 *   is missing from the grid, and zeroes cells referencing out-of-range or empty items.
 */

import type { HeroData, PkItem } from '../types/save';
import {
  createEmptyPkItem,
  createGoldPkItem,
  isEmptyPkItem,
  isGoldPkItem,
  MAX_GOLD_STACK_NORMAL,
} from './pkitem';

export interface GridSpec {
  readonly cols: number;
  readonly rows: number;
  readonly maxItems: number;
  readonly cellType: 'int8' | 'int16';
}

export const GRID_SPECS = {
  inv: { cols: 10, rows: 7, maxItems: 70, cellType: 'int8' },
  sigil: { cols: 10, rows: 7, maxItems: 70, cellType: 'int8' },
  personalStash: { cols: 10, rows: 5, maxItems: 50, cellType: 'int16' },
  sharedStashPage: { cols: 10, rows: 13, maxItems: 130, cellType: 'int16' },
} as const satisfies Record<string, GridSpec>;

export interface GridCoord {
  readonly col: number;
  readonly row: number;
}

export interface GridSize {
  readonly w: number;
  readonly h: number;
}

export interface ItemFootprint {
  readonly itemId: number;
  readonly col: number;
  readonly row: number;
  readonly w: number;
  readonly h: number;
  readonly anchorCol: number;
  readonly anchorRow: number;
  readonly hasValidAnchor: boolean;
  readonly isRectangular: boolean;
  readonly cellCount: number;
}

export interface RebuildGridOptions {
  readonly getItemSize?: (item: PkItem) => GridSize;
  /** Fixed backing array length (e.g. 70 for `InvList` / `SigilList`). Omit for dynamic stash lists. */
  readonly fixedCapacity?: number;
  /** Active count cap (e.g. `hero.numInv` / `hero.numSigils`). */
  readonly activeCount?: number;
}

export interface GridValidationResult {
  readonly valid: boolean;
  readonly numItems: number;
  readonly relocatedIds: number[];
  readonly removedEmptySlots: number;
  readonly droppedItems: PkItem[];
  readonly issues: string[];
}

export interface AddItemResult {
  readonly placed: boolean;
  readonly listIndex: number;
  readonly itemId: number;
  readonly col: number;
  readonly row: number;
  readonly newCount: number;
}

export interface SyncGoldResult {
  readonly actualGold: number;
  readonly requestedGold: number;
  readonly pileCount: number;
  readonly pilesAdded: number;
  readonly pilesRemoved: number;
  readonly truncated: boolean;
}

export interface GridSortKey {
  readonly w: number;
  readonly h: number;
  readonly priority: number;
  readonly name: string;
}

export interface AutoSortGridOptions {
  /** Fixed backing array length (e.g. 70 for `InvList` / `SigilList`). Omit for dynamic stash arrays. */
  readonly fixedCapacity?: number;
  /** Active item count cap (e.g. `hero.numInv` / `hero.numSigils`). */
  readonly activeCount?: number;
}

export interface AutoSortGridResult {
  readonly sorted: boolean;
  readonly numItems: number;
}

/** Signed 32-bit max (`PlayerStruct._pGold` is `int32` at `+0x11B`). */
export const MAX_SAFE_HERO_GOLD = 0x7fffffff;

/**
 * Check whether an item of size `w x h` can be placed with top-left cell `(col, row)`.
 * Pass `ignoreItemId` (1-based) when moving an existing item inside the same grid.
 */
export function canPlaceInGrid(
  grid: readonly number[],
  cols: number,
  rows: number,
  col: number,
  row: number,
  w: number,
  h: number,
  ignoreItemId?: number,
): boolean {
  if (!Number.isInteger(col) || !Number.isInteger(row) || !Number.isInteger(w) || !Number.isInteger(h)) {
    return false;
  }
  if (w < 1 || h < 1 || cols < 1 || rows < 1) {
    return false;
  }
  if (col < 0 || row < 0 || col + w > cols || row + h > rows) {
    return false;
  }
  if (grid.length < cols * rows) {
    return false;
  }

  for (let r = row; r < row + h; r++) {
    const rowOffset = r * cols;
    for (let c = col; c < col + w; c++) {
      const cellVal = grid[rowOffset + c] ?? 0;
      if (cellVal !== 0) {
        if (ignoreItemId === undefined || Math.abs(cellVal) !== ignoreItemId) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Scan row-major (top-to-bottom, left-to-right) for the first free top-left `(col, row)`
 * that fits a `w x h` item. Returns `null` if no free space exists.
 */
export function findFirstFreeSlot(
  grid: readonly number[],
  cols: number,
  rows: number,
  w: number,
  h: number,
  ignoreItemId?: number,
): GridCoord | null {
  if (w < 1 || h < 1 || w > cols || h > rows) {
    return null;
  }
  const maxRow = rows - h;
  const maxCol = cols - w;
  for (let row = 0; row <= maxRow; row++) {
    for (let col = 0; col <= maxCol; col++) {
      if (canPlaceInGrid(grid, cols, rows, col, row, w, h, ignoreItemId)) {
        return { col, row };
      }
    }
  }
  return null;
}

/**
 * Stamp a 1-based `itemId` onto `grid` (`cols x rows`) at top-left `(col, row)` with size `w x h`.
 * Uses exact TH4 bottom-left anchor convention:
 * - `(row + h - 1, col)` gets `+itemId`
 * - all other `w * h - 1` cells get `-itemId`
 * Returns `false` without mutating `grid` if placement is invalid or blocked.
 */
export function placeItemInGrid(
  grid: number[],
  cols: number,
  rows: number,
  itemId: number,
  col: number,
  row: number,
  w: number,
  h: number,
): boolean {
  if (!Number.isInteger(itemId) || itemId < 1) {
    return false;
  }
  if (!canPlaceInGrid(grid, cols, rows, col, row, w, h)) {
    return false;
  }

  const anchorRow = row + h - 1;
  const anchorCol = col;
  for (let r = row; r < row + h; r++) {
    const rowOffset = r * cols;
    for (let c = col; c < col + w; c++) {
      grid[rowOffset + c] = r === anchorRow && c === anchorCol ? itemId : -itemId;
    }
  }
  return true;
}

/**
 * Clear all cells referencing 1-based `itemId` (`+itemId` and `-itemId`) back to `0`.
 * Returns the number of cells cleared.
 */
export function removeItemFromGrid(grid: number[], itemId: number): number {
  if (!Number.isInteger(itemId) || itemId < 1) {
    return 0;
  }
  let cleared = 0;
  for (let i = 0; i < grid.length; i++) {
    if (Math.abs(grid[i] ?? 0) === itemId) {
      grid[i] = 0;
      cleared++;
    }
  }
  return cleared;
}

/** Inspect all cells belonging to 1-based `itemId` in `grid` and return its bounding footprint. */
export function getItemFootprintInGrid(
  grid: readonly number[],
  cols: number,
  rows: number,
  itemId: number,
): ItemFootprint | null {
  if (!Number.isInteger(itemId) || itemId < 1) {
    return null;
  }

  let minCol = cols;
  let maxCol = -1;
  let minRow = rows;
  let maxRow = -1;
  let cellCount = 0;
  let anchorCount = 0;
  let anchorCol = -1;
  let anchorRow = -1;

  const totalCells = Math.min(grid.length, cols * rows);
  for (let idx = 0; idx < totalCells; idx++) {
    const val = grid[idx] ?? 0;
    if (Math.abs(val) !== itemId) {
      continue;
    }
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    if (c < minCol) minCol = c;
    if (c > maxCol) maxCol = c;
    if (r < minRow) minRow = r;
    if (r > maxRow) maxRow = r;
    cellCount++;
    if (val === itemId) {
      anchorCount++;
      anchorCol = c;
      anchorRow = r;
    }
  }

  if (cellCount === 0) {
    return null;
  }

  const w = maxCol - minCol + 1;
  const h = maxRow - minRow + 1;
  const isRectangular = cellCount === w * h;
  const hasValidAnchor = anchorCount === 1 && anchorCol === minCol && anchorRow === maxRow;

  return {
    itemId,
    col: minCol,
    row: minRow,
    w,
    h,
    anchorCol,
    anchorRow,
    hasValidAnchor,
    isRectangular,
    cellCount,
  };
}

/**
 * Remove the item at 0-based `listIndex` from `items` and `grid`, compacting subsequent items
 * and decrementing grid references `> listIndex + 1` (preserving `+`/`-` anchor signs).
 * Returns the new active item count.
 */
export function removeItemFromListAndGrid(
  items: PkItem[],
  grid: number[],
  listIndex: number,
  fixedCapacity?: number,
  currentCount?: number,
): number {
  const activeCount = currentCount ?? (fixedCapacity !== undefined ? countActiveItems(items) : items.length);
  if (listIndex < 0 || listIndex >= activeCount) {
    return activeCount;
  }

  const removedId = listIndex + 1;
  removeItemFromGrid(grid, removedId);

  // Decrement magnitude of every higher 1-based item reference, preserving anchor sign
  for (let i = 0; i < grid.length; i++) {
    const val = grid[i] ?? 0;
    if (val > removedId) {
      grid[i] = val - 1;
    } else if (val < -removedId) {
      grid[i] = val + 1;
    }
  }

  const newCount = activeCount - 1;
  if (fixedCapacity !== undefined) {
    for (let i = listIndex; i < newCount; i++) {
      items[i] = items[i + 1]!;
    }
    items[newCount] = createEmptyPkItem();
    while (items.length < fixedCapacity) {
      items.push(createEmptyPkItem());
    }
  } else {
    items.splice(listIndex, 1);
  }

  return newCount;
}

/**
 * Add an item to `items` and stamp it into `grid` (at `preferredPos` if free, else first free slot).
 */
export function addItemToListAndGrid(
  items: PkItem[],
  grid: number[],
  cols: number,
  rows: number,
  item: PkItem,
  w: number,
  h: number,
  opts: {
    preferredPos?: GridCoord;
    fixedCapacity?: number;
    currentCount?: number;
  } = {},
): AddItemResult {
  const activeCount =
    opts.currentCount ?? (opts.fixedCapacity !== undefined ? countActiveItems(items) : items.length);
  const maxItems = opts.fixedCapacity ?? cols * rows;

  if (activeCount >= maxItems) {
    return { placed: false, listIndex: -1, itemId: 0, col: -1, row: -1, newCount: activeCount };
  }

  let targetSlot: GridCoord | null = null;
  if (
    opts.preferredPos &&
    canPlaceInGrid(grid, cols, rows, opts.preferredPos.col, opts.preferredPos.row, w, h)
  ) {
    targetSlot = opts.preferredPos;
  } else {
    targetSlot = findFirstFreeSlot(grid, cols, rows, w, h);
  }

  if (!targetSlot) {
    return { placed: false, listIndex: -1, itemId: 0, col: -1, row: -1, newCount: activeCount };
  }

  const listIndex = activeCount;
  const itemId = listIndex + 1;
  const stamped = placeItemInGrid(grid, cols, rows, itemId, targetSlot.col, targetSlot.row, w, h);
  if (!stamped) {
    return { placed: false, listIndex: -1, itemId: 0, col: -1, row: -1, newCount: activeCount };
  }

  if (opts.fixedCapacity !== undefined) {
    while (items.length < opts.fixedCapacity) {
      items.push(createEmptyPkItem());
    }
    items[listIndex] = item;
  } else {
    items.push(item);
  }

  return {
    placed: true,
    listIndex,
    itemId,
    col: targetSlot.col,
    row: targetSlot.row,
    newCount: activeCount + 1,
  };
}

function countActiveItems(items: readonly PkItem[]): number {
  let count = 0;
  for (let i = 0; i < items.length; i++) {
    if (!isEmptyPkItem(items[i]!)) {
      count = i + 1;
    }
  }
  return count;
}

/**
 * Validate and rebuild a container's item list & occupancy grid so TH4's post-load validator
 * (`0x01FE26E2`) will NEVER prune any item or leave stale/dangling grid references.
 *
 * Preserves existing valid coordinates verbatim (100% lossless on already-valid grids),
 * repairs broken anchors/continuations, compacts empty holes in `items`, and relocates
 * any unanchored/overlapping items into the first free slot.
 */
export function rebuildGridValidation(
  items: PkItem[],
  grid: number[],
  cols: number,
  rows: number,
  optionsOrSizeFn?: ((item: PkItem) => GridSize) | RebuildGridOptions,
): GridValidationResult {
  const opts: RebuildGridOptions =
    typeof optionsOrSizeFn === 'function'
      ? { getItemSize: optionsOrSizeFn }
      : (optionsOrSizeFn ?? {});

  const issues: string[] = [];
  const totalCells = cols * rows;
  const scanLimit =
    opts.activeCount !== undefined ? Math.min(Math.max(0, opts.activeCount), items.length) : items.length;

  interface Candidate {
    oldId: number;
    item: PkItem;
    w: number;
    h: number;
    preferred: GridCoord | null;
    hadValidFootprint: boolean;
  }

  const candidates: Candidate[] = [];
  let removedEmptySlots = 0;

  for (let i = 0; i < scanLimit; i++) {
    const item = items[i];
    if (!item || isEmptyPkItem(item)) {
      removedEmptySlots++;
      continue;
    }
    const oldId = i + 1;
    const fp = getItemFootprintInGrid(grid, cols, rows, oldId);

    let w = 1;
    let h = 1;
    if (opts.getItemSize) {
      const sz = opts.getItemSize(item);
      w = Math.max(1, Math.trunc(sz.w));
      h = Math.max(1, Math.trunc(sz.h));
    } else if (fp) {
      w = Math.max(1, fp.w);
      h = Math.max(1, fp.h);
    }

    let preferred: GridCoord | null = null;
    if (fp && fp.col >= 0 && fp.row >= 0 && fp.col + w <= cols && fp.row + h <= rows) {
      preferred = { col: fp.col, row: fp.row };
    }

    const hadValidFootprint = Boolean(
      fp && fp.hasValidAnchor && fp.isRectangular && fp.w === w && fp.h === h,
    );
    if (!hadValidFootprint) {
      issues.push(
        fp
          ? `Item #${oldId} (wIndx=${item.wIndx}) had inconsistent grid footprint/anchor; repaired.`
          : `Item #${oldId} (wIndx=${item.wIndx}) was missing from grid; assigned free slot.`,
      );
    }

    candidates.push({ oldId, item, w, h, preferred, hadValidFootprint });
  }

  // Detect any stale grid references pointing outside valid active items
  for (let cell = 0; cell < Math.min(grid.length, totalCells); cell++) {
    const val = grid[cell] ?? 0;
    if (val !== 0) {
      const refId = Math.abs(val);
      if (refId > scanLimit || !items[refId - 1] || isEmptyPkItem(items[refId - 1]!)) {
        issues.push(`Cleared stale grid reference ${val} at cell ${cell}.`);
      }
    }
  }

  // Resize/zero grid
  grid.length = totalCells;
  grid.fill(0);

  // Two-pass placement: preserve existing valid placements first so unanchored items don't steal their spots
  const placementByCandidate = new Array<GridCoord | null>(candidates.length).fill(null);
  const relocatedFlags = new Array<boolean>(candidates.length).fill(false);

  // Pass 1: place items at their preserved coordinates
  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx]!;
    if (c.preferred && canPlaceInGrid(grid, cols, rows, c.preferred.col, c.preferred.row, c.w, c.h)) {
      placeItemInGrid(grid, cols, rows, idx + 1, c.preferred.col, c.preferred.row, c.w, c.h);
      placementByCandidate[idx] = c.preferred;
    }
  }

  // Pass 2: relocate any remaining items to first available slot
  for (let idx = 0; idx < candidates.length; idx++) {
    if (placementByCandidate[idx] !== null) {
      continue;
    }
    const c = candidates[idx]!;
    const free = findFirstFreeSlot(grid, cols, rows, c.w, c.h);
    if (free) {
      placeItemInGrid(grid, cols, rows, idx + 1, free.col, free.row, c.w, c.h);
      placementByCandidate[idx] = free;
      relocatedFlags[idx] = true;
    } else {
      issues.push(
        `No free ${c.w}x${c.h} space for item #${c.oldId} (wIndx=${c.item.wIndx}); omitted from compacted list.`,
      );
    }
  }

  // Final compaction if any candidates could not be placed (ensuring contiguous 1..N IDs)
  const finalItems: PkItem[] = [];
  const finalPlacements: Array<{ col: number; row: number; w: number; h: number }> = [];
  const relocatedIds: number[] = [];
  const droppedItems: PkItem[] = [];

  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx]!;
    const pos = placementByCandidate[idx];
    if (!pos) {
      droppedItems.push(c.item);
      continue;
    }
    finalItems.push(c.item);
    finalPlacements.push({ col: pos.col, row: pos.row, w: c.w, h: c.h });
    if (relocatedFlags[idx]) {
      relocatedIds.push(finalItems.length);
    }
  }

  if (droppedItems.length > 0) {
    // Re-stamp with contiguous 1..finalItems.length IDs
    grid.fill(0);
    for (let i = 0; i < finalItems.length; i++) {
      const p = finalPlacements[i]!;
      placeItemInGrid(grid, cols, rows, i + 1, p.col, p.row, p.w, p.h);
    }
  }

  // Write compacted list back to `items`
  if (opts.fixedCapacity !== undefined) {
    items.length = opts.fixedCapacity;
    for (let i = 0; i < opts.fixedCapacity; i++) {
      items[i] = i < finalItems.length ? finalItems[i]! : createEmptyPkItem();
    }
  } else {
    items.length = finalItems.length;
    for (let i = 0; i < finalItems.length; i++) {
      items[i] = finalItems[i]!;
    }
  }

  return {
    valid: droppedItems.length === 0,
    numItems: finalItems.length,
    relocatedIds,
    removedEmptySlots,
    droppedItems,
    issues,
  };
}

/**
 * Synchronize `hero.gold` and gold pile `PkItem`s in `hero.invList` + `hero.invGrid` (+ `hero.spdList`)
 * so that TH4's `CalculateGold` (`0x01E2CD6C`) and `CheckStatsSanitizer` (`0x01FD7C9C`) preserve the
 * exact edited gold amount on save load!
 *
 * Splits gold into piles of at most `100,000,000` (`MAX_GOLD_STACK_NORMAL`) each (always well under
 * the `200,000,000` sanitizer clamp). Reuses existing gold pile slots first, removes surplus piles,
 * and inserts new 1x1 gold piles into free backpack cells when needed.
 */
export function syncGoldPiles(hero: HeroData, targetGold: number): SyncGoldResult {
  const requestedGold = Math.max(0, Math.floor(Number.isFinite(targetGold) ? targetGold : 0));
  let truncated = requestedGold > MAX_SAFE_HERO_GOLD;
  const clampedTarget = Math.min(requestedGold, MAX_SAFE_HERO_GOLD);

  // Account for any gold piles residing in belt quick-slots (`SpdList[0..7]`)
  let beltGold = 0;
  for (let i = 0; i < hero.spdList.length; i++) {
    const slot = hero.spdList[i];
    if (slot && isGoldPkItem(slot)) {
      const val = Math.max(0, Math.min(slot.ivalue, MAX_GOLD_STACK_NORMAL));
      if (beltGold + val > clampedTarget) {
        const keep = clampedTarget - beltGold;
        if (keep > 0) {
          slot.ivalue = keep;
          beltGold += keep;
        } else {
          hero.spdList[i] = createEmptyPkItem();
        }
      } else {
        slot.ivalue = val;
        beltGold += val;
      }
    }
  }

  const invTarget = Math.max(0, clampedTarget - beltGold);

  // Split inventory target into piles <= 100,000,000 each
  const desiredPiles: number[] = [];
  let rem = invTarget;
  while (rem > 0) {
    const chunk = Math.min(rem, MAX_GOLD_STACK_NORMAL);
    desiredPiles.push(chunk);
    rem -= chunk;
  }

  // Locate existing gold piles within active `invList[0 .. numInv - 1]`
  const existingGoldIndices: number[] = [];
  const activeInv = Math.min(Math.max(0, hero.numInv), GRID_SPECS.inv.maxItems);
  hero.numInv = activeInv;

  for (let i = 0; i < hero.numInv; i++) {
    const item = hero.invList[i];
    if (item && isGoldPkItem(item)) {
      existingGoldIndices.push(i);
    }
  }

  // Ensure invGrid has 70 entries
  while (hero.invGrid.length < GRID_SPECS.inv.cols * GRID_SPECS.inv.rows) {
    hero.invGrid.push(0);
  }

  let pilesAdded = 0;
  let pilesRemoved = 0;

  // 1. Update reusable existing piles in place (ensuring each has a valid grid anchor)
  const reuseCount = Math.min(existingGoldIndices.length, desiredPiles.length);
  for (let k = 0; k < reuseCount; k++) {
    const listIdx = existingGoldIndices[k]!;
    const item = hero.invList[listIdx]!;
    item.ivalue = desiredPiles[k]!;
    const itemId = listIdx + 1;
    const fp = getItemFootprintInGrid(hero.invGrid, GRID_SPECS.inv.cols, GRID_SPECS.inv.rows, itemId);
    if (!fp || !fp.hasValidAnchor) {
      removeItemFromGrid(hero.invGrid, itemId);
      const slot = findFirstFreeSlot(hero.invGrid, GRID_SPECS.inv.cols, GRID_SPECS.inv.rows, 1, 1);
      if (slot) {
        placeItemInGrid(hero.invGrid, GRID_SPECS.inv.cols, GRID_SPECS.inv.rows, itemId, slot.col, slot.row, 1, 1);
      }
    }
  }

  // 2. Remove surplus existing gold piles (iterate from highest index down so lower indices remain stable)
  if (existingGoldIndices.length > desiredPiles.length) {
    for (let k = existingGoldIndices.length - 1; k >= desiredPiles.length; k--) {
      const listIdx = existingGoldIndices[k]!;
      hero.numInv = removeItemFromListAndGrid(
        hero.invList,
        hero.invGrid,
        listIdx,
        GRID_SPECS.inv.maxItems,
        hero.numInv,
      );
      pilesRemoved++;
    }
  }

  // 3. Add any additional needed gold piles into free 1x1 backpack slots
  if (desiredPiles.length > existingGoldIndices.length) {
    for (let k = existingGoldIndices.length; k < desiredPiles.length; k++) {
      const pileItem = createGoldPkItem(desiredPiles[k]!);
      const res = addItemToListAndGrid(
        hero.invList,
        hero.invGrid,
        GRID_SPECS.inv.cols,
        GRID_SPECS.inv.rows,
        pileItem,
        1,
        1,
        { fixedCapacity: GRID_SPECS.inv.maxItems, currentCount: hero.numInv },
      );
      if (res.placed) {
        hero.numInv = res.newCount;
        pilesAdded++;
      } else {
        truncated = true;
        break;
      }
    }
  }

  // 4. Recalculate exact total gold matching `CalculateGold` (`0x01E2CD6C`)
  let actualGold = 0;
  let pileCount = 0;
  for (let i = 0; i < hero.spdList.length; i++) {
    const slot = hero.spdList[i];
    if (slot && isGoldPkItem(slot)) {
      actualGold += Math.max(0, slot.ivalue);
      pileCount++;
    }
  }
  for (let i = 0; i < hero.numInv; i++) {
    const slot = hero.invList[i];
    if (slot && isGoldPkItem(slot)) {
      actualGold += Math.max(0, slot.ivalue);
      pileCount++;
    }
  }

  hero.gold = Math.min(actualGold, MAX_SAFE_HERO_GOLD);

  return {
    actualGold: hero.gold,
    requestedGold,
    pileCount,
    pilesAdded,
    pilesRemoved,
    truncated,
  };
}

/**
 * Deterministically auto-sort and tightly repack all active items in a 2D TH4 grid container.
 *
 * Sort order (largest items first for minimal fragmentation):
 * `h` desc → `w * h` desc → `w` desc → `priority` asc → `name.localeCompare` asc.
 *
 * **Atomic**: builds the repacked layout in a temporary grid first; if ANY item cannot fit,
 * returns `{ sorted: false, numItems }` WITHOUT mutating `items` or `grid`.
 */
export function autoSortGrid(
  items: PkItem[],
  grid: number[],
  cols: number,
  rows: number,
  getSortKey: (item: PkItem) => GridSortKey,
  opts?: AutoSortGridOptions,
): AutoSortGridResult {
  const scanLimit =
    opts?.activeCount !== undefined
      ? Math.min(Math.max(0, opts.activeCount), items.length)
      : items.length;

  interface SortableEntry {
    readonly item: PkItem;
    readonly w: number;
    readonly h: number;
    readonly priority: number;
    readonly name: string;
    readonly origIndex: number;
  }

  const entries: SortableEntry[] = [];
  for (let i = 0; i < scanLimit; i++) {
    const item = items[i];
    if (!item || isEmptyPkItem(item)) {
      continue;
    }
    const key = getSortKey(item);
    entries.push({
      item,
      w: Math.max(1, Math.trunc(key.w)),
      h: Math.max(1, Math.trunc(key.h)),
      priority: key.priority,
      name: key.name,
      origIndex: i,
    });
  }

  entries.sort((a, b) => {
    if (b.h !== a.h) return b.h - a.h;
    const areaDiff = b.w * b.h - a.w * a.h;
    if (areaDiff !== 0) return areaDiff;
    if (b.w !== a.w) return b.w - a.w;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const nameDiff = a.name.localeCompare(b.name);
    if (nameDiff !== 0) return nameDiff;
    return a.origIndex - b.origIndex;
  });

  const totalCells = cols * rows;
  const tempGrid = new Array<number>(totalCells).fill(0);

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const slot = findFirstFreeSlot(tempGrid, cols, rows, entry.w, entry.h);
    if (!slot) {
      // Atomic rollback: leave original `items` and `grid` untouched
      return { sorted: false, numItems: entries.length };
    }
    placeItemInGrid(tempGrid, cols, rows, i + 1, slot.col, slot.row, entry.w, entry.h);
  }

  // Commit sorted grid and compacted items
  grid.length = totalCells;
  for (let i = 0; i < totalCells; i++) {
    grid[i] = tempGrid[i]!;
  }

  if (opts?.fixedCapacity !== undefined) {
    items.length = opts.fixedCapacity;
    for (let i = 0; i < opts.fixedCapacity; i++) {
      items[i] = i < entries.length ? entries[i]!.item : createEmptyPkItem();
    }
  } else {
    items.length = entries.length;
    for (let i = 0; i < entries.length; i++) {
      items[i] = entries[i]!.item;
    }
  }

  return { sorted: true, numItems: entries.length };
}
