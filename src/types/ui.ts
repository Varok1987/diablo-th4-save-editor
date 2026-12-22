/**
 * Shared UI state & presentation contract for the Diablo: The Hell 4 Save Editor.
 * Imported across the save engine facade and all React UI panels.
 */

import type { GemEntry, SetBonusTier } from './catalog';
import type { ItemRarity } from './index';

export type EditorTabId = 'character' | 'builds' | 'inventory' | 'stash' | 'forge';

export type ContainerKind =
  | 'invBody'
  | 'invList'
  | 'spdList'
  | 'sigilList'
  | 'personalStash'
  | 'sharedStash'
  | 'weaponSwap';

export type SpawnTargetContainer =
  | 'invList'
  | 'sigilList'
  | 'personalStash'
  | 'sharedStash'
  | 'spdList';

export interface SelectedItemRef {
  readonly container: ContainerKind;
  /**
   * 0-based slot or item-list index:
   * - `invBody`: 0..16
   * - `invList`: 0..hero.numInv-1
   * - `spdList`: 0..7
   * - `sigilList`: 0..hero.numSigils-1
   * - `personalStash`: 0..personalStash.items.length-1
   * - `sharedStash`: 0..sharedStash.pages[stashPage].items.length-1
   * - `weaponSwap`: 0..3
   */
  readonly index: number;
  /** 0-based shared stash page (`0..99`); only used when `container === 'sharedStash'` */
  readonly stashPage?: number;
}

export interface ItemDisplayInfo {
  readonly isEmpty: boolean;
  readonly isGold: boolean;
  readonly isGem: boolean;
  readonly isSigil: boolean;
  readonly isUnique: boolean;
  readonly isSet: boolean;
  readonly isCrafted: boolean;
  readonly identified: boolean;
  readonly rarity: ItemRarity;
  readonly name: string;
  readonly baseName: string;
  readonly subtitle: string;
  readonly setId?: number;
  readonly setName?: string;
  readonly setTotalPieces?: number;
  readonly w: number;
  readonly h: number;
  readonly ilvl: number;
  readonly durabilityText?: string;
  readonly damageText?: string;
  readonly armorText?: string;
  readonly reqText?: string;
  readonly gemBonusWeapon?: string;
  readonly gemBonusArmor?: string;
  readonly totalSockets: number;
  readonly filledSockets: number;
  readonly socketedGems: ReadonlyArray<GemEntry | null>;
  readonly categoryLabel: string;
  readonly shortCode: string;
  /** Decoded human-readable TH4 unique affix lines (empty for non-uniques or unpopulated catalog) */
  readonly affixLines: readonly string[];
  /** Set piece-count bonus tiers when item belongs to a Set */
  readonly setBonuses?: readonly SetBonusTier[];
}

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastNotice {
  readonly id: number;
  readonly tone: 'success' | 'warning' | 'error' | 'info';
  readonly message: string;
  readonly action?: ToastAction;
}
