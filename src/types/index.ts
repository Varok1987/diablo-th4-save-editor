/**
 * Shared UI & design-system types for the Diablo: The Hell 4 Save Editor.
 *
 * NOTE: TH4 binary save-file structs and offsets will be added in Phase 2B
 * once reverse-engineering specifications are delivered.
 */

export type ItemRarity =
  | 'normal'
  | 'magic'
  | 'rare'
  | 'unique'
  | 'set'
  | 'gem'
  | 'sigil';

export interface RarityStyleMeta {
  readonly id: ItemRarity;
  readonly label: string;
  readonly hex: string;
  readonly textClass: string;
  readonly borderClass: string;
  readonly bgClass: string;
}

export const ITEM_RARITY_META: Record<ItemRarity, RarityStyleMeta> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    hex: '#e2e8f0',
    textClass: 'text-rarity-normal',
    borderClass: 'border-rarity-normal/40',
    bgClass: 'bg-rarity-normal/10',
  },
  magic: {
    id: 'magic',
    label: 'Magic',
    hex: '#5c8cff',
    textClass: 'text-rarity-magic',
    borderClass: 'border-rarity-magic/45',
    bgClass: 'bg-rarity-magic/10',
  },
  rare: {
    id: 'rare',
    label: 'Rare',
    hex: '#f5d04c',
    textClass: 'text-rarity-rare',
    borderClass: 'border-rarity-rare/45',
    bgClass: 'bg-rarity-rare/10',
  },
  unique: {
    id: 'unique',
    label: 'Unique',
    hex: '#c9a24b',
    textClass: 'text-rarity-unique',
    borderClass: 'border-rarity-unique/50',
    bgClass: 'bg-rarity-unique/12',
  },
  set: {
    id: 'set',
    label: 'Set',
    hex: '#36d369',
    textClass: 'text-rarity-set',
    borderClass: 'border-rarity-set/45',
    bgClass: 'bg-rarity-set/10',
  },
  gem: {
    id: 'gem',
    label: 'Gem',
    hex: '#e066ff',
    textClass: 'text-rarity-gem',
    borderClass: 'border-rarity-gem/45',
    bgClass: 'bg-rarity-gem/10',
  },
  sigil: {
    id: 'sigil',
    label: 'Sigil',
    hex: '#ff7b47',
    textClass: 'text-rarity-sigil',
    borderClass: 'border-rarity-sigil/45',
    bgClass: 'bg-rarity-sigil/10',
  },
};

export const ITEM_RARITY_LIST: readonly RarityStyleMeta[] = [
  ITEM_RARITY_META.normal,
  ITEM_RARITY_META.magic,
  ITEM_RARITY_META.rare,
  ITEM_RARITY_META.unique,
  ITEM_RARITY_META.set,
  ITEM_RARITY_META.gem,
  ITEM_RARITY_META.sigil,
];

export type * from './catalog';
export type * from './save';
export type * from './ui';
