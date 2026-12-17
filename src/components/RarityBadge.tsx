import { ITEM_RARITY_META, type ItemRarity } from '@/types';

export interface RarityBadgeProps {
  rarity: ItemRarity;
  label?: string;
  className?: string;
}

export function RarityBadge({ rarity, label, className = '' }: RarityBadgeProps) {
  const meta = ITEM_RARITY_META[rarity];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${meta.textClass} ${meta.borderClass} ${meta.bgClass} ${className}`.trim()}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: meta.hex }}
        aria-hidden="true"
      />
      {label ?? meta.label}
    </span>
  );
}
