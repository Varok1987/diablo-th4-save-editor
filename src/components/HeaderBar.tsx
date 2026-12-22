import { useRef, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Download,
  Flame,
  FolderOpen,
  Hammer,
  Info,
  Keyboard,
  Redo2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Swords,
  Undo2,
  User,
  X,
} from 'lucide-react';
import { getSubclassForHero } from '@/engine/catalog';
import {
  GAME_MODE_NAMES,
  getCompositeSubclassId,
  getSubclassTriple,
} from '@/engine/hero';
import { isEmptyPkItem } from '@/engine/pkitem';
import type { GameCatalogs } from '@/types/catalog';
import type { LoadedSave } from '@/types/save';
import type { EditorTabId } from '@/types/ui';

export interface HeaderBarProps {
  save: LoadedSave | null;
  catalogs: GameCatalogs | null;
  activeTab: EditorTabId;
  onTabChange: (tab: EditorTabId) => void;
  dirty: boolean;
  stripSpSession: boolean;
  onStripSpSessionChange: (val: boolean) => void;
  onOpenFile: (file: File) => void;
  onExport: () => void;
  onCloseSave: () => void;
  sanitizerSafe: boolean;
  sanitizerErrorCount: number;
  isSampleSave?: boolean;
  samplePresetLabel?: string | null;
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string | null;
  redoLabel?: string | null;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenSearch?: () => void;
  onOpenShortcuts?: () => void;
}

const SAVE_ACCEPT = '.ssv,.msv,.csv,.ksv,.osv,.dsv,.rsv,.fsv,.ddsv,.mcsv,.fpsv,*/*';

const TABS: ReadonlyArray<{
  readonly id: EditorTabId;
  readonly label: string;
  readonly Icon: typeof User;
}> = [
  { id: 'character', label: 'Hero & Stats', Icon: User },
  { id: 'builds', label: 'Spells & Builds', Icon: BookOpen },
  { id: 'inventory', label: 'Gear & Bags', Icon: Swords },
  { id: 'stash', label: 'Stash Vaults', Icon: Archive },
  { id: 'forge', label: 'Item Forge', Icon: Hammer },
];

export function HeaderBar({
  save,
  catalogs,
  activeTab,
  onTabChange,
  dirty,
  stripSpSession,
  onStripSpSessionChange,
  onOpenFile,
  onExport,
  onCloseSave,
  sanitizerSafe,
  sanitizerErrorCount,
  isSampleSave = false,
  samplePresetLabel = null,
  canUndo = false,
  canRedo = false,
  undoLabel = null,
  redoLabel = null,
  onUndo,
  onRedo,
  onOpenSearch,
  onOpenShortcuts,
}: HeaderBarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onOpenFile(file);
    }
    e.target.value = '';
  };

  const hero = save?.hero ?? null;
  const subclassName = hero
    ? (getSubclassForHero(hero, catalogs)?.name ??
      getSubclassTriple(
        getCompositeSubclassId(hero.pClass, hero.pSubClass1, hero.pSubClass2),
      ).name)
    : null;
  const modeName = hero
    ? (GAME_MODE_NAMES[hero.gameMode] ?? `Mode ${hero.gameMode}`)
    : null;

  const equippedCount = hero
    ? hero.invBody.reduce((acc, it) => acc + (it && !isEmptyPkItem(it) ? 1 : 0), 0)
    : 0;
  const populatedStashPages = save?.sharedStash
    ? save.sharedStash.pages.reduce(
        (acc, p) => acc + (p && p.items.some((it) => it && !isEmptyPkItem(it)) ? 1 : 0),
        0,
      )
    : 0;

  return (
    <header className="sticky top-0 z-30 border-b border-gold-dim/55 bg-obsidian/95 shadow-[0_8px_28px_rgba(0,0,0,0.78)] backdrop-blur-md">
      <div className="sanctuary-top-trim w-full" aria-hidden="true" />
      <input
        ref={fileInputRef}
        type="file"
        accept={SAVE_ACCEPT}
        onChange={handleFileChange}
        className="hidden"
        tabIndex={-1}
      />

      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        {/* Top Row: Brand, Hero Summary Pill & File Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <div className="stone-inset flex h-8 w-8 shrink-0 items-center justify-center rounded border-gold/65 bg-[radial-gradient(circle_at_50%_40%,rgba(201,162,75,0.22),#09080b_78%)] text-gold-bright shadow-[0_0_12px_rgba(201,162,75,0.22)]">
                <Flame className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <div className="leading-tight">
                <span className="text-gold-engraved font-display block text-sm font-bold tracking-wider sm:text-base">
                  TH4 Save Editor
                </span>
                <span className="font-mono text-[9px] tracking-[0.16em] text-rune uppercase">
                  Diablo: The Hell 4
                </span>
              </div>
            </div>

            {save && hero && (
              <div className="stone-inset flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded px-2.5 py-1 text-xs">
                <span className="font-display font-semibold text-gold-bright">
                  {hero.name || 'Unnamed Hero'}
                </span>
                <span className="text-gold-muted" aria-hidden="true">
                  ·
                </span>
                <span className="text-parchment">{subclassName}</span>
                <span className="rounded bg-stone-elevated px-1.5 py-0.5 font-mono text-[11px] text-gold">
                  Lv. {hero.level}
                </span>
                <span className="hidden text-ash md:inline">{modeName}</span>
                <span className="hidden text-gold-muted 2xl:inline" aria-hidden="true">
                  ·
                </span>
                <span
                  className="hidden max-w-[140px] truncate font-mono text-[11px] text-rune 2xl:inline"
                  title={save.fileName}
                >
                  {save.fileName}
                </span>
                {save && hero && (
                  <button
                    type="button"
                    onClick={() => onTabChange('character')}
                    className={`inline-flex cursor-pointer items-center rounded px-1 py-0.5 transition-colors ${
                      sanitizerSafe
                        ? 'text-rarity-set hover:bg-rarity-set/12'
                        : 'text-crimson-bright hover:bg-crimson/20'
                    }`}
                    title={
                      sanitizerSafe
                        ? 'CheckStatsSanitizer Safe — Ready for TH4 v0.872'
                        : `${sanitizerErrorCount} CheckStatsSanitizer violation(s) — click to review Hero & Stats`
                    }
                    aria-label={
                      sanitizerSafe
                        ? 'Sanitizer Safe'
                        : `${sanitizerErrorCount} Sanitizer violations`
                    }
                  >
                    {sanitizerSafe ? (
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                    )}
                  </button>
                )}
                {isSampleSave && (
                  <span
                    className="inline-flex items-center rounded border border-gold/55 bg-gold/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-gold-bright uppercase"
                    title={
                      samplePresetLabel
                        ? `Exploring built-in sample hero (${samplePresetLabel}) — click Open Save anytime to load your own .ssv`
                        : 'Exploring a built-in sample save — click Open Save anytime to load your own .ssv'
                    }
                  >
                    Demo
                  </span>
                )}
                {dirty && (
                  <span
                    className="inline-flex items-center gap-1 rounded border border-rarity-rare/50 bg-rarity-rare/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-rarity-rare uppercase"
                    title="You have unsaved changes"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-rarity-rare" />
                    Unsaved
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {save && onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                className="btn-stone rounded px-2 py-1.5 text-xs"
                title="Search every item across Gear, Bags & 100 Stash Pages (Ctrl+K)"
                aria-label="Global Vault Search"
              >
                <Search className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                <kbd className="kbd-pill hidden sm:inline-flex">Ctrl+K</kbd>
              </button>
            )}

            {save && onUndo && onRedo && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  className="btn-stone rounded p-1.5"
                  title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
                  aria-label="Undo last edit"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  className="btn-stone rounded p-1.5"
                  title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
                  aria-label="Redo last edit"
                >
                  <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {onOpenShortcuts && (
              <button
                type="button"
                onClick={onOpenShortcuts}
                className="btn-stone hidden rounded p-1.5 md:inline-flex"
                title="Keyboard Shortcuts (?)"
                aria-label="Keyboard Shortcuts"
              >
                <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-stone rounded px-3 py-1.5 text-xs uppercase"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Open Save</span>
              <span className="sm:hidden">Open</span>
            </button>

            {save && (
              <>
                <button
                  type="button"
                  onClick={onCloseSave}
                  className="btn-stone rounded px-2 py-1.5 text-xs uppercase"
                  title="Close current save and return to drop zone"
                  aria-label="Close current save"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden 2xl:inline">Close</span>
                </button>

                <button
                  type="button"
                  onClick={onExport}
                  className="btn-gold rounded px-3.5 py-1.5 text-xs uppercase"
                  title={`Export modified archive (${save.fileName}) · Ctrl+S`}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export .ssv
                </button>
              </>
            )}
          </div>
        </div>

        {/* Second Row: Editor Tabs & SP Session Strip Toggle */}
        {save && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gold-dim/25 pt-1">
            <nav className="flex items-center gap-1 overflow-x-auto" aria-label="Editor sections">
              {TABS.map(({ id, label, Icon }) => {
                const isActive = activeTab === id;
                const showWarn = id === 'character' && !sanitizerSafe;

                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onTabChange(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-t border-b-2 px-3.5 py-2.5 font-display text-xs font-semibold tracking-wider uppercase transition-all ${
                      isActive
                        ? 'tab-sanctuary-active'
                        : 'border-transparent text-ash hover:bg-stone-elevated/45 hover:text-parchment'
                    }`}
                  >
                    <Icon
                      className={`h-3.5 w-3.5 ${isActive ? 'text-gold' : 'text-rune'}`}
                      aria-hidden="true"
                    />
                    <span>{label}</span>
                    {id === 'inventory' && equippedCount > 0 && (
                      <span
                        className={`rounded px-1.5 py-0.25 font-mono text-[10px] ${
                          isActive
                            ? 'bg-obsidian/80 text-gold-bright'
                            : 'bg-stone-recessed/90 text-rune'
                        }`}
                        title={`${equippedCount} equipped item(s)`}
                      >
                        {equippedCount}
                      </span>
                    )}
                    {id === 'stash' && populatedStashPages > 0 && (
                      <span
                        className={`rounded px-1.5 py-0.25 font-mono text-[10px] ${
                          isActive
                            ? 'bg-obsidian/80 text-gold-bright'
                            : 'bg-stone-recessed/90 text-rune'
                        }`}
                        title={`${populatedStashPages} populated Shared Stash page(s)`}
                      >
                        {populatedStashPages}p
                      </span>
                    )}
                    {showWarn && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full border border-crimson-bright/70 bg-crimson/35 px-1.5 py-0.25 font-mono text-[10px] font-bold text-crimson-bright"
                        title={`${sanitizerErrorCount} TH4 CheckStatsSanitizer violation(s)`}
                      >
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                        {sanitizerErrorCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {save.hasSpSessionStreams && (
              <label
                className="mb-1 inline-flex cursor-pointer items-center gap-2 rounded border border-gold-dim/40 bg-stone-recessed/85 px-2.5 py-1 text-xs text-parchment transition-colors hover:border-gold/65"
                title="TH4's Load Game reads the active SP 'game' dungeon snapshot instead of 'sphero'. Keeping this ON strips game/perml*/templ* on export so your edits take effect immediately in Town while preserving all hero gear, stats, and stashes."
              >
                <input
                  type="checkbox"
                  checked={stripSpSession}
                  onChange={(e) => onStripSpSessionChange(e.target.checked)}
                  className="h-3.5 w-3.5 cursor-pointer accent-gold"
                />
                <span className="text-[11px] font-medium text-parchment">
                  Apply edits in Town{' '}
                  <span className="hidden text-ash xl:inline">(strip SP dungeon snapshot)</span>
                </span>
                <Info className="h-3.5 w-3.5 shrink-0 text-gold-dim" aria-hidden="true" />
              </label>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
