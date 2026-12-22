import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Flame,
  Info,
  Swords,
  X,
  XCircle,
} from 'lucide-react';
import {
  BuildsPanel,
  CharacterPanel,
  DropZone,
  HeaderBar,
  InventoryView,
  ItemInspector,
  ItemSpawner,
  SpriteProvider,
  VisitorCounter,
  type DropZoneCatalogStats,
  type SampleHeroPreset,
} from '@/components';
import {
  ADDITIONAL_HERO_DATA_SIZE,
  INVBODY_SLOTS,
  autoSortSaveContainer,
  cloneHero,
  cloneItemAtRef,
  deleteItemAtRef,
  describeItem,
  equipItemToBodySlot,
  exportSaveArchive,
  getItemAtRef,
  isEmptyPkItem,
  loadCatalogs,
  loadSaveArchive,
  moveItemInGridContainer,
  placeDraggedItemInContainer,
  spawnItemIntoSave,
  syncGoldPiles,
  transferItemBetweenContainers,
  triggerSaveDownload,
  updateItemAtRef,
  validateHero,
} from '@/engine';
import type {
  AdditionalHeroData,
  EditorTabId,
  GameCatalogs,
  HeroData,
  LoadedSave,
  PkItem,
  SelectedItemRef,
  SpawnTargetContainer,
  ToastNotice,
} from '@/types';

const TOAST_DURATION_MS = 4500;

const SAMPLE_HERO_PRESETS: readonly SampleHeroPreset[] = [
  {
    id: 'templar',
    fileName: 'sample_hero.ssv',
    name: 'Aurelius',
    badge: 'Lv. 50 Templar',
    description: "Uniques, Midas' Finery Set & 6-Socket Gems",
    icon: 'templar',
  },
  {
    id: 'bow-archer',
    fileName: 'sample_bow_archer.ssv',
    name: 'Artemis',
    badge: 'Lv. 150 Bow Build',
    description: 'Endgame "Avalanche" 5-Arrow Crit-Pierce Archer',
    icon: 'bow',
  },
];

function formatSpawnTargetLabel(target: SpawnTargetContainer, stashPage?: number): string {
  switch (target) {
    case 'invList':
      return 'Backpack';
    case 'sigilList':
      return 'Sigil Bag';
    case 'personalStash':
      return 'Personal Stash';
    case 'sharedStash':
      return `Shared Stash Page ${(stashPage ?? 0) + 1}`;
    case 'spdList':
      return 'Belt';
  }
}

function createDefaultAdditionalHeroData(unlockedStashTabs: number): AdditionalHeroData {
  return {
    createdVersion: 'v0.872',
    lastSavedVersion: 'v0.872',
    unlockedStashTabs,
    currentStashTab: 0,
    rawBuffer: new Uint8Array(ADDITIONAL_HERO_DATA_SIZE),
  };
}

function getToastChrome(tone: ToastNotice['tone']): {
  border: string;
  iconColor: string;
  Icon: typeof Info;
} {
  switch (tone) {
    case 'success':
      return {
        border: 'border-rarity-set/60',
        iconColor: 'text-rarity-set',
        Icon: CheckCircle2,
      };
    case 'warning':
      return {
        border: 'border-rarity-rare/60',
        iconColor: 'text-rarity-rare',
        Icon: AlertTriangle,
      };
    case 'error':
      return {
        border: 'border-crimson-bright/70',
        iconColor: 'text-crimson-bright',
        Icon: XCircle,
      };
    default:
      return {
        border: 'border-gold/60',
        iconColor: 'text-gold-bright',
        Icon: Info,
      };
  }
}

export function App() {
  const [catalogs, setCatalogs] = useState<GameCatalogs | null>(null);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [save, setSave] = useState<LoadedSave | null>(null);
  const [activeTab, setActiveTab] = useState<EditorTabId>('character');
  const [selectedRef, setSelectedRef] = useState<SelectedItemRef | null>(null);
  const [activeStashPage, setActiveStashPage] = useState<number>(0);
  const [stripSpSession, setStripSpSession] = useState<boolean>(true);
  const [dirty, setDirty] = useState<boolean>(false);
  const [loadingFile, setLoadingFile] = useState<boolean>(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [isSampleSave, setIsSampleSave] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const nextToastIdRef = useRef(1);
  const toastTimersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (tone: ToastNotice['tone'], message: string) => {
      const id = nextToastIdRef.current++;
      setToasts((prev) => [...prev.slice(-4), { id, tone, message }]);
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, TOAST_DURATION_MS);
      toastTimersRef.current.set(id, timer);
    },
    [],
  );

  // Clean up any active toast timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Load TH4 v0.872 JSON catalogs on mount
  useEffect(() => {
    let cancelled = false;
    const base = import.meta.env.BASE_URL || './';
    const dataUrl = `${base.replace(/\/+$/, '')}/data`;

    loadCatalogs(dataUrl)
      .then((loaded) => {
        if (cancelled) return;
        setCatalogs(loaded);
        setCatalogReady(true);
        setCatalogError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to fetch TH4 catalogs.';
        setCatalogError(msg);
        setCatalogReady(false);
        pushToast('warning', `Catalogs unavailable (${msg}). Raw binary editing still works.`);
      });

    return () => {
      cancelled = true;
    };
  }, [pushToast]);

  const catalogStats = useMemo<DropZoneCatalogStats | undefined>(() => {
    if (!catalogs) return undefined;
    return {
      items: catalogs.items.length,
      uniques: catalogs.uniques.filter((u) => u.uidMatched && u.setId < 0).length,
      sets: catalogs.sets.length,
      gems: catalogs.gems.length,
    };
  }, [catalogs]);

  const sanitizerReport = useMemo(() => {
    if (!save) return null;
    return validateHero(save.hero, catalogs?.classData);
  }, [save, catalogs]);

  const sanitizerErrorCount = useMemo(() => {
    if (!sanitizerReport) return 0;
    return sanitizerReport.warnings.filter((w) => w.severity === 'error').length;
  }, [sanitizerReport]);

  const handleOpenFile = useCallback(
    async (file: File) => {
      setLoadingFile(true);
      setLoadError(null);
      try {
        const buffer = await file.arrayBuffer();
        const loaded = loadSaveArchive(buffer, file.name);
        const initialPage = Math.max(
          0,
          Math.min(99, loaded.additionalHeroData?.currentStashTab ?? 0),
        );

        setSave(loaded);
        setIsSampleSave(false);
        setActiveTab('character');
        setSelectedRef(null);
        setActiveStashPage(initialPage);
        setStripSpSession(loaded.hasSpSessionStreams);
        setDirty(false);

        pushToast(
          'info',
          `Loaded ${loaded.hero.name || 'Unnamed Hero'} (Lv. ${loaded.hero.level}) from ${file.name}.`,
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Invalid or corrupted Diablo: The Hell 4 save archive.';
        setLoadError(msg);
        pushToast('error', `Failed to open ${file.name}: ${msg}`);
      } finally {
        setLoadingFile(false);
      }
    },
    [pushToast],
  );

  const handleLoadSample = useCallback(
    async (preset: SampleHeroPreset) => {
      setLoadingSampleId(preset.id);
      setLoadError(null);
      try {
        const base = import.meta.env.BASE_URL || './';
        const sampleUrl = `${base.replace(/\/+$/, '')}/samples/${preset.fileName}`;
        const resp = await fetch(sampleUrl);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} while loading sample hero archive.`);
        }
        const buffer = await resp.arrayBuffer();
        const loaded = loadSaveArchive(buffer, preset.fileName);
        const initialPage = Math.max(
          0,
          Math.min(99, loaded.additionalHeroData?.currentStashTab ?? 0),
        );

        setSave(loaded);
        setIsSampleSave(true);
        setActiveTab('inventory');
        setSelectedRef({ container: 'invBody', index: 4 });
        setActiveStashPage(initialPage);
        setStripSpSession(loaded.hasSpSessionStreams);
        setDirty(false);

        pushToast(
          'info',
          `Loaded Sample Hero ${loaded.hero.name} (${preset.badge}) — explore freely or click Open Save for your own .ssv.`,
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Unable to load built-in sample hero archive.';
        setLoadError(msg);
        pushToast('error', `Failed to load sample hero: ${msg}`);
      } finally {
        setLoadingSampleId(null);
      }
    },
    [pushToast],
  );

  const handleCloseSave = useCallback(() => {
    setSave(null);
    setIsSampleSave(false);
    setSelectedRef(null);
    setDirty(false);
    setLoadError(null);
    setActiveTab('character');
  }, []);

  const handleHeroChange = useCallback((nextHero: HeroData) => {
    setSave((prev) => (prev ? { ...prev, hero: nextHero } : prev));
    setDirty(true);
  }, []);

  const handleGoldChange = useCallback(
    (targetGold: number) => {
      if (!save) return;
      const nextHero = cloneHero(save.hero);
      const res = syncGoldPiles(nextHero, targetGold);
      setSave((prev) => (prev ? { ...prev, hero: nextHero } : prev));
      setDirty(true);

      if (res.truncated) {
        pushToast(
          'warning',
          `Backpack space limited gold piles to ${res.actualGold.toLocaleString()} across ${res.pileCount} pile(s).`,
        );
      }
    },
    [save, pushToast],
  );

  const handleUnlockedStashTabsChange = useCallback((tabs: number) => {
    const clamped = Math.max(1, Math.min(100, Math.trunc(tabs)));
    setSave((prev) => {
      if (!prev) return prev;
      const nextAdditional: AdditionalHeroData = prev.additionalHeroData
        ? {
            ...prev.additionalHeroData,
            unlockedStashTabs: clamped,
            rawBuffer: prev.additionalHeroData.rawBuffer.slice(),
          }
        : createDefaultAdditionalHeroData(clamped);
      return { ...prev, additionalHeroData: nextAdditional };
    });
    setDirty(true);
  }, []);

  const handleUpdateItem = useCallback((ref: SelectedItemRef, nextItem: PkItem) => {
    setSave((prev) => (prev ? updateItemAtRef(prev, ref, nextItem) : prev));
    setDirty(true);
  }, []);

  const handleDeleteItem = useCallback(
    (ref: SelectedItemRef) => {
      setSave((prev) => (prev ? deleteItemAtRef(prev, ref) : prev));
      setSelectedRef(null);
      setDirty(true);
      pushToast('info', 'Removed item from save.');
    },
    [pushToast],
  );

  const handleCloneItem = useCallback(
    (ref: SelectedItemRef) => {
      if (!save) return;
      const res = cloneItemAtRef(save, ref, catalogs);
      if (res.placed) {
        setSave(res.save);
        setSelectedRef(res.ref);
        setDirty(true);
        pushToast('success', 'Cloned item with fresh RNG seed.');
      } else {
        pushToast('warning', res.error ?? 'No free space available to clone item.');
      }
    },
    [save, catalogs, pushToast],
  );

  const handleMoveItem = useCallback(
    (
      container: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
      index: number,
      destCol: number,
      destRow: number,
      stashPage?: number,
    ) => {
      if (!save) return;
      const res = moveItemInGridContainer(
        save,
        container,
        index,
        destCol,
        destRow,
        catalogs,
        stashPage,
      );
      if (res.moved) {
        setSave(res.save);
        setDirty(true);
      }
    },
    [save, catalogs],
  );

  const handleEquipToSlot = useCallback(
    (ref: SelectedItemRef, slotIndex: number) => {
      if (!save) return;
      if (ref.container === 'invBody' && ref.index === slotIndex) return;

      const sourceItem = getItemAtRef(save, ref);
      if (!sourceItem || isEmptyPkItem(sourceItem)) return;

      const prevEquipped = save.hero.invBody[slotIndex];
      const afterRemove = deleteItemAtRef(save, ref);
      const afterEquip = equipItemToBodySlot(afterRemove, slotIndex, sourceItem);

      let finalSave = afterEquip;
      let displacedTo: string | null = null;

      if (prevEquipped && !isEmptyPkItem(prevEquipped)) {
        const tryInv = spawnItemIntoSave(afterEquip, 'invList', prevEquipped, catalogs);
        if (tryInv.placed) {
          finalSave = tryInv.save;
          displacedTo = 'Backpack';
        } else {
          const tryPersonal = spawnItemIntoSave(
            afterEquip,
            'personalStash',
            prevEquipped,
            catalogs,
          );
          if (tryPersonal.placed) {
            finalSave = tryPersonal.save;
            displacedTo = 'Personal Stash';
          } else {
            const tryShared = spawnItemIntoSave(
              afterEquip,
              'sharedStash',
              prevEquipped,
              catalogs,
              activeStashPage,
            );
            if (tryShared.placed) {
              finalSave = tryShared.save;
              displacedTo = `Shared Stash Page ${activeStashPage + 1}`;
            } else {
              pushToast(
                'error',
                'Cannot swap equipped item: Backpack, Personal Stash, and active Shared Stash page are all full.',
              );
              return;
            }
          }
        }
      }

      const slotName = INVBODY_SLOTS[slotIndex]?.name ?? `Slot #${slotIndex}`;
      const info = describeItem(sourceItem, catalogs);
      setSave(finalSave);
      setSelectedRef({ container: 'invBody', index: slotIndex });
      setDirty(true);
      pushToast(
        'success',
        displacedTo
          ? `Equipped ${info.name} to ${slotName} (previous item moved to ${displacedTo}).`
          : `Equipped ${info.name} to ${slotName}.`,
      );
    },
    [save, catalogs, activeStashPage, pushToast],
  );

  const handleSpawnItem = useCallback(
    (item: PkItem, target: SpawnTargetContainer, stashPage?: number) => {
      if (!save) return;
      const effectivePage = stashPage ?? activeStashPage;
      const res = spawnItemIntoSave(save, target, item, catalogs, effectivePage);
      if (res.placed) {
        const info = describeItem(item, catalogs);
        setSave(res.save);
        setSelectedRef(res.ref);
        setDirty(true);
        pushToast(
          'success',
          `Spawned ${info.name} into ${formatSpawnTargetLabel(target, effectivePage)}.`,
        );
      } else {
        pushToast(
          'warning',
          res.error ??
            `No free space in ${formatSpawnTargetLabel(target, effectivePage)} for this item.`,
        );
      }
    },
    [save, catalogs, activeStashPage, pushToast],
  );

  const handleSpawnBatch = useCallback(
    (items: PkItem[], target: SpawnTargetContainer, stashPage?: number) => {
      if (!save || items.length === 0) return;
      const effectivePage = stashPage ?? activeStashPage;
      let curSave = save;
      let placedCount = 0;
      let lastRef: SelectedItemRef | null = null;

      for (const item of items) {
        const res = spawnItemIntoSave(curSave, target, item, catalogs, effectivePage);
        if (res.placed) {
          curSave = res.save;
          placedCount += 1;
          lastRef = res.ref;
        }
      }

      const label = formatSpawnTargetLabel(target, effectivePage);
      if (placedCount > 0) {
        setSave(curSave);
        if (lastRef) {
          setSelectedRef(lastRef);
        }
        setDirty(true);
      }

      if (placedCount === items.length) {
        pushToast('success', `Spawned ${placedCount}/${items.length} items into ${label}.`);
      } else if (placedCount > 0) {
        pushToast(
          'warning',
          `Spawned ${placedCount}/${items.length} items into ${label} — target container ran out of space.`,
        );
      } else {
        pushToast('error', `Could not spawn into ${label} — no free space available.`);
      }
    },
    [save, catalogs, activeStashPage, pushToast],
  );

  const handleTransferItem = useCallback(
    (ref: SelectedItemRef, target: SpawnTargetContainer, stashPage?: number) => {
      if (!save) return;
      const effectivePage = stashPage ?? activeStashPage;
      const sourceItem = getItemAtRef(save, ref);
      const itemName = sourceItem ? describeItem(sourceItem, catalogs).name : 'Item';
      const res = transferItemBetweenContainers(save, ref, target, catalogs, effectivePage);
      if (res.transferred) {
        setSave(res.save);
        setSelectedRef(res.ref);
        setDirty(true);
        pushToast(
          'success',
          `Moved ${itemName} to ${formatSpawnTargetLabel(target, effectivePage)}.`,
        );
      } else {
        pushToast('warning', res.error ?? 'Could not move item to destination container.');
      }
    },
    [save, catalogs, activeStashPage, pushToast],
  );

  const handleAutoSort = useCallback(
    (
      container: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
      stashPage?: number,
    ) => {
      if (!save) return;
      const effectivePage = stashPage ?? activeStashPage;
      const res = autoSortSaveContainer(save, container, catalogs, effectivePage);
      if (res.sorted) {
        setSave(res.save);
        setSelectedRef(null);
        setDirty(true);
        pushToast(
          'success',
          `Auto-sorted ${formatSpawnTargetLabel(container, effectivePage)} cleanly.`,
        );
      } else {
        pushToast('warning', res.error ?? 'Could not auto-sort container.');
      }
    },
    [save, catalogs, activeStashPage, pushToast],
  );

  const handleDropItemToGrid = useCallback(
    (
      fromRef: SelectedItemRef,
      destContainer: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
      destCol: number,
      destRow: number,
      destStashPage?: number,
    ) => {
      if (!save) return;
      const effectivePage = destStashPage ?? activeStashPage;
      const res = placeDraggedItemInContainer(
        save,
        fromRef,
        destContainer,
        destCol,
        destRow,
        catalogs,
        effectivePage,
      );
      if (res.moved) {
        setSave(res.save);
        setSelectedRef(res.ref);
        setDirty(true);
      } else {
        pushToast('warning', res.error ?? 'Target cells are occupied or out of bounds.');
      }
    },
    [save, catalogs, activeStashPage, pushToast],
  );

  const handleDropItemToBodySlot = useCallback(
    (fromRef: SelectedItemRef, slotIndex: number) => {
      handleEquipToSlot(fromRef, slotIndex);
    },
    [handleEquipToSlot],
  );

  const handleExport = useCallback(() => {
    if (!save) return;
    try {
      const res = exportSaveArchive(save, {
        stripSpSession,
        validateGrids: true,
        catalogs,
      });
      triggerSaveDownload(res.bytes, res.fileName);
      setDirty(false);

      if (res.strippedStreams.length > 0) {
        pushToast(
          'success',
          `Exported ${res.fileName} (${res.bytes.byteLength.toLocaleString()} B) — stripped ${res.strippedStreams.length} SP session stream(s) for Town reload.`,
        );
      } else {
        pushToast(
          'success',
          `Exported ${res.fileName} (${res.bytes.byteLength.toLocaleString()} B, ${res.includedStreams.length} streams).`,
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unexpected export failure.';
      pushToast('error', `Export failed: ${msg}`);
    }
  }, [save, stripSpSession, catalogs, pushToast]);

  const sharedStashPageItemCount =
    save?.sharedStash?.pages[activeStashPage]?.items.length ?? 0;

  return (
    <SpriteProvider>
      <div className="flex min-h-screen flex-col">
      {save === null ? (
        <main className="flex flex-1 flex-col justify-center">
          <DropZone
            onFileSelected={handleOpenFile}
            samplePresets={SAMPLE_HERO_PRESETS}
            onLoadSample={handleLoadSample}
            isLoading={loadingFile}
            loadingSampleId={loadingSampleId}
            error={loadError ?? catalogError}
            catalogReady={catalogReady}
            catalogStats={catalogStats}
          />
        </main>
      ) : (
        <>
          <HeaderBar
            save={save}
            catalogs={catalogs}
            activeTab={activeTab}
            onTabChange={(nextTab) => {
              setActiveTab(nextTab);
              window.scrollTo({ top: 0, behavior: 'instant' });
            }}
            dirty={dirty}
            stripSpSession={stripSpSession}
            onStripSpSessionChange={setStripSpSession}
            onOpenFile={handleOpenFile}
            onExport={handleExport}
            onCloseSave={handleCloseSave}
            sanitizerSafe={sanitizerReport?.safe ?? true}
            sanitizerErrorCount={sanitizerErrorCount}
            isSampleSave={isSampleSave}
          />

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
            {activeTab === 'character' && sanitizerReport && (
              <CharacterPanel
                hero={save.hero}
                catalogs={catalogs}
                report={sanitizerReport}
                onHeroChange={handleHeroChange}
                onGoldChange={handleGoldChange}
              />
            )}

            {activeTab === 'builds' && sanitizerReport && (
              <BuildsPanel
                hero={save.hero}
                catalogs={catalogs}
                report={sanitizerReport}
                onHeroChange={handleHeroChange}
              />
            )}

            {(activeTab === 'inventory' || activeTab === 'stash') && (
              <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_390px]">
                <InventoryView
                  mode={activeTab}
                  save={save}
                  catalogs={catalogs}
                  selectedRef={selectedRef}
                  onSelect={setSelectedRef}
                  onMoveItem={handleMoveItem}
                  activeStashPage={activeStashPage}
                  onActiveStashPageChange={setActiveStashPage}
                  onUnlockedStashTabsChange={handleUnlockedStashTabsChange}
                  onAutoSort={handleAutoSort}
                  onDropItemToGrid={handleDropItemToGrid}
                  onDropItemToBodySlot={handleDropItemToBodySlot}
                />

                <div className="xl:sticky xl:top-28">
                  <ItemInspector
                    save={save}
                    selectedRef={selectedRef}
                    catalogs={catalogs}
                    onUpdateItem={handleUpdateItem}
                    onDeleteItem={handleDeleteItem}
                    onCloneItem={handleCloneItem}
                    onEquipToSlot={handleEquipToSlot}
                    onOpenForgeForSlot={() => setActiveTab('forge')}
                    activeStashPage={activeStashPage}
                    onTransferItem={handleTransferItem}
                  />
                </div>
              </div>
            )}

            {activeTab === 'forge' && (
              <div className="flex flex-col gap-5">
                {/* Compact Forge Target Summary & Quick Jump Banner */}
                <div className="stone-panel flex flex-wrap items-center justify-between gap-3 rounded-md px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <span className="inline-flex items-center gap-1.5 font-display font-semibold tracking-wider text-gold-bright uppercase">
                      <Flame className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                      Active Containers
                    </span>
                    <span className="font-mono text-ash">
                      Backpack:{' '}
                      <span className="text-parchment">{save.hero.numInv}</span>/70
                    </span>
                    <span className="font-mono text-ash">
                      Sigils:{' '}
                      <span className="text-parchment">{save.hero.numSigils}</span>/70
                    </span>
                    <span className="font-mono text-ash">
                      Personal Stash:{' '}
                      <span className="text-parchment">
                        {save.personalStash?.items.length ?? 0}
                      </span>
                      /50
                    </span>
                    <span className="font-mono text-ash">
                      Shared Page {activeStashPage + 1}:{' '}
                      <span className="text-parchment">{sharedStashPageItemCount}</span>/130
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('inventory')}
                      className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                    >
                      <Swords className="h-3 w-3" aria-hidden="true" />
                      Gear &amp; Bags
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('stash')}
                      className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                    >
                      <Archive className="h-3 w-3" aria-hidden="true" />
                      Stash Vaults
                    </button>
                  </div>
                </div>

                <ItemSpawner
                  catalogs={catalogs}
                  heroLevel={save.hero.level}
                  activeStashPage={activeStashPage}
                  onSpawnItem={handleSpawnItem}
                  onSpawnBatch={handleSpawnBatch}
                />
              </div>
            )}
          </main>
        </>
      )}

      {/* Gothic Sanctuary Footer */}
      <footer className="mt-auto border-t border-gold-dim/25 bg-obsidian/80 px-4 py-4 text-center text-xs text-rune">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>
            TH4 v0.872 · 100% Client-Side Browser Engine · Always back up your{' '}
            <span className="font-mono text-ash">.ssv</span> before replacing
          </span>
          <span className="text-gold-muted" aria-hidden="true">
            ·
          </span>
          <a
            href="https://github.com/Varok1987/diablo-th4-save-editor"
            target="_blank"
            rel="noreferrer noopener"
            className="text-ash underline-offset-2 transition-colors hover:text-gold-bright hover:underline"
          >
            GitHub
          </a>
          <span className="text-gold-muted" aria-hidden="true">
            ·
          </span>
          <a
            href="https://fearlessrevolution.com/viewtopic.php?f=4&t=37149&start=75"
            target="_blank"
            rel="noreferrer noopener"
            className="text-ash underline-offset-2 transition-colors hover:text-gold-bright hover:underline"
          >
            Companion Cheat Table
          </a>
          <VisitorCounter />
        </div>
      </footer>

      {/* Bottom-Right Toast Notification Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
        >
          {toasts.map((toast) => {
            const { border, iconColor, Icon } = getToastChrome(toast.tone);
            return (
              <div
                key={toast.id}
                role="status"
                className={`pointer-events-auto stone-panel flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-xs text-parchment shadow-2xl ${border}`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
                <p className="flex-1 leading-relaxed">{toast.message}</p>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="cursor-pointer rounded p-0.5 text-rune transition-colors hover:text-parchment"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      </div>
    </SpriteProvider>
  );
}

export default App;
