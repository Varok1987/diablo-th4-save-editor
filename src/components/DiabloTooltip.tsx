import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ItemSprite, PkItemSprite, SpellSprite, useSpriteContext } from '@/components/ItemSprite';
import { getGemBonusText } from '@/engine/catalog';
import { describeItem } from '@/engine/itemDisplay';
import { CREATE_INFO_FLAGS, MAX_GOLD_STACK_SANITIZER } from '@/engine/pkitem';
import { getGemSpriteCurs, getItemSpriteCurs, resolveSprite } from '@/engine/sprites';
import { ITEM_RARITY_META, type GameCatalogs, type PkItem } from '@/types';

export interface DiabloTooltipProps {
  item: PkItem;
  catalogs: GameCatalogs | null;
  equippedSetCounts?: ReadonlyMap<number, number>;
  className?: string;
}

/**
 * Format large gold pile amounts compactly for 1×1 inventory/stash tiles
 * (e.g. `100,000,000` -> `100M`, `1,500,000` -> `1.5M`, `50,000` -> `50K`).
 */
export function formatCompactGold(amount: number): string {
  const safe = Math.max(0, Math.trunc(amount));
  if (safe >= 1_000_000_000) {
    return `${Number((safe / 1_000_000_000).toFixed(1))}B`;
  }
  if (safe >= 1_000_000) {
    return `${Number((safe / 1_000_000).toFixed(1))}M`;
  }
  if (safe >= 1_000) {
    return `${Number((safe / 1_000).toFixed(1))}K`;
  }
  return String(safe);
}

export interface SocketPipsProps {
  item: PkItem;
  totalSockets: number;
  compact?: boolean;
  className?: string;
}

/**
 * Compact visual row of up to 6 socket pips distinguishing filled gems from empty sockets.
 */
export function SocketPips({
  item,
  totalSockets,
  compact = false,
  className = '',
}: SocketPipsProps) {
  const count = Math.max(0, Math.min(6, totalSockets));
  if (count === 0) return null;

  const sizeClass = compact ? 'h-1.5 w-1.5' : 'h-2 w-2';
  const gapClass = compact ? 'gap-0.5' : 'gap-1';

  return (
    <span
      className={`inline-flex items-center justify-center ${gapClass} ${className}`.trim()}
      aria-label={`${count} sockets`}
    >
      {Array.from({ length: count }, (_, idx) => {
        const filled = (item.iSockets[idx] ?? 0) !== 0;
        return (
          <span
            key={idx}
            className={`${sizeClass} rounded-full border ${
              filled
                ? 'border-rarity-gem bg-rarity-gem shadow-[0_0_5px_rgba(224,102,255,0.85)]'
                : 'border-ash/55 bg-obsidian/90'
            }`}
          />
        );
      })}
    </span>
  );
}

/**
 * Authentic Diablo-style dark-stone & hammered-gold item hover tooltip panel.
 */
export function DiabloTooltip({
  item,
  catalogs,
  equippedSetCounts,
  className = '',
}: DiabloTooltipProps) {
  const { manifest, baseUrl } = useSpriteContext();
  const info = describeItem(item, catalogs);

  if (info.isEmpty) {
    return (
      <div className={`diablo-tooltip w-56 rounded px-3.5 py-2.5 ${className}`.trim()}>
        <div className="diablo-tooltip-title text-xs text-ash">Empty Slot</div>
        <div className="mt-0.5 text-[11px] text-rune">Click to inspect or equip</div>
      </div>
    );
  }

  const rarityMeta = ITEM_RARITY_META[info.rarity];
  const baseItem = catalogs?.itemById.get(item.wIndx) ?? null;
  const itemSpellId = baseItem?.iSpell && baseItem.iSpell > 0 ? baseItem.iSpell : 0;
  const spellEntry =
    itemSpellId > 0
      ? (catalogs?.classData.spells?.find((s) => s.id === itemSpellId) ?? null)
      : null;
  const hasSprite = resolveSprite(manifest, getItemSpriteCurs(item, catalogs), baseUrl) !== null;

  const isUnidentified = !info.identified && !info.isGold && !info.isGem;
  const isEnhanced =
    (item.iCreateInfo & CREATE_INFO_FLAGS.ENHANCED) !== 0 ||
    item.bEnchantType > 0 ||
    item.bEnchantLevel > 0;
  const activeCraftAffixes = info.isCrafted
    ? item.iCraftAffixes.filter((affixId) => affixId >= 0)
    : [];

  const titleColor = info.isGold ? '#f5d04c' : rarityMeta.hex;
  const isBroken = item.iMaxDur > 0 && item.iDurability === 0;
  const isLowDurability = !isBroken && item.iMaxDur > 0 && item.iDurability * 4 < item.iMaxDur;

  const showBaseLine =
    !info.isGold &&
    !info.isGem &&
    info.baseName.length > 0 &&
    info.baseName !== info.name;

  const showSubtitle =
    info.subtitle.length > 0 &&
    !(info.isSet && info.setName && info.subtitle === `Set · ${info.setName}`);

  const hasCoreStats =
    info.isGold ||
    Boolean(info.damageText) ||
    Boolean(info.armorText) ||
    Boolean(info.durabilityText) ||
    item.iMaxCharges > 0 ||
    itemSpellId > 0 ||
    Boolean(info.reqText) ||
    activeCraftAffixes.length > 0;

  return (
    <div
      className={`diablo-tooltip w-72 max-w-[min(20rem,calc(100vw-24px))] rounded px-4 py-3 ${className}`.trim()}
      style={{
        borderColor: `${titleColor}88`,
      }}
    >
      {/* Top Rarity Accent Bar */}
      <div
        className="mx-auto mb-2 h-0.5 w-20 rounded-full opacity-80"
        style={{
          background: `linear-gradient(90deg, transparent, ${titleColor}, transparent)`,
        }}
        aria-hidden="true"
      />

      {/* Centered Dark-Stone Item Sprite Preview */}
      {hasSprite && (
        <div
          className="stone-inset mx-auto mb-2.5 flex items-center justify-center rounded px-2 py-1.5"
          style={{
            width: info.w >= 2 ? '4.5rem' : '3.5rem',
            height: info.h >= 3 ? '5rem' : '3.5rem',
            borderColor: `${titleColor}55`,
            background: `radial-gradient(circle at 50% 45%, ${titleColor}1a 0%, rgba(9, 8, 11, 0.96) 76%)`,
          }}
        >
          <PkItemSprite
            item={item}
            catalogs={catalogs}
            alt={info.name}
            crispShadow
            className="h-full max-h-20 w-full"
          />
        </div>
      )}

      {/* Item Title */}
      <div
        className={`diablo-tooltip-title text-sm leading-snug ${info.isGold ? 'text-rarity-rare' : rarityMeta.textClass}`}
        style={{ color: titleColor }}
      >
        {info.name}
      </div>

      {/* Set Name */}
      {info.isSet && info.setName && (
        <div className="mt-0.5 font-display text-xs font-semibold tracking-wide text-rarity-set">
          {info.setName}
        </div>
      )}

      {/* Base Item Type (for Unique/Set items) */}
      {showBaseLine && (
        <div className="mt-0.5 text-xs font-medium text-parchment/85">{info.baseName}</div>
      )}

      {/* Subtitle */}
      {showSubtitle && <div className="mt-0.5 text-[11px] text-ash">{info.subtitle}</div>}

      {/* Category, Grid Footprint & Item Level */}
      <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 font-mono text-[10px] tracking-wide text-ash/90">
        <span>
          {info.categoryLabel} · {info.w}×{info.h}
        </span>
        {!info.isGold && (
          <>
            <span className="text-rune">•</span>
            <span>ilvl {info.ilvl}</span>
          </>
        )}
        {!info.isGold && item.iMF > 0 && (
          <>
            <span className="text-rune">•</span>
            <span className="text-gold-bright">MF {item.iMF}</span>
          </>
        )}
      </div>

      {/* Status / Enhancement / Craft / Unidentified Tags */}
      {(isUnidentified || isEnhanced || info.isCrafted) && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          {isUnidentified && (
            <span className="rounded border border-crimson-bright/65 bg-crimson/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-crimson-bright uppercase">
              Unidentified
            </span>
          )}
          {isEnhanced && (
            <span className="rounded border border-gold/60 bg-gold/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-gold-bright uppercase">
              Enchant
              {item.bEnchantLevel > 0 ? ` +${item.bEnchantLevel}` : ''}
              {item.bEnchantType > 0 ? ` (T${item.bEnchantType})` : ''}
            </span>
          )}
          {info.isCrafted && (
            <span className="rounded border border-rarity-sigil/60 bg-rarity-sigil/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-rarity-sigil uppercase">
              Crafted{item.bCraftTier > 0 ? ` T${item.bCraftTier}` : ''}
            </span>
          )}
        </div>
      )}

      {/* Combat / Durability / Gold / Requirements */}
      {hasCoreStats && (
        <>
          <hr className="gold-divider my-2" />
          <div className="space-y-0.5">
            {info.isGold && (
              <>
                <div className="diablo-tooltip-stat font-semibold text-rarity-rare">
                  Gold Pile: {item.ivalue.toLocaleString('en-US')}
                </div>
                {item.ivalue > MAX_GOLD_STACK_SANITIZER && (
                  <div className="diablo-tooltip-stat text-xs text-crimson-bright">
                    Exceeds 200M sanitizer stack cap
                  </div>
                )}
              </>
            )}

            {info.damageText && (
              <div className="diablo-tooltip-stat text-parchment">
                <span className="text-ash">Damage:</span>{' '}
                <span className="font-semibold text-parchment">{info.damageText}</span>
              </div>
            )}

            {info.armorText && (
              <div className="diablo-tooltip-stat text-parchment">
                <span className="text-ash">Armor:</span>{' '}
                <span className="font-semibold text-parchment">{info.armorText}</span>
              </div>
            )}

            {info.durabilityText && (
              <div
                className={`diablo-tooltip-stat ${
                  isBroken
                    ? 'font-semibold text-crimson-bright'
                    : isLowDurability
                      ? 'text-gold-bright'
                      : 'text-parchment'
                }`}
              >
                <span className="text-ash">Durability:</span> {info.durabilityText}
                {isBroken ? ' (Broken)' : ''}
              </div>
            )}

            {item.iMaxCharges > 0 ? (
              <div className="diablo-tooltip-stat flex items-center justify-center gap-1.5 text-rarity-magic">
                {itemSpellId > 0 && (
                  <SpellSprite
                    spellId={itemSpellId}
                    catalogs={catalogs}
                    variant="orange"
                    alt={spellEntry?.name ?? `Spell #${itemSpellId}`}
                    className="h-5 w-5 shrink-0 rounded-[2px] border border-gold-dim/55"
                  />
                )}
                <span>
                  {spellEntry ? `${spellEntry.name} · ` : ''}
                  Charges: {item.iCharges} / {item.iMaxCharges}
                </span>
              </div>
            ) : itemSpellId > 0 ? (
              <div className="diablo-tooltip-stat flex items-center justify-center gap-1.5 text-rarity-magic">
                <SpellSprite
                  spellId={itemSpellId}
                  catalogs={catalogs}
                  variant="blue"
                  alt={spellEntry?.name ?? `Spell #${itemSpellId}`}
                  className="h-5 w-5 shrink-0 rounded-[2px] border border-mana-bright/50"
                />
                <span>
                  <span className="text-ash">Spell:</span>{' '}
                  <span className="font-semibold text-parchment">
                    {spellEntry?.name ?? `Spell #${itemSpellId}`}
                  </span>
                </span>
              </div>
            ) : null}

            {info.reqText && (
              <div className="diablo-tooltip-stat text-ash">Required: {info.reqText}</div>
            )}

            {activeCraftAffixes.length > 0 && (
              <div className="diablo-tooltip-stat font-mono text-[11px] text-rarity-sigil">
                Craft Affixes: {activeCraftAffixes.map((id) => `#${id}`).join(', ')}
              </div>
            )}
          </div>
        </>
      )}

      {/* Unique / Set Affix Lines */}
      {info.affixLines.length > 0 && (
        <>
          <hr className="gold-divider my-2" />
          <div className="space-y-0.5">
            {info.affixLines.map((line, idx) => (
              <div
                key={idx}
                className="diablo-tooltip-stat text-xs leading-snug text-[#78a6ff]"
              >
                {line}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Standalone Gem Bonuses */}
      {info.isGem && (info.gemBonusWeapon || info.gemBonusArmor) && (
        <>
          <hr className="gold-divider my-2" />
          <div className="space-y-1 text-left">
            <div className="text-center font-mono text-[10px] tracking-widest text-rarity-gem uppercase">
              Socket Bonuses
            </div>
            {info.gemBonusWeapon && (
              <div className="diablo-tooltip-stat rounded bg-obsidian/50 px-2 py-1 text-rarity-magic">
                <span className="font-mono text-[10px] text-ash uppercase">Weapon: </span>
                {info.gemBonusWeapon}
              </div>
            )}
            {info.gemBonusArmor && (
              <div className="diablo-tooltip-stat rounded bg-obsidian/50 px-2 py-1 text-rarity-magic">
                <span className="font-mono text-[10px] text-ash uppercase">Armor: </span>
                {info.gemBonusArmor}
              </div>
            )}
          </div>
        </>
      )}

      {/* Socketed Gems & Active Bonus Lines */}
      {info.totalSockets > 0 && (
        <>
          <hr className="gold-divider my-2" />
          <div className="space-y-1.5">
            <div className="flex items-center justify-center gap-2 font-mono text-[10px] tracking-wider text-ash uppercase">
              <span>
                Socketed ({info.filledSockets}/{info.totalSockets})
              </span>
              <SocketPips item={item} totalSockets={info.totalSockets} />
            </div>

            <div className="space-y-1">
              {Array.from({ length: info.totalSockets }, (_, idx) => {
                const sockId = item.iSockets[idx] ?? 0;
                if (sockId === 0) {
                  return (
                    <div
                      key={idx}
                      className="rounded border border-gold-dim/15 bg-obsidian/45 px-2 py-0.5 text-[11px] text-rune italic"
                    >
                      Empty Socket
                    </div>
                  );
                }

                const gem = info.socketedGems[idx] ?? null;
                if (!gem) {
                  return (
                    <div
                      key={idx}
                      className="rounded border border-rarity-gem/25 bg-rarity-gem/5 px-2 py-0.5 text-[11px] text-rarity-gem"
                    >
                      Gem #{sockId} (0x{sockId.toString(16).toUpperCase()})
                    </div>
                  );
                }

                const bonusLine = getGemBonusText(gem, baseItem);
                const gemCurs = getGemSpriteCurs(gem, catalogs);
                return (
                  <div
                    key={idx}
                    className="flex items-center gap-2 rounded border border-rarity-gem/25 bg-obsidian/65 px-2 py-1 text-left"
                  >
                    {resolveSprite(manifest, gemCurs, baseUrl) && (
                      <ItemSprite
                        curs={gemCurs}
                        alt={gem.name}
                        crispShadow
                        className="h-[18px] w-[18px] shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-semibold text-rarity-gem">
                        {gem.name}
                      </div>
                      <div className="diablo-tooltip-stat text-[11px] text-rarity-magic">
                        {bonusLine}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Set Piece-Count Bonuses */}
      {info.setBonuses && info.setBonuses.length > 0 && (() => {
        const equippedPieces =
          info.setId !== undefined && equippedSetCounts
            ? (equippedSetCounts.get(info.setId) ?? 0)
            : null;
        return (
          <>
            <hr className="gold-divider my-2" />
            <div className="space-y-1.5 text-left">
              <div className="flex items-center justify-center gap-1.5 font-display text-[10px] font-semibold tracking-widest text-rarity-set uppercase">
                <span>Set Bonuses</span>
                {equippedPieces !== null && (
                  <span className="rounded border border-rarity-set/45 bg-rarity-set/12 px-1.5 py-0.25 font-mono text-[9px] text-rarity-set">
                    {equippedPieces}
                    {info.setTotalPieces ? `/${info.setTotalPieces}` : ''} equipped
                  </span>
                )}
              </div>
              {info.setBonuses.map((tier) => {
                const tierActive = equippedPieces === null || equippedPieces >= tier.pieces;
                return (
                  <div
                    key={tier.pieces}
                    className={`rounded border px-2 py-1 ${
                      tierActive
                        ? 'border-rarity-set/35 bg-rarity-set/8'
                        : 'border-gold-dim/18 bg-obsidian/45 opacity-60'
                    }`}
                  >
                    <div
                      className={`font-mono text-[10px] font-semibold ${
                        tierActive ? 'text-rarity-set' : 'text-ash'
                      }`}
                    >
                      ({tier.pieces}) Set{equippedPieces !== null && tierActive ? ' ✓' : ''}:
                    </div>
                    <div className="mt-0.5 space-y-0.5">
                      {tier.lines.map((line, lineIdx) => (
                        <div
                          key={lineIdx}
                          className={`diablo-tooltip-stat text-[11px] leading-snug ${
                            tierActive ? 'text-rarity-set/95' : 'text-ash/80'
                          }`}
                        >
                          {line}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        );
      })()}

      {/* Compact Save Metadata Footer */}
      <div className="mt-2.5 flex items-center justify-center gap-2 border-t border-gold-dim/20 pt-1.5 font-mono text-[10px] text-rune">
        <span>ID #{item.wIndx}</span>
        {(info.isUnique || info.isSet) && item.iUniqueId >= 0 && (
          <>
            <span>·</span>
            <span>Unique #{item.iUniqueId}</span>
          </>
        )}
        {!info.isGold && item.ivalue > 0 && (
          <>
            <span>·</span>
            <span>{item.ivalue.toLocaleString('en-US')}g</span>
          </>
        )}
      </div>
    </div>
  );
}

export interface FloatingItemTooltipProps {
  item: PkItem | null;
  catalogs: GameCatalogs | null;
  anchorRect: DOMRect | null;
  equippedSetCounts?: ReadonlyMap<number, number>;
}

/**
 * Viewport-safe portal wrapper for `DiabloTooltip` so hover tooltips never clip
 * behind overflow containers or outside screen edges.
 */
export function FloatingItemTooltip({
  item,
  catalogs,
  anchorRect,
  equippedSetCounts,
}: FloatingItemTooltipProps) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: -9999,
    top: -9999,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!item || !anchorRect) {
      setCoords((prev) => (prev.ready ? { left: -9999, top: -9999, ready: false } : prev));
      return;
    }

    const el = tipRef.current;
    if (!el) return;

    const margin = 12;
    const gap = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tipRect = el.getBoundingClientRect();
    const tipW = tipRect.width || 288;
    const tipH = tipRect.height || 180;

    const anchorCenterX = anchorRect.left + anchorRect.width / 2;
    const rightCandidate = anchorRect.right + gap;
    const leftCandidate = anchorRect.left - tipW - gap;

    // Prefer flipping left when in the right half of the viewport or when a right-placed
    // tooltip would overlap the right-hand ItemInspector (~420px from the container right edge).
    const inspectorClearRight =
      vw >= 1280 ? Math.min(vw - 420, (vw + 1280) / 2 - 420) : vw - margin;
    const preferLeft =
      anchorCenterX >= vw / 2 || rightCandidate + tipW > inspectorClearRight;

    let left: number;
    let top = anchorRect.top;

    if (preferLeft && leftCandidate >= margin) {
      left = leftCandidate;
    } else if (!preferLeft && rightCandidate + tipW <= vw - margin) {
      left = rightCandidate;
    } else if (leftCandidate >= margin) {
      left = leftCandidate;
    } else if (rightCandidate + tipW <= vw - margin) {
      left = rightCandidate;
    } else {
      // Neither side fits cleanly; center horizontally and place above or below
      left = Math.max(
        margin,
        Math.min(anchorCenterX - tipW / 2, vw - tipW - margin),
      );
      const aboveTop = anchorRect.top - tipH - gap;
      const belowTop = anchorRect.bottom + gap;
      top = aboveTop >= margin ? aboveTop : belowTop;
    }

    // Clamp cleanly inside viewport bounds
    left = Math.max(margin, Math.min(left, Math.max(margin, vw - tipW - margin)));
    top = Math.max(margin, Math.min(top, Math.max(margin, vh - tipH - margin)));

    setCoords({ left, top, ready: true });
  }, [item, anchorRect, catalogs]);

  if (!item || !anchorRect || typeof document === 'undefined') {
    return null;
  }

  const style: CSSProperties = {
    position: 'fixed',
    left: `${coords.left}px`,
    top: `${coords.top}px`,
    zIndex: 70,
    pointerEvents: 'none',
    opacity: coords.ready ? 1 : 0,
    maxHeight: 'calc(100vh - 24px)',
    overflowY: 'auto',
  };

  return createPortal(
    <div ref={tipRef} style={style} role="tooltip">
      <DiabloTooltip item={item} catalogs={catalogs} equippedSetCounts={equippedSetCounts} />
    </div>,
    document.body,
  );
}
