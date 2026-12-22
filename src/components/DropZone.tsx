import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  ChevronRight,
  Crosshair,
  Database,
  Flame,
  FolderOpen,
  FolderSearch,
  Loader2,
  ShieldCheck,
  Sparkles,
  Swords,
  Upload,
} from 'lucide-react';
import { ItemSprite } from '@/components/ItemSprite';

export interface SampleHeroPreset {
  readonly id: string;
  readonly fileName: string;
  readonly name: string;
  readonly badge: string;
  readonly description: string;
  readonly icon: 'templar' | 'bow';
  readonly previewCurs?: number;
}

export interface DropZoneCatalogStats {
  readonly items: number;
  readonly uniques: number;
  readonly sets: number;
  readonly gems: number;
}

export interface DropZoneProps {
  onFileSelected: (file: File) => void;
  samplePresets?: readonly SampleHeroPreset[];
  onLoadSample?: (preset: SampleHeroPreset) => void;
  isLoading: boolean;
  loadingSampleId?: string | null;
  error: string | null;
  catalogReady: boolean;
  catalogStats?: DropZoneCatalogStats;
}

const SAVE_ACCEPT = '.ssv,.msv,.csv,.ksv,.osv,.dsv,.rsv,.fsv,.ddsv,.mcsv,.fpsv,*/*';

export function DropZone({
  onFileSelected,
  samplePresets,
  onLoadSample,
  isLoading,
  loadingSampleId = null,
  error,
  catalogReady,
  catalogStats,
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragActive, setIsDragActive] = useState(false);
  const isLoadingSample = Boolean(loadingSampleId);
  const busy = isLoading || isLoadingSample;

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (!busy) {
      setIsDragActive(true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!busy) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);
    if (busy) return;

    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    e.target.value = '';
  };

  const triggerBrowse = () => {
    if (!busy) {
      inputRef.current?.click();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-5 sm:px-6 lg:py-7">
      <section className="stone-panel overflow-hidden rounded-md px-6 py-6 sm:px-9 sm:py-8">
        <div
          className="sanctuary-top-trim pointer-events-none absolute inset-x-0 top-0"
          aria-hidden="true"
        />
        {/* Sanctuary Emblem & Title */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-3 flex items-center justify-center">
            <div
              className="pointer-events-none absolute h-24 w-24 rounded-full bg-[radial-gradient(circle,rgba(201,162,75,0.24)_0%,rgba(158,31,36,0.14)_48%,transparent_72%)]"
              aria-hidden="true"
            />
            <div className="sanctuary-emblem-pulse stone-inset relative flex h-14 w-14 items-center justify-center rounded-full border-2 border-gold/75 text-gold-bright">
              <div
                className="pointer-events-none absolute inset-1 rounded-full border border-gold-dim/45"
                aria-hidden="true"
              />
              <Flame className="h-7 w-7 drop-shadow-[0_0_8px_rgba(224,189,111,0.6)]" aria-hidden="true" />
            </div>
          </div>
          <p className="font-mono text-[11px] tracking-[0.28em] text-gold uppercase">
            Sanctuary Archive Utility · v0.872
          </p>
          <h1 className="text-gold-engraved mt-1 text-2xl font-bold tracking-wider sm:text-4xl">
            Diablo: The Hell 4 — Save Editor
          </h1>
          <p className="mt-2 max-w-xl text-sm text-ash">
            Inspect, edit, socket, and forge heroes, inventories, and shared stashes directly in
            your browser with bit-exact MPQ v1 &amp; D1 SHA-0 preservation.
          </p>

          {/* Live Catalog Readiness Pill */}
          <div className="mt-3.5 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-gold-dim/55 bg-stone-recessed/95 px-4 py-1.5 text-xs shadow-[inset_0_1px_0_rgba(224,189,111,0.12)]">
            <Database
              className={`h-3.5 w-3.5 ${catalogReady ? 'text-rarity-set' : 'animate-pulse text-gold'}`}
              aria-hidden="true"
            />
            {catalogReady && catalogStats ? (
              <span className="font-mono text-[11px] text-parchment">
                <span className="text-gold-bright">{catalogStats.items.toLocaleString()}</span> Base
                Items ·{' '}
                <span className="text-rarity-unique">
                  {catalogStats.uniques.toLocaleString()}
                </span>{' '}
                Uniques ·{' '}
                <span className="text-rarity-set">{catalogStats.sets.toLocaleString()}</span> Sets ·{' '}
                <span className="text-rarity-gem">{catalogStats.gems.toLocaleString()}</span> Gems
              </span>
            ) : catalogReady ? (
              <span className="font-mono text-[11px] text-rarity-set">
                TH4 Game Catalogs Loaded
              </span>
            ) : (
              <span className="font-mono text-[11px] text-ash">
                Loading TH4 v0.872 item, unique &amp; gem catalogs...
              </span>
            )}
          </div>
        </div>

        <div className="gold-divider-ornate my-5" aria-hidden="true" />

        {/* Interactive Drag & Drop Vault */}
        <div
          role="button"
          tabIndex={0}
          aria-label="Drop a Diablo TH4 save file here or press Enter to browse"
          onClick={triggerBrowse}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              triggerBrowse();
            }
          }}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`stone-inset group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-md border-2 border-dashed px-6 py-7 text-center transition-all duration-150 ${
            busy
              ? 'cursor-wait border-gold/55 bg-stone-elevated/40'
              : isDragActive
                ? 'border-gold-bright bg-stone-elevated/75 shadow-[var(--shadow-gold-glow)]'
                : 'border-gold-dim/55 hover:border-gold hover:bg-stone-elevated/40 hover:shadow-[inset_0_0_32px_rgba(201,162,75,0.08)]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept={SAVE_ACCEPT}
            onChange={handleInputChange}
            className="hidden"
            tabIndex={-1}
          />

          <div
            className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full border transition-colors ${
              isDragActive
                ? 'border-gold-bright bg-gold/15 text-gold-bright'
                : 'border-gold-dim/60 bg-stone-elevated text-gold group-hover:border-gold group-hover:text-gold-bright'
            }`}
          >
            {busy ? (
              <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-6 w-6" aria-hidden="true" />
            )}
          </div>

          {busy ? (
            <>
              <h2 className="text-lg font-semibold text-gold-bright">
                {isLoadingSample
                  ? 'Summoning Sample Hero...'
                  : 'Unsealing Sanctuary Archive...'}
              </h2>
              <p className="mt-1.5 text-sm text-ash">
                Decrypting MPQ v1 tables, exploding PKWARE sectors, and verifying D1 SHA-0
                checksums.
              </p>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-parchment">
                {isDragActive
                  ? 'Release to Open Save Archive'
                  : 'Drop your TH4 Save File Here'}
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-ash">
                Supports <span className="font-mono text-gold-bright">.ssv</span>,{' '}
                <span className="font-mono text-gold-bright">.msv</span>,{' '}
                <span className="font-mono text-parchment">.csv</span>,{' '}
                <span className="font-mono text-parchment">.ksv</span>,{' '}
                <span className="font-mono text-parchment">.osv</span>,{' '}
                <span className="font-mono text-parchment">.dsv</span>,{' '}
                <span className="font-mono text-parchment">.rsv</span> and other TH4 mode archives.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerBrowse();
                  }}
                  className="btn-gold rounded px-6 py-2.5 text-xs uppercase"
                >
                  <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  Browse Save File
                </button>
              </div>
            </>
          )}
        </div>

        {/* Built-In 1-Click Sample Hero Presets */}
        {samplePresets && samplePresets.length > 0 && onLoadSample && (
          <div className="mt-5">
            <div className="mb-2.5 flex items-center justify-center gap-1.5 text-center">
              <Sparkles className="h-3.5 w-3.5 text-gold-bright" aria-hidden="true" />
              <span className="font-display text-[11px] font-semibold tracking-[0.18em] text-gold-bright uppercase">
                No Save Handy? Try a Built-In Sample Hero
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {samplePresets.map((preset) => {
                const isThisLoading = loadingSampleId === preset.id;
                const Icon = preset.icon === 'bow' ? Crosshair : Swords;
                const accentGlow =
                  preset.icon === 'bow'
                    ? 'radial-gradient(circle at 50% 45%, rgba(54, 211, 105, 0.22) 0%, #09080b 78%)'
                    : 'radial-gradient(circle at 50% 45%, rgba(201, 162, 75, 0.26) 0%, #09080b 78%)';

                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busy || !catalogReady}
                    onClick={() => onLoadSample(preset)}
                    className="stone-card group relative flex w-full cursor-pointer items-center gap-3.5 overflow-hidden rounded-md border border-gold-dim/55 px-4 py-3 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-gold hover:bg-stone-elevated/80 hover:shadow-[var(--shadow-gold-glow)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <div
                      className="stone-inset flex h-12 w-11 shrink-0 items-center justify-center rounded border border-gold-dim/60 p-1 text-gold transition-colors group-hover:border-gold-bright group-hover:text-gold-bright"
                      style={{ background: accentGlow }}
                    >
                      {isThisLoading ? (
                        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      ) : preset.previewCurs !== undefined ? (
                        <ItemSprite
                          curs={preset.previewCurs}
                          alt={preset.name}
                          crispShadow
                          className="h-full w-full"
                          fallback={<Icon className="h-5 w-5" aria-hidden="true" />}
                        />
                      ) : (
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm font-semibold tracking-wide text-parchment group-hover:text-gold-bright">
                          {preset.name}
                        </span>
                        <span className="rounded border border-gold-dim/55 bg-stone-recessed px-1.5 py-0.5 font-mono text-[10px] font-semibold text-gold-bright">
                          {preset.badge}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ash">{preset.description}</p>
                    </div>

                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-rune transition-transform group-hover:translate-x-0.5 group-hover:text-gold-bright"
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-3 rounded-md border border-crimson-bright/65 bg-crimson/15 px-4 py-3 text-sm text-parchment"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-crimson-bright"
              aria-hidden="true"
            />
            <div>
              <p className="font-display text-xs font-semibold tracking-wider text-crimson-bright uppercase">
                Unable to Open Save File
              </p>
              <p className="mt-0.5 text-xs text-parchment/90">{error}</p>
            </div>
          </div>
        )}

        <div className="gold-divider-ornate my-5" aria-hidden="true" />

        {/* Info & Safety Cards */}
        <div className="grid gap-3.5 sm:grid-cols-3">
          <div className="stone-card rounded-md p-4">
            <div className="mb-2 flex items-center gap-2 text-gold-bright">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-semibold tracking-wider uppercase">
                100% Client-Side
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-ash">
              All MPQ parsing, codec decryption, and save re-packing happen locally inside your
              browser. Your save files are never uploaded anywhere.
            </p>
          </div>

          <div className="stone-card rounded-md p-4">
            <div className="mb-2 flex items-center gap-2 text-gold-bright">
              <FolderSearch className="h-4 w-4 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-semibold tracking-wider uppercase">
                Where Saves Live
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-ash">
              Look inside your TH4 directory for{' '}
              <code className="rounded bg-stone-recessed px-1 py-0.5 font-mono text-[11px] text-parchment">
                th4_save_sp\th4sp_0.ssv
              </code>{' '}
              (SP) or{' '}
              <code className="rounded bg-stone-recessed px-1 py-0.5 font-mono text-[11px] text-parchment">
                th4_save_mp\th4mp_0.msv
              </code>{' '}
              (MP).
            </p>
          </div>

          <div className="stone-card rounded-md p-4">
            <div className="mb-2 flex items-center gap-2 text-rarity-rare">
              <ArchiveRestore className="h-4 w-4 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-semibold tracking-wider uppercase">
                Back Up Originals
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-ash">
              Always keep a backup copy of your original{' '}
              <span className="font-mono text-parchment">.ssv</span> before overwriting it in your
              TH4 save folder, especially for Hardcore &amp; Ironman heroes.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
