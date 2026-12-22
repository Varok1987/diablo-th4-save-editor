import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CornerDownLeft,
  PackageSearch,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { SocketPips } from '@/components/DiabloTooltip';
import { PkItemSprite } from '@/components/ItemSprite';
import { RarityBadge } from '@/components/RarityBadge';
import {
  searchItemsInSave,
  type SaveSearchFilter,
  type SaveSearchResult,
} from '@/engine/savefile';
import { ITEM_RARITY_META, type GameCatalogs, type LoadedSave } from '@/types';

export interface GlobalSearchModalProps {
  open: boolean;
  save: LoadedSave;
  catalogs: GameCatalogs | null;
  onClose: () => void;
  onSelectResult: (result: SaveSearchResult) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ readonly id: SaveSearchFilter; readonly label: string }> = [
  { id: 'all', label: 'All Vaults' },
  { id: 'equipped', label: 'Equipped' },
  { id: 'bags', label: 'Bags & Belt' },
  { id: 'personalStash', label: 'Personal Stash' },
  { id: 'sharedStash', label: 'Shared Stash' },
  { id: 'uniquesAndSets', label: 'Uniques & Sets' },
  { id: 'socketed', label: 'Socketed' },
  { id: 'unidentified', label: 'Unidentified' },
];

export function GlobalSearchModal({
  open,
  save,
  catalogs,
  onClose,
  onSelectResult,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SaveSearchFilter>('all');
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const results = useMemo(() => {
    if (!open) return [];
    return searchItemsInSave(save, catalogs, query, filter, 150);
  }, [open, save, catalogs, query, filter]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, filter]);

  // Keep highlighted row scrolled into view during keyboard navigation
  useEffect(() => {
    if (!open) return;
    const container = listRef.current;
    if (!container) return;
    const row = container.querySelector<HTMLElement>(`[data-search-idx="${activeIndex}"]`);
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          results.length > 0 ? (prev - 1 + results.length) % results.length : 0,
        );
        return;
      }
      if (e.key === 'Enter' && results.length > 0) {
        const chosen = results[activeIndex] ?? results[0];
        if (chosen) {
          e.preventDefault();
          onSelectResult(chosen);
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, results, activeIndex, onClose, onSelectResult]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[8vh] pb-6 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Global Vault & Inventory Search"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="animate-modal-in stone-panel flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-md">
        {/* Search Input Header */}
        <div className="flex items-center gap-3 border-b border-gold-dim/40 bg-stone-elevated/75 px-4 py-3">
          <Search className="h-4.5 w-4.5 shrink-0 text-gold" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search items, sets, gems, affixes, or #ID across all bags & 100 stash pages..."
            aria-label="Search save items"
            className="w-full bg-transparent text-sm text-parchment placeholder:text-rune focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="cursor-pointer rounded p-1 text-rune transition-colors hover:bg-stone-hover hover:text-parchment"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="kbd-pill cursor-pointer hover:border-gold hover:text-gold-bright"
          >
            ESC
          </button>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-gold-dim/25 bg-stone-recessed/75 px-4 py-2">
          {FILTER_OPTIONS.map((opt) => {
            const selected = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide transition-colors ${
                  selected
                    ? 'border-gold bg-gold/18 text-gold-bright'
                    : 'border-gold-dim/30 bg-stone-elevated/45 text-ash hover:border-gold-dim hover:text-parchment'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          <span className="ml-auto font-mono text-[10px] text-rune">
            {results.length === 150 ? '150+ matches' : `${results.length} match${results.length === 1 ? '' : 'es'}`}
          </span>
        </div>

        {/* Results List */}
        <div ref={listRef} className="min-h-[160px] flex-1 overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <PackageSearch className="mb-2.5 h-8 w-8 text-gold-dim/65" aria-hidden="true" />
              <p className="font-display text-sm font-semibold tracking-wider text-parchment">
                No Matching Items Found
              </p>
              <p className="mt-1 max-w-sm text-xs text-ash">
                Try a different item name, set name, gem name (e.g. &quot;Ruby&quot;, &quot;Avalanche&quot;), or switch vault filters above.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1" role="listbox" aria-label="Matching items">
              {results.map((res, idx) => {
                const isActive = idx === activeIndex;
                const rarityMeta = ITEM_RARITY_META[res.info.rarity];
                const accentHex = res.info.isGold ? '#f5d04c' : rarityMeta.hex;
                const isUnidentified =
                  !res.info.identified && !res.info.isGold && !res.info.isGem;

                return (
                  <button
                    key={`${res.ref.container}:${res.ref.stashPage ?? ''}:${res.ref.index}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-search-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onSelectResult(res);
                      onClose();
                    }}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded border px-3 py-2 text-left transition-colors ${
                      isActive
                        ? 'border-gold/75 bg-stone-elevated/95 shadow-[inset_0_0_0_1px_rgba(224,189,111,0.22)]'
                        : 'border-transparent bg-transparent hover:border-gold-dim/35 hover:bg-stone-elevated/55'
                    }`}
                  >
                    {/* Crisp Mini Sprite Frame */}
                    <div
                      className="stone-inset flex h-10 w-10 shrink-0 items-center justify-center rounded border p-1"
                      style={{
                        borderColor: `${accentHex}55`,
                        background: `radial-gradient(circle at 50% 45%, ${accentHex}1c 0%, #09080b 80%)`,
                      }}
                    >
                      <PkItemSprite
                        item={res.item}
                        catalogs={catalogs}
                        alt={res.info.name}
                        crispShadow
                        className="h-full w-full"
                        fallback={
                          <span
                            className="font-mono text-[9px] font-bold"
                            style={{ color: accentHex }}
                          >
                            {res.info.shortCode}
                          </span>
                        }
                      />
                    </div>

                    {/* Title, Base, Set & Sockets */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="truncate font-display text-xs font-semibold tracking-wide"
                          style={{ color: accentHex }}
                        >
                          {res.info.name}
                        </span>
                        <RarityBadge rarity={res.info.rarity} />
                        {isUnidentified && (
                          <span className="rounded border border-crimson-bright/60 bg-crimson/20 px-1 py-0.25 font-mono text-[9px] font-semibold text-crimson-bright uppercase">
                            Unid
                          </span>
                        )}
                        {res.info.totalSockets > 0 && (
                          <SocketPips
                            item={res.item}
                            totalSockets={res.info.totalSockets}
                            compact
                          />
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ash">
                        <span className="truncate">{res.info.subtitle}</span>
                        {res.info.setName && (
                          <span className="inline-flex items-center gap-1 text-rarity-set">
                            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                            {res.info.setName}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Location Badge & Enter Hint */}
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="rounded border border-gold-dim/40 bg-stone-recessed px-2 py-0.5 font-mono text-[10px] text-gold-bright">
                        {res.locationLabel}
                      </span>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 font-mono text-[9px] text-ash">
                          <CornerDownLeft className="h-2.5 w-2.5 text-gold" aria-hidden="true" />
                          Jump &amp; Inspect
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold-dim/30 bg-stone-recessed/85 px-4 py-2 text-[11px] text-rune">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-pill">↑</kbd>
              <kbd className="kbd-pill">↓</kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-pill">↵</kbd>
              Jump to item
            </span>
          </div>
          <span className="font-mono text-[10px] text-ash">
            Searches Paperdoll, Swap, Bags, Belt &amp; 100 Stash Pages
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
